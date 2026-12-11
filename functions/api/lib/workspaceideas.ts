/**
 * Cowork workspace: the ideas board (sticky notes people move, vote on and comment) and the mind map (nodes and links on a free canvas).
 * Both belong to the workspace: an idea or a node stays when its author leaves. Moving things around is open to everybody who may edit;
 * changing the TEXT of someone else's idea is for the owner only. Turning an idea into a post only ever makes a DRAFT.
 */
import type { Env } from '../../../types';
import { createItem } from './workspaceitems';
import type { Role } from './workspace';

export const COLORS = ['yellow', 'pink', 'blue', 'green', 'violet', 'orange'] as const;
export const STATUSES = ['new', 'planned', 'used', 'archived'] as const;
export const IDEAS_MAX = 300, NODES_MAX = 400, EDGES_MAX = 800, TITLE_MAX = 120, BODY_MAX = 2000, COMMENT_MAX = 600, COORD_MAX = 6000;
export type Color = (typeof COLORS)[number];
export type Status = (typeof STATUSES)[number];

/** Stickies live on a 3200 x 2200 board; the mind map is a free canvas and may go negative. */
const clampBoard = (v: unknown, d: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : d);
const clampXY = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-COORD_MAX, Math.min(COORD_MAX, Math.round(v))) : d);
export const colorOf = (v: unknown, d: Color = 'yellow'): Color => ((COLORS as readonly string[]).includes(v as string) ? (v as Color) : d);

export interface Idea { id: string; authorId: string | null; authorEmail: string | null; title: string; body: string; color: Color; x: number; y: number; status: Status; itemId: string | null; votes: number; voted: boolean; comments: number; createdAt: number }
export interface IdeaComment { id: string; authorEmail: string | null; body: string; createdAt: number }

type IdeaRow = { id: string; author_id: string | null; email: string | null; title: string; body: string; color: Color; x: number; y: number; status: Status; item_id: string | null; votes: number; voted: number; comments: number; created_at: number };
const toIdea = (r: IdeaRow): Idea => ({ id: r.id, authorId: r.author_id, authorEmail: r.email, title: r.title, body: r.body, color: r.color, x: r.x, y: r.y, status: r.status, itemId: r.item_id, votes: r.votes, voted: r.voted === 1, comments: r.comments, createdAt: r.created_at });

const SELECT = `SELECT i.id, i.author_id, u.email, i.title, i.body, i.color, i.x, i.y, i.status, i.item_id, i.created_at,
    (SELECT COUNT(*) FROM workspace_idea_votes v WHERE v.idea_id = i.id) AS votes,
    (SELECT COUNT(*) FROM workspace_idea_votes v WHERE v.idea_id = i.id AND v.user_id = ?2) AS voted,
    (SELECT COUNT(*) FROM workspace_idea_comments c WHERE c.idea_id = i.id) AS comments
  FROM workspace_ideas i LEFT JOIN users u ON u.id = i.author_id`;

export async function listIdeas(env: Env, workspaceId: string, me: string): Promise<Idea[]> {
  const { results } = await env.DB.prepare(`${SELECT} WHERE i.workspace_id = ?1 ORDER BY i.created_at DESC LIMIT ${IDEAS_MAX}`).bind(workspaceId, me).all<IdeaRow>();
  return results.map(toIdea);
}
export async function getIdea(env: Env, workspaceId: string, id: string, me: string): Promise<Idea | null> {
  const r = await env.DB.prepare(`${SELECT} WHERE i.workspace_id = ?1 AND i.id = ?3`).bind(workspaceId, me, id).first<IdeaRow>();
  return r ? toIdea(r) : null;
}
export async function ideaComments(env: Env, id: string): Promise<IdeaComment[]> {
  const { results } = await env.DB.prepare('SELECT id, email, body, created_at FROM (SELECT c.id, u.email, c.body, c.created_at, c.rowid AS rid FROM workspace_idea_comments c LEFT JOIN users u ON u.id = c.author_id WHERE c.idea_id = ?1 ORDER BY c.created_at DESC, c.rowid DESC LIMIT 300) ORDER BY created_at, rid').bind(id).all<{ id: string; email: string | null; body: string; created_at: number }>();
  return results.map((r) => ({ id: r.id, authorEmail: r.email, body: r.body, createdAt: r.created_at }));
}

