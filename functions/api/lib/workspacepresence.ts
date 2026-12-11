/**
 * Live presence inside a workspace: who is here, where their pointer is, what they are touching.
 * Nothing here is content: rows are overwritten every second or two and anything older than LIVE_SEC is "gone".
 * `rev` is a cheap fingerprint of the team's content, so a browser knows when to reload without polling every list.
 */
import type { Env } from '../../../types';

export const LIVE_SEC = 12;
const WRITE_EVERY_SEC = 4;   // an unchanged heartbeat is not written again for this long (the row stays "live" for LIVE_SEC)
export const VIEWS = ['home', 'posts', 'ideas', 'map', 'tasks', 'plan', 'clients', 'library', 'insights', 'experiments', 'team'] as const;
const UUIDISH = /^[0-9a-f-]{36}$/;
const num = (v: unknown, lim = 6000): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v / 6) * 6 : null);   // 6-unit steps: a still pointer writes nothing

export interface Beat { view: string; item: string; node: string; typing: boolean; x: number | null; y: number | null; nx: number | null; ny: number | null }
/** What a browser says about itself, cleaned. A viewer can only be present: it holds nothing and edits nothing, so it never shows as doing so. */
export function readBeat(b: Record<string, unknown>, role: string = 'editor'): Beat {
  const view = typeof b.view === 'string' && (VIEWS as readonly string[]).includes(b.view) ? b.view : '';
  const id = (v: unknown): string => (typeof v === 'string' && UUIDISH.test(v) ? v : '');
  const can = role !== 'viewer' && role !== 'analyst';
  const node = can ? id(b.node) : '';
  return { view, item: id(b.item), node, typing: can && b.typing === true, x: num(b.x), y: num(b.y), nx: node ? num(b.nx) : null, ny: node ? num(b.ny) : null };
}

/**
 * One statement: it checks that the post / node really belongs to this workspace (otherwise they are dropped), and it writes only when something
 * changed or the last write is a few seconds old, so a quiet team costs almost nothing.
 */
