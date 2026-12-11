/**
 * The bridge from findings to the team's work. A finding (lib/insights.ts, honest numbers on the owner's channels) can become
 * a TASK for a person, or be kept in the team PLAYBOOK. Both are made from the finding the SERVER recomputes, never from text the browser sends.
 */
import type { Env } from '../../../types';
import { isAnalyticsPro } from './analyticsdata';
import { listChannels, pickChannels } from './analyticsquery';
import { findInsights, type Findings, type Insight } from './insights';
import { loadPerformance } from './mcppro';
import { createTask, TASK_TITLE_MAX } from './workspaceplan';
import { inScope, type Scope } from './workspaceanalytics';

export const PLAYBOOK_MAX = 60;
export interface PlaybookEntry { id: string; claim: string; advice: string; n: number; confidence: string; savedByEmail: string | null; createdAt: number }

export async function currentFindings(env: Env, scope: Scope, days = 90): Promise<{ ok: true; findings: Findings } | { ok: false; reason: 'pro_required' | 'none' }> {
  if (!(await isAnalyticsPro(env, scope.userId))) return { ok: false, reason: 'pro_required' };
  try {
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    const channels = inScope(await listChannels(env, scope.userId, '0000'), scope);
    const selected = pickChannels('all', channels);
    const tz = (await env.DB.prepare('SELECT timezone FROM users WHERE id = ?1').bind(scope.userId).first<{ timezone: string }>())?.timezone ?? 'UTC';
    return { ok: true, findings: findInsights(await loadPerformance(env, scope.userId, since, 300, selected), { tz }) };
  } catch { return { ok: false, reason: 'none' }; }
}

export async function listPlaybook(env: Env, ws: string): Promise<PlaybookEntry[]> {
  try {
    const r = await env.DB.prepare('SELECT p.id, p.claim, p.advice, p.n, p.confidence, u.email, p.created_at FROM workspace_playbook p LEFT JOIN users u ON u.id = p.saved_by WHERE p.workspace_id = ?1 ORDER BY p.created_at DESC LIMIT 60').bind(ws).all<{ id: string; claim: string; advice: string; n: number; confidence: string; email: string | null; created_at: number }>();
    return r.results.map((x) => ({ id: x.id, claim: x.claim, advice: x.advice, n: x.n, confidence: x.confidence, savedByEmail: x.email, createdAt: x.created_at }));
  } catch { return []; }   // table not created yet
}

export async function keepInPlaybook(env: Env, ws: string, by: string, i: Insight): Promise<'ok' | 'full'> {
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_playbook WHERE workspace_id = ?1').bind(ws).first<{ n: number }>();
  const dup = await env.DB.prepare('SELECT 1 AS x FROM workspace_playbook WHERE workspace_id = ?1 AND claim = ?2').bind(ws, i.claim).first();
  if (!dup && (n?.n ?? 0) >= PLAYBOOK_MAX) return 'full';
  await env.DB.prepare('INSERT OR IGNORE INTO workspace_playbook (id, workspace_id, claim, advice, n, confidence, saved_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(crypto.randomUUID(), ws, i.claim.slice(0, 300), i.suggestion.slice(0, 400), i.n + i.nRest, i.confidence, by).run();
  return 'ok';
}
export async function dropPlaybook(env: Env, ws: string, id: string): Promise<boolean> {
  return ((await env.DB.prepare('DELETE FROM workspace_playbook WHERE id = ?1 AND workspace_id = ?2').bind(id, ws).run()).meta?.changes ?? 0) > 0;
}

export async function taskFromInsight(env: Env, ws: string, by: string, i: Insight, extra: { assigneeId?: unknown; due?: unknown }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const title = `Try: ${i.suggestion}`.slice(0, TASK_TITLE_MAX);
  const notes = `${i.claim}\nBased on ${i.n} posts against ${i.nRest} others (${i.confidence} confidence). ${i.suggestion}`.slice(0, 1900);
  return createTask(env, ws, by, { title, notes, assigneeId: extra.assigneeId ?? null, due: extra.due ?? null });
}
