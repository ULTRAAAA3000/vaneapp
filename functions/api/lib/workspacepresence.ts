/**
 * Live presence inside a workspace: who is here, where their pointer is, what they are touching.
 * Nothing here is content: rows are overwritten every second or two and anything older than LIVE_SEC is "gone".
 * `rev` is a cheap fingerprint of the team's content, so a browser knows when to reload without polling every list.
 */
import type { Env } from '../../../types';

export const LIVE_SEC = 12;
const num = (v: unknown, lim = 100000): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v * 10) / 10 : null);
const txt = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[^\w:.\-/]/g, '').slice(0, max) : '');

export interface Beat { view: string; item: string; node: string; typing: boolean; x: number | null; y: number | null; nx: number | null; ny: number | null }
export function readBeat(b: Record<string, unknown>): Beat {
  const node = txt(b.node, 40);
  return { view: txt(b.view, 24), item: txt(b.item, 40), node, typing: b.typing === true, x: num(b.x), y: num(b.y), nx: node ? num(b.nx) : null, ny: node ? num(b.ny) : null };
}

export async function beat(env: Env, workspaceId: string, userId: string, b: Beat): Promise<void> {
  const t = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO workspace_presence (workspace_id, user_id, view, item, node, typing, x, y, nx, ny, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
     ON CONFLICT(workspace_id, user_id) DO UPDATE SET view = excluded.view, item = excluded.item, node = excluded.node, typing = excluded.typing, x = excluded.x, y = excluded.y, nx = excluded.nx, ny = excluded.ny, updated_at = excluded.updated_at`,
  ).bind(workspaceId, userId, b.view, b.item, b.node, b.typing ? 1 : 0, b.x, b.y, b.nx, b.ny, t).run();
  if (t % 11 === 0) await env.DB.prepare('DELETE FROM workspace_presence WHERE workspace_id = ?1 AND updated_at < ?2').bind(workspaceId, t - 600).run();   // housekeeping, now and then
}

export async function leave(env: Env, workspaceId: string, userId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM workspace_presence WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).run();
}

export interface Peer { id: string; label: string; role: string; view: string; item: string; node: string; typing: boolean; x: number | null; y: number | null; nx: number | null; ny: number | null }
export async function peersOf(env: Env, workspaceId: string, me: string): Promise<Peer[]> {
  const since = Math.floor(Date.now() / 1000) - LIVE_SEC;
  const { results } = await env.DB
    .prepare(
      `SELECT p.user_id, COALESCE(NULLIF(u.name, ''), u.email) AS label, m.role, p.view, p.item, p.node, p.typing, p.x, p.y, p.nx, p.ny
         FROM workspace_presence p JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = p.user_id JOIN users u ON u.id = p.user_id
        WHERE p.workspace_id = ?1 AND p.user_id != ?2 AND p.updated_at >= ?3 ORDER BY p.user_id`,
    )
    .bind(workspaceId, me, since)
    .all<{ user_id: string; label: string; role: string; view: string; item: string; node: string; typing: number; x: number | null; y: number | null; nx: number | null; ny: number | null }>();
  return results.map((r) => ({ id: r.user_id, label: r.label, role: r.role, view: r.view, item: r.item, node: r.node, typing: r.typing === 1, x: r.x, y: r.y, nx: r.nx, ny: r.ny }));
}

/** A fingerprint of the team's content: changes when anything is added, edited or removed. */
export async function revOf(env: Env, workspaceId: string): Promise<string> {
  try {
    const q = (t: string, col: string) => `SELECT COUNT(*) AS c, COALESCE(MAX(${col}), 0) AS m FROM ${t} WHERE workspace_id = ?1`;
    const one = (sql: string) => env.DB.prepare(sql).bind(workspaceId).first<{ c: number; m: number }>();
    const rows = await Promise.all([
      one(q('workspace_items', 'updated_at')),
      one(q('workspace_ideas', 'updated_at')),
      one(q('workspace_map_nodes', 'updated_at')),
      one(q('workspace_map_edges', 'rowid')),
      one(q('workspace_tasks', 'updated_at')),
      one('SELECT COUNT(*) AS c, COALESCE(MAX(c.created_at), 0) AS m FROM workspace_comments c JOIN workspace_items i ON i.id = c.item_id WHERE i.workspace_id = ?1'),
    ]);
    return rows.map((x) => `${x?.c || 0}.${x?.m || 0}`).join('-');
  } catch {
    return '';
  }
}