export type Fields = { title: string; body: string; color: Color; x: number; y: number };
export function readFields(b: Record<string, unknown>, base?: Idea): Fields | string {
  const title = typeof b.title === 'string' ? b.title.trim() : base?.title ?? '';
  const body = typeof b.body === 'string' ? b.body.trim() : base?.body ?? '';
  if (!title) return 'Give the idea a short title.';
  if (title.length > TITLE_MAX) return `The title can be at most ${TITLE_MAX} characters.`;
  if (body.length > BODY_MAX) return `The text can be at most ${BODY_MAX} characters.`;
  return { title, body, color: colorOf(b.color, base?.color ?? 'yellow'), x: clampBoard(b.x, base?.x ?? 0, 2980), y: clampBoard(b.y, base?.y ?? 0, 2100) };
}

export async function createIdea(env: Env, workspaceId: string, authorId: string, f: Fields): Promise<string | null> {
  const id = crypto.randomUUID();
  const r = await env.DB.prepare('INSERT INTO workspace_ideas (id, workspace_id, author_id, title, body, color, x, y) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE (SELECT COUNT(*) FROM workspace_ideas WHERE workspace_id = ?2) < ?9')
    .bind(id, workspaceId, authorId, f.title, f.body, f.color, f.x, f.y, IDEAS_MAX).run();
  return r.meta.changes ? id : null;
}

/** Text and colour: the author or the owner. Position and status: any editor (a board is shared). */
export const mayWrite = (idea: Idea, userId: string, role: Role): boolean => role === 'owner' || idea.authorId === userId;

export async function updateIdea(env: Env, workspaceId: string, id: string, p: { title?: string; body?: string; color?: Color; x?: number; y?: number; status?: Status }): Promise<boolean> {
  const sets: string[] = [], vals: unknown[] = [];
  const add = (col: string, v: unknown) => { sets.push(`${col} = ?${vals.length + 3}`); vals.push(v); };
  if (p.title !== undefined) add('title', p.title);
  if (p.body !== undefined) add('body', p.body);
  if (p.color !== undefined) add('color', p.color);
  if (p.x !== undefined) add('x', p.x);
  if (p.y !== undefined) add('y', p.y);
  if (p.status !== undefined) add('status', p.status);
  if (!sets.length) return true;
  return (await env.DB.prepare(`UPDATE workspace_ideas SET ${sets.join(', ')}, updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2`).bind(id, workspaceId, ...vals).run()).meta.changes > 0;
}
export const moveOf = (b: Record<string, unknown>): { x?: number; y?: number } => ({ ...(typeof b.x === 'number' ? { x: clampBoard(b.x, 0, 2980) } : {}), ...(typeof b.y === 'number' ? { y: clampBoard(b.y, 0, 2100) } : {}) });

