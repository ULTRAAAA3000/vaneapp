/**
 * Cowork: analytics of the approval process, built only from the workspace journal and its posts. Nothing is guessed:
 *  - times are MEDIANS (one slow post does not move them), and anything with fewer than MIN_N cases says "too few" instead of a number;
 *  - a "round" is one trip to review: submitted → decided (approved or returned, by the team or by the client);
 *  - the bottleneck is named only when one step is clearly the slowest and has enough cases;
 *  - the author table is for the owner, in alphabetical order (it is a picture of the work, not a ranking).
 */
import type { Env } from '../../../types';
import { median, zoned } from './perfcore';

export const MIN_N = 3;
const DAY = 86400;
const hours = (sec: number): number => Math.round((sec / 3600) * 10) / 10;

type Row = { user_id: string | null; email: string | null; item_id: string | null; action: string; created_at: number };

export interface Step { key: 'drafting' | 'review' | 'client' | 'scheduling'; label: string; n: number; medianHours: number | null }
export interface AuthorRow { userId: string; email: string; proposed: number; decided: number; firstTime: number; returned: number }
export interface ProcessStats {
  days: number; since: number;
  rounds: { total: number; approved: number; returned: number; returnShare: number | null; enough: boolean };
  steps: Step[];
  bottleneck: { key: Step['key']; label: string } | null;
  editsBeforeApproval: { n: number; median: number | null };
  waiting: { total: number; oldestHours: number | null; overDay: number };
  authors: AuthorRow[];
  load: { date: string; weekday: number; count: number }[];    // the next 14 days: posts the team has lined up (approved or scheduled)
  gaps: number;                                                // days of the next 14 with nothing lined up
}

const STEP_LABEL: Record<Step['key'], string> = {
  drafting: 'Writing a draft until it is sent to review',
  review: 'Review by the owner or the team',
  client: 'Waiting for the client',
  scheduling: 'From approval until it is scheduled',
};

/** Pure: turns the journal (oldest first) into the numbers. Exported for the tests. */
export function analyseJournal(rows: Row[], since: number): { stats: Omit<ProcessStats, 'days' | 'since' | 'waiting' | 'load' | 'gaps'>; open: Map<string, number> } {
  const created = new Map<string, { at: number; by: string | null; email: string }>();
  const submittedAt = new Map<string, number>();
  const firstSubmit = new Set<string>();
  const decidedBefore = new Set<string>();
  const edits = new Map<string, number>();
  const approvedAt = new Map<string, number>();
  const durations: Record<Step['key'], number[]> = { drafting: [], review: [], client: [], scheduling: [] };
  const editCounts: number[] = [];
  const authors = new Map<string, AuthorRow>();
  let approved = 0, returned = 0;
  const authorOf = (id: string | null) => (id ? created.get(id) : undefined);
  const row = (c: { by: string | null; email: string }): AuthorRow | null => {
    if (!c.by) return null;
    const a = authors.get(c.by) ?? { userId: c.by, email: c.email, proposed: 0, decided: 0, firstTime: 0, returned: 0 };
    authors.set(c.by, a); return a;
  };
  for (const r of rows) {
    const id = r.item_id;
    if (!id) continue;
    const inWindow = r.created_at >= since;
    if (r.action === 'created') {
      created.set(id, { at: r.created_at, by: r.user_id, email: r.email ?? '' });
      if (inWindow) { const a = authorOf(id); const x = a && row(a); if (x) x.proposed += 1; }
    } else if (r.action === 'edited') edits.set(id, (edits.get(id) ?? 0) + 1);
    else if (r.action === 'submitted') {
      submittedAt.set(id, r.created_at);
      const c = created.get(id);
      if (!firstSubmit.has(id)) { firstSubmit.add(id); if (inWindow && c) durations.drafting.push(r.created_at - c.at); }
    } else if (r.action === 'withdrawn') submittedAt.delete(id);
    else if (['approved', 'returned', 'client_approved', 'client_returned'].includes(r.action)) {
      const s = submittedAt.get(id);
      if (s === undefined) continue;
      submittedAt.delete(id);
      const ok = r.action.endsWith('approved'), byClient = r.action.startsWith('client_');
      if (inWindow) {
        durations[byClient ? 'client' : 'review'].push(r.created_at - s);
        if (ok) approved++; else returned++;
        const c = authorOf(id); const x = c && row(c);
        if (x) { x.decided += 1; if (ok) { if (!decidedBefore.has(id)) x.firstTime += 1; } else x.returned += 1; }
      }
      if (ok) { approvedAt.set(id, r.created_at); if (inWindow) editCounts.push(edits.get(id) ?? 0); }
      decidedBefore.add(id);
    } else if (r.action === 'scheduled') {
      const a = approvedAt.get(id);
      if (a !== undefined && inWindow) durations.scheduling.push(r.created_at - a);
      approvedAt.delete(id);
    }
  }
  const steps: Step[] = (Object.keys(durations) as Step['key'][]).map((k) => ({ key: k, label: STEP_LABEL[k], n: durations[k].length, medianHours: durations[k].length >= MIN_N ? hours(median(durations[k])) : null }));
  const ranked = steps.filter((s) => s.medianHours !== null).sort((a, b) => (b.medianHours as number) - (a.medianHours as number));
  // clearly the slowest: at least 1 hour and at least 1.5× the next step
  const top = ranked[0], next = ranked[1];
  const bottleneck = top && (top.medianHours as number) >= 1 && (!next || (top.medianHours as number) >= 1.5 * (next.medianHours as number)) ? { key: top.key, label: top.label } : null;
  const total = approved + returned;
  return {
    stats: {
      rounds: { total, approved, returned, returnShare: total >= MIN_N ? Math.round((returned / total) * 100) : null, enough: total >= MIN_N },
      steps, bottleneck,
      editsBeforeApproval: { n: editCounts.length, median: editCounts.length >= MIN_N ? median(editCounts) : null },
      authors: [...authors.values()].filter((a) => a.proposed + a.decided > 0).sort((a, b) => a.email.localeCompare(b.email)),
    },
    open: submittedAt,
  };
}