export async function beat(env: Env, workspaceId: string, userId: string, b: Beat): Promise<void> {
  const t = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO workspace_presence (workspace_id, user_id, view, item, node, typing, x, y, nx, ny, updated_at)
     SELECT ?1, ?2, ?3,
            CASE WHEN ?4 != '' AND (EXISTS (SELECT 1 FROM workspace_items WHERE id = ?4 AND workspace_id = ?1) OR EXISTS (SELECT 1 FROM workspace_tasks WHERE id = ?4 AND workspace_id = ?1)) THEN ?4 ELSE '' END,
            CASE WHEN ?5 != '' AND (EXISTS (SELECT 1 FROM workspace_map_nodes WHERE id = ?5 AND workspace_id = ?1) OR EXISTS (SELECT 1 FROM workspace_ideas WHERE id = ?5 AND workspace_id = ?1)) THEN ?5 ELSE '' END,
            ?6, ?7, ?8, ?9, ?10, ?11
      WHERE true
     ON CONFLICT(workspace_id, user_id) DO UPDATE SET view = excluded.view, item = excluded.item, node = excluded.node, typing = excluded.typing, x = excluded.x, y = excluded.y, nx = excluded.nx, ny = excluded.ny, updated_at = excluded.updated_at
      WHERE view IS NOT excluded.view OR item IS NOT excluded.item OR node IS NOT excluded.node OR typing IS NOT excluded.typing
         OR x IS NOT excluded.x OR y IS NOT excluded.y OR nx IS NOT excluded.nx OR ny IS NOT excluded.ny OR updated_at < excluded.updated_at - ${WRITE_EVERY_SEC}`,
  ).bind(workspaceId, userId, b.view, b.item, b.node, b.typing ? 1 : 0, b.x, b.y, b.nx, b.ny, t).run();
  if (t % 23 === 0) await env.DB.prepare('DELETE FROM workspace_presence WHERE workspace_id = ?1 AND updated_at < ?2').bind(workspaceId, t - 600).run();   // housekeeping, now and then
}

export async function leave(env: Env, workspaceId: string, userId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM workspace_presence WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).run();
}

export interface Peer { id: string; label: string; role: string; view: string; item: string; node: string; typing: boolean; x: number | null; y: number | null; nx: number | null; ny: number | null }
export async function peersOf(env: Env, workspaceId: string, me: string): Promise<Peer[]> {
  const since = Math.floor(Date.now() / 1000) - LIVE_SEC;
  const { results } = await env.DB
    .prepare(
      `SELECT p.user_id, COALESCE(NULLIF(m.display_name, ''), NULLIF(u.name, ''), u.email) AS label, CASE WHEN m.role = 'editor' AND m.team_role = 'manager' THEN 'manager' WHEN m.role = 'viewer' AND m.team_role = 'analyst' THEN 'analyst' ELSE m.role END AS role, p.view, p.item, p.node, p.typing, p.x, p.y, p.nx, p.ny
         FROM workspace_presence p JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = p.user_id JOIN users u ON u.id = p.user_id
        WHERE p.workspace_id = ?1 AND p.user_id != ?2 AND p.updated_at >= ?3 ORDER BY p.user_id LIMIT 30`,
    )
    .bind(workspaceId, me, since)
    .all<{ user_id: string; label: string; role: string; view: string; item: string; node: string; typing: number; x: number | null; y: number | null; nx: number | null; ny: number | null }>();
  return results.map((r) => ({ id: r.user_id, label: r.label, role: r.role, view: r.view, item: r.item, node: r.node, typing: r.typing === 1, x: r.x, y: r.y, nx: r.nx, ny: r.ny }));
}

const CORE = [
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(updated_at), 0) FROM workspace_items WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(updated_at), 0) FROM workspace_ideas WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(updated_at), 0) FROM workspace_map_nodes WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(rowid), 0) FROM workspace_map_edges WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(updated_at), 0) FROM workspace_tasks WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(c.created_at), 0) FROM workspace_comments c JOIN workspace_items i ON i.id = c.item_id WHERE i.workspace_id = ?1',
];
const MORE = [
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(c.created_at), 0) FROM workspace_idea_comments c JOIN workspace_ideas i ON i.id = c.idea_id WHERE i.workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(v.rowid), 0) FROM workspace_idea_votes v JOIN workspace_ideas i ON i.id = v.idea_id WHERE i.workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(SUM(length(name) + length(note) + length(starts) + length(ends)), 0) FROM workspace_campaigns WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(SUM(current + target + length(title)), 0) FROM workspace_goals WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(updated_at), 0) FROM workspace_snippets WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(updated_at), 0) FROM workspace_brand WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(SUM(length(name) + length(question)), 0) FROM workspace_experiments WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(SUM(length(ei.variant)), 0) FROM workspace_experiment_items ei JOIN workspace_experiments e ON e.id = ei.experiment_id WHERE e.workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(created_at), 0) FROM workspace_playbook WHERE workspace_id = ?1',
  'SELECT COUNT(*) || \'.\' || COALESCE(MAX(added_at), 0) FROM workspace_members WHERE workspace_id = ?1',
];
const one = (sqls: string[]): string => 'SELECT ' + sqls.map((q, i) => `(${q}) AS c${i}`).join(', ');

/** A fingerprint of everything the team can see change: a browser reloads its board when it differs from the one it knew. One round trip. */
export async function revOf(env: Env, workspaceId: string): Promise<string> {
  for (const sqls of [[...CORE, ...MORE], CORE]) {   // a table of a later migration may be missing: then the core still works
    try {
      const r = await env.DB.prepare(one(sqls)).bind(workspaceId).first<Record<string, string>>();
      if (r) return Object.values(r).join('-');
    } catch { /* try the smaller one */ }
  }
  return '';
}