export async function deleteIdea(env: Env, workspaceId: string, id: string): Promise<boolean> {
  return (await env.DB.prepare('DELETE FROM workspace_ideas WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).run()).meta.changes > 0;
}

/** One vote per person; the same call again takes it back. */
export async function toggleVote(env: Env, id: string, userId: string): Promise<boolean> {
  const r = await env.DB.prepare('DELETE FROM workspace_idea_votes WHERE idea_id = ?1 AND user_id = ?2').bind(id, userId).run();
  if (r.meta.changes) return false;
  await env.DB.prepare('INSERT OR IGNORE INTO workspace_idea_votes (idea_id, user_id) VALUES (?1, ?2)').bind(id, userId).run();
  return true;
}

export async function addIdeaComment(env: Env, id: string, userId: string, body: string): Promise<void> {
  await env.DB.prepare('INSERT INTO workspace_idea_comments (id, idea_id, author_id, body) VALUES (?1, ?2, ?3, ?4)').bind(crypto.randomUUID(), id, userId, body).run();
}

/** An idea becomes a DRAFT post written by the person who pressed the button. Nothing is sent or scheduled; the idea is marked as used. */
export async function ideaToDraft(env: Env, workspaceId: string, userId: string, idea: Idea): Promise<{ ok: true; itemId: string } | { ok: false; error: string }> {
  if (idea.itemId) {
    const still = await env.DB.prepare('SELECT 1 AS x FROM workspace_items WHERE id = ?1 AND workspace_id = ?2').bind(idea.itemId, workspaceId).first();
    if (still) return { ok: true, itemId: idea.itemId };   // pressing it twice does not make two drafts
  }
  const text = (idea.body ? `${idea.title}\n\n${idea.body}` : idea.title).slice(0, 5000);
  const itemId = await createItem(env, workspaceId, userId, { content: text, channelIds: [], mediaUrl: null, scheduledAt: null });
  if (!itemId) return { ok: false, error: 'The workspace keeps up to 200 posts. Delete some first.' };
  // claim the idea for this draft: if a second click got there first, ours is dropped and the first draft is returned (never two drafts)
  const claim = await env.DB.prepare("UPDATE workspace_ideas SET item_id = ?3, status = 'used', updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2 AND (item_id IS NULL OR item_id NOT IN (SELECT id FROM workspace_items WHERE workspace_id = ?2))").bind(idea.id, workspaceId, itemId).run();
  if (!claim.meta.changes) {
    await env.DB.prepare('DELETE FROM workspace_items WHERE id = ?1 AND workspace_id = ?2').bind(itemId, workspaceId).run();
    const cur = await env.DB.prepare('SELECT item_id FROM workspace_ideas WHERE id = ?1 AND workspace_id = ?2').bind(idea.id, workspaceId).first<{ item_id: string | null }>();
    return cur?.item_id ? { ok: true, itemId: cur.item_id } : { ok: false, error: 'This idea is gone.' };
  }
  return { ok: true, itemId };
}

// ───────────────────────── mind map ─────────────────────────
export interface Node { id: string; label: string; note: string; color: Color; x: number; y: number; ideaId: string | null }
export interface Edge { id: string; from: string; to: string }

export async function loadMap(env: Env, workspaceId: string): Promise<{ nodes: Node[]; edges: Edge[] }> {
  const n = await env.DB.prepare(`SELECT id, label, note, color, x, y, idea_id FROM workspace_map_nodes WHERE workspace_id = ?1 ORDER BY created_at LIMIT ${NODES_MAX}`).bind(workspaceId).all<{ id: string; label: string; note: string; color: Color; x: number; y: number; idea_id: string | null }>();
  const e = await env.DB.prepare(`SELECT id, from_id, to_id FROM workspace_map_edges WHERE workspace_id = ?1 LIMIT ${EDGES_MAX}`).bind(workspaceId).all<{ id: string; from_id: string; to_id: string }>();
  return { nodes: n.results.map((r) => ({ id: r.id, label: r.label, note: r.note, color: r.color, x: r.x, y: r.y, ideaId: r.idea_id })), edges: e.results.map((r) => ({ id: r.id, from: r.from_id, to: r.to_id })) };
}

export async function getNode(env: Env, workspaceId: string, id: string): Promise<{ label: string; note: string; color: string } | null> {
  return env.DB.prepare('SELECT label, note, color FROM workspace_map_nodes WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).first<{ label: string; note: string; color: string }>();
}
export async function addNode(env: Env, workspaceId: string, by: string, b: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  let label = typeof b.label === 'string' ? b.label.trim() : '', note = typeof b.note === 'string' ? b.note.trim().slice(0, 600) : '', ideaId: string | null = null;
  if (typeof b.ideaId === 'string') {
    const idea = await env.DB.prepare('SELECT id, title FROM workspace_ideas WHERE id = ?1 AND workspace_id = ?2').bind(b.ideaId, workspaceId).first<{ id: string; title: string }>();
    if (!idea) return { ok: false, error: 'That idea was not found.' };
    ideaId = idea.id; if (!label) label = idea.title;
  }
  if (!label) return { ok: false, error: 'Give the node a name.' };
  if (label.length > 80) return { ok: false, error: 'A node name can be at most 80 characters.' };
  const id = crypto.randomUUID();
  const ins = await env.DB.prepare('INSERT INTO workspace_map_nodes (id, workspace_id, label, note, color, x, y, idea_id, created_by) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE (SELECT COUNT(*) FROM workspace_map_nodes WHERE workspace_id = ?2) < ?10')
    .bind(id, workspaceId, label, note, colorOf(b.color, 'violet'), clampXY(b.x, 0), clampXY(b.y, 0), ideaId, by, NODES_MAX).run();
  if (!ins.meta.changes) return { ok: false, error: `The map keeps up to ${NODES_MAX} nodes.` };
  if (typeof b.parentId === 'string') await addEdge(env, workspaceId, b.parentId, id);
  return { ok: true, id };
}

export async function updateNode(env: Env, workspaceId: string, id: string, b: Record<string, unknown>): Promise<boolean | string> {
  const sets: string[] = [], vals: unknown[] = [];
  const add = (c: string, v: unknown) => { sets.push(`${c} = ?${vals.length + 3}`); vals.push(v); };
  if (typeof b.label === 'string') { const l = b.label.trim(); if (!l || l.length > 80) return 'A node name is 1 to 80 characters.'; add('label', l); }
  if (typeof b.note === 'string') add('note', b.note.trim().slice(0, 600));
  if (b.color !== undefined) add('color', colorOf(b.color, 'violet'));
  if (typeof b.x === 'number') add('x', clampXY(b.x, 0));
  if (typeof b.y === 'number') add('y', clampXY(b.y, 0));
  if (!sets.length) return true;
  return (await env.DB.prepare(`UPDATE workspace_map_nodes SET ${sets.join(', ')}, updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2`).bind(id, workspaceId, ...vals).run()).meta.changes > 0;
}

export async function deleteNode(env: Env, workspaceId: string, id: string): Promise<boolean> {
  await env.DB.prepare('DELETE FROM workspace_map_edges WHERE workspace_id = ?1 AND (from_id = ?2 OR to_id = ?2)').bind(workspaceId, id).run();
  return (await env.DB.prepare('DELETE FROM workspace_map_nodes WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).run()).meta.changes > 0;
}

export async function addEdge(env: Env, workspaceId: string, from: string, to: string): Promise<'ok' | 'same' | 'missing' | 'full' | 'exists'> {
  if (from === to) return 'same';
  const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_map_nodes WHERE workspace_id = ?1 AND id IN (?2, ?3)').bind(workspaceId, from, to).first<{ n: number }>();
  if ((c?.n ?? 0) !== 2) return 'missing';
  const e = await env.DB.prepare('SELECT COUNT(*) AS n, SUM((from_id = ?2 AND to_id = ?3) OR (from_id = ?3 AND to_id = ?2)) AS dup FROM workspace_map_edges WHERE workspace_id = ?1').bind(workspaceId, from, to).first<{ n: number; dup: number | null }>();
  if (e?.dup) return 'exists';
  if ((e?.n ?? 0) >= EDGES_MAX) return 'full';
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO workspace_map_edges (id, workspace_id, from_id, to_id) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM workspace_map_edges WHERE workspace_id = ?2) < ?5').bind(crypto.randomUUID(), workspaceId, from, to, EDGES_MAX).run();
  return ins.meta.changes ? 'ok' : 'exists';
}
export async function deleteEdge(env: Env, workspaceId: string, id: string): Promise<boolean> {
  return (await env.DB.prepare('DELETE FROM workspace_map_edges WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).run()).meta.changes > 0;
}