export async function buildProcessStats(env: Env, workspaceId: string, days: number, now: number, tz: string): Promise<ProcessStats> {
  const since = now - days * DAY;
  // the whole story of every post touched in the window, so a round that began before it still closes correctly
  const { results } = await env.DB
    .prepare(`SELECT l.user_id, u.email, l.item_id, l.action, l.created_at FROM workspace_log l LEFT JOIN users u ON u.id = l.user_id
               WHERE l.workspace_id = ?1 AND l.created_at >= ?2 ORDER BY l.id LIMIT 8000`)
    .bind(workspaceId, since - 60 * DAY).all<Row>();
  const { stats, open } = analyseJournal(results, since);
  const live = await env.DB.prepare("SELECT id FROM workspace_items WHERE workspace_id = ?1 AND status = 'review'").bind(workspaceId).all<{ id: string }>();
  const liveIds = new Set(live.results.map((r) => r.id));
  const waitingAges = [...open.entries()].filter(([id]) => liveIds.has(id)).map(([, t]) => now - t);
  const lined = await env.DB
    .prepare("SELECT scheduled_at FROM workspace_items WHERE workspace_id = ?1 AND status IN ('approved','scheduled') AND scheduled_at >= ?2 AND scheduled_at < ?3")
    .bind(workspaceId, now, now + 14 * DAY).all<{ scheduled_at: number }>();
  const byDate = new Map<string, number>();
  for (const r of lined.results) { const d = dateOf(r.scheduled_at, tz); byDate.set(d, (byDate.get(d) ?? 0) + 1); }
  const load: ProcessStats['load'] = [];
  for (let i = 0; i < 14; i++) { const t = now + i * DAY; const d = dateOf(t, tz); load.push({ date: d, weekday: zoned(t, tz).weekday, count: byDate.get(d) ?? 0 }); }
  return {
    days, since, ...stats,
    waiting: { total: waitingAges.length, oldestHours: waitingAges.length ? hours(Math.max(...waitingAges)) : null, overDay: waitingAges.filter((a) => a > DAY).length },
    load, gaps: load.filter((d) => d.count === 0).length,
  };
}

function dateOf(sec: number, tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(sec * 1000)); }
  catch { return new Date(sec * 1000).toISOString().slice(0, 10); }
}
