/**
 * Experiments: the same idea written two ways (A and B), as ordinary workspace posts that go through approval.
 * When both are out and a day has passed, the day-one reactions are compared. The result is honest about size:
 * under 3 posts a side there is no verdict, a small gap is "no clear difference", and a lean is never called proof.
 */
import type { Env } from '../../../types';
import { median, COMPARE_STAGE } from './perfcore';

export const EXPERIMENTS_MAX = 30, MIN_PER_SIDE = 3, CLEAR_GAP = 0.25, NAME_MAX = 80, LABEL_MAX = 40, QUESTION_MAX = 200;

export interface Side { label: string; posts: number; measured: number; median: number | null }
export interface Verdict { state: 'waiting' | 'no_difference' | 'leans' | 'hidden'; winner: 'a' | 'b' | null; gap: number | null; text: string }
export interface Experiment { id: string; name: string; question: string; a: Side; b: Side; items: { id: string; variant: 'a' | 'b'; status: string; text: string; measured: boolean }[]; verdict: Verdict; createdAt: number }

export function judge(a: Side, b: Side): Verdict {
  if (a.measured < MIN_PER_SIDE || b.measured < MIN_PER_SIDE) {
    return { state: 'waiting', winner: null, gap: null, text: `Waiting for results: ${a.label} has ${a.measured} of ${MIN_PER_SIDE} measured posts needed, ${b.label} has ${b.measured}. Results arrive a day after a post goes out.` };
  }
  const ma = a.median ?? 0, mb = b.median ?? 0, hi = Math.max(ma, mb), lo = Math.min(ma, mb);
  const gap = Math.round(((hi - lo) / Math.max(1, lo)) * 100) / 100;
  if (hi === lo || (hi - lo) / Math.max(1, lo) < CLEAR_GAP) return { state: 'no_difference', winner: null, gap, text: 'No clear difference between the two. That is a real answer: either works, so pick the one that is easier to make.' };
  const w = mb > ma ? b : a;
  return { state: 'leans', winner: mb > ma ? 'b' : 'a', gap, text: `${w.label} did about ${Math.round(gap * 100)}% better (typical ${hi} reactions against ${lo}). With ${a.measured} and ${b.measured} posts this is a lean, not proof. Run it once more to be sure.` };
}

type Row = { id: string; name: string; question: string; a_label: string; b_label: string; created_at: number };
export async function listExperiments(env: Env, ws: string): Promise<Experiment[]> {
  const { results } = await env.DB.prepare(`SELECT id, name, question, a_label, b_label, created_at FROM workspace_experiments WHERE workspace_id = ?1 ORDER BY created_at DESC LIMIT ${EXPERIMENTS_MAX}`).bind(ws).all<Row>();
  const out: Experiment[] = [];
  for (const e of results) {
    const items = await env.DB.prepare(
      `SELECT i.id, ei.variant, i.status, substr(i.content, 1, 80) AS text, i.group_id,
              (SELECT SUM(COALESCE(m.likes, 0) + COALESCE(m.replies, 0) + COALESCE(m.reposts, 0)) FROM posts p JOIN post_metrics m ON m.post_id = p.id AND m.stage = ?2 WHERE p.group_id = i.group_id AND p.status = 'sent') AS reactions,
              (SELECT COUNT(*) FROM posts p JOIN post_metrics m ON m.post_id = p.id AND m.stage = ?2 WHERE p.group_id = i.group_id AND p.status = 'sent') AS measured
         FROM workspace_experiment_items ei JOIN workspace_items i ON i.id = ei.item_id WHERE ei.experiment_id = ?1 ORDER BY i.created_at`).bind(e.id, COMPARE_STAGE)
      .all<{ id: string; variant: 'a' | 'b'; status: string; text: string; group_id: string | null; reactions: number | null; measured: number }>();
    const side = (v: 'a' | 'b', label: string): Side => {
      const mine = items.results.filter((x) => x.variant === v), got = mine.filter((x) => x.measured > 0 && x.reactions !== null).map((x) => x.reactions as number);
      return { label, posts: mine.length, measured: got.length, median: got.length ? median(got) : null };
    };
    const a = side('a', e.a_label), b = side('b', e.b_label);
    out.push({ id: e.id, name: e.name, question: e.question, a, b, items: items.results.map((x) => ({ id: x.id, variant: x.variant, status: x.status, text: x.text, measured: x.measured > 0 })), verdict: judge(a, b), createdAt: e.created_at });
  }
  return out;
}

const clean = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);
export async function createExperiment(env: Env, ws: string, by: string, b: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const name = clean(b.name, NAME_MAX), a = clean(b.aLabel, LABEL_MAX), bb = clean(b.bLabel, LABEL_MAX);
  if (!name || !a || !bb) return { ok: false, error: `Give it a name (up to ${NAME_MAX}) and a short label for each version (up to ${LABEL_MAX}).` };
  if (a.toLowerCase() === bb.toLowerCase()) return { ok: false, error: 'The two versions need different labels.' };
  const q = b.question === undefined || b.question === '' ? '' : clean(b.question, QUESTION_MAX);
  if (q === null) return { ok: false, error: `The question can be up to ${QUESTION_MAX} characters.` };
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_experiments WHERE workspace_id = ?1').bind(ws).first<{ n: number }>();
  if ((n?.n ?? 0) >= EXPERIMENTS_MAX) return { ok: false, error: `A workspace keeps up to ${EXPERIMENTS_MAX} experiments.` };
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO workspace_experiments (id, workspace_id, name, question, a_label, b_label, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(id, ws, name, q, a, bb, by).run();
  return { ok: true, id };
}
export async function linkItem(env: Env, ws: string, experimentId: string, itemId: string, variant: unknown): Promise<'ok' | 'bad_variant' | 'no_experiment' | 'taken'> {
  if (variant !== 'a' && variant !== 'b') return 'bad_variant';
  if (!(await env.DB.prepare('SELECT 1 AS x FROM workspace_experiments WHERE id = ?1 AND workspace_id = ?2').bind(experimentId, ws).first())) return 'no_experiment';
  const used = await env.DB.prepare('SELECT experiment_id FROM workspace_experiment_items WHERE item_id = ?1').bind(itemId).first<{ experiment_id: string }>();
  if (used && used.experiment_id !== experimentId) return 'taken';
  await env.DB.prepare('INSERT INTO workspace_experiment_items (item_id, experiment_id, variant) VALUES (?1, ?2, ?3) ON CONFLICT(item_id) DO UPDATE SET variant = excluded.variant').bind(itemId, experimentId, variant).run();
  return 'ok';
}
export async function unlinkItem(env: Env, ws: string, itemId: string): Promise<boolean> {
  return ((await env.DB.prepare('DELETE FROM workspace_experiment_items WHERE item_id = ?1 AND experiment_id IN (SELECT id FROM workspace_experiments WHERE workspace_id = ?2)').bind(itemId, ws).run()).meta?.changes ?? 0) > 0;
}
export async function deleteExperiment(env: Env, ws: string, id: string): Promise<boolean> {
  return ((await env.DB.prepare('DELETE FROM workspace_experiments WHERE id = ?1 AND workspace_id = ?2').bind(id, ws).run()).meta?.changes ?? 0) > 0;
}
