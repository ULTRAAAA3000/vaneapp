/**
 * Cowork approval (closed preview, documentation/COWORK_IMPLEMENTATION.md): the posts a team proposes.
 *
 *   draft ──submit──▶ review ──approve──▶ approved ──schedule──▶ scheduled
 *     ▲  ◀──withdraw──┘  └──return (a comment is required)──▶ returned ──submit──▶ review
 *
 * An item is not a post. Only the OWNER approves and schedules, and scheduling makes the real post in the owner's account through the very
 * same checks as any post (channels, limits, quota). An editor has no path to the posts table at all, so "cannot schedule without approval"
 * does not rest on a button being hidden. Every step is one guarded UPDATE (…WHERE status = …), so two parallel clicks cannot both win.
 */
import type { Env } from '../../../types';
import { insertPostGroup, settleUiQuota, takeUiQuota, uiChargeLog, validateCreatePost } from '../posts/create';
import { postUnits } from './plans';
import type { Role, Workspace } from './workspace';

export type Status = 'draft' | 'review' | 'approved' | 'returned' | 'scheduled';
export const BODY_MAX = 5000;
export const COMMENT_MAX = 1000;
export const ITEMS_MAX = 200;

export interface Item {
  id: string; authorId: string; authorEmail: string; content: string; channelIds: string[]; mediaUrl: string | null; scheduledAt: number | null;
  status: Status; groupId: string | null; decidedBy: string | null; decidedAt: number | null; createdAt: number; updatedAt: number; comments: number;
}
export interface Comment { id: string; authorId: string; authorEmail: string; fromClient: boolean; body: string; createdAt: number }
export interface LogRow { id: number; userId: string | null; email: string | null; itemId: string | null; action: string; createdAt: number }

interface Row {
  id: string; author_id: string; email: string; content: string; channel_ids: string; media_url: string | null; scheduled_at: number | null; status: Status;
  group_id: string | null; decided_by: string | null; decided_at: number | null; created_at: number; updated_at: number; n: number;
}
const toItem = (r: Row): Item => ({
  id: r.id, authorId: r.author_id, authorEmail: r.email, content: r.content, channelIds: JSON.parse(r.channel_ids), mediaUrl: r.media_url, scheduledAt: r.scheduled_at,
  status: r.status, groupId: r.group_id, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at, updatedAt: r.updated_at, comments: r.n,
});
const SELECT = `SELECT i.id, i.author_id, u.email, i.content, i.channel_ids, i.media_url, i.scheduled_at, i.status, i.group_id, i.decided_by, i.decided_at, i.created_at, i.updated_at,
  (SELECT COUNT(*) FROM workspace_comments c WHERE c.item_id = i.id) AS n FROM workspace_items i JOIN users u ON u.id = i.author_id`;
const nowS = (): number => Math.floor(Date.now() / 1000);

export async function logAction(env: Env, workspaceId: string, itemId: string | null, userId: string, action: string): Promise<void> {
  await env.DB.prepare('INSERT INTO workspace_log (workspace_id, item_id, user_id, action) VALUES (?1, ?2, ?3, ?4)').bind(workspaceId, itemId, userId, action).run();
}

/**
 * A member limited to some of the owner's channels sees only what belongs to those channels: the posts they wrote themselves, and the posts
 * whose channels are all among theirs. `allowed` is null for the owner and for a member with no limit (they see everything).
 * A post with no channel yet, written by somebody else, is not theirs to see either.
 */
export const canSee = (item: Item, userId: string, allowed: string[] | null): boolean =>
  allowed === null || item.authorId === userId || (item.channelIds.length > 0 && item.channelIds.every((c) => allowed.includes(c)));

/**
 * An item that was claimed for scheduling (status 'scheduled') but never got its post group: the server stopped between the two steps.
 * After five minutes it is looked at again: if the post exists (same owner, text and time, made after the claim) the item is linked to it,
 * otherwise it goes back to 'approved' so the owner can schedule it again. Never creates a post, so it can never make a second one.
 */
export async function repairStuck(env: Env, ws: Workspace): Promise<number> {
  const { results } = await env.DB
    .prepare("SELECT id, content, scheduled_at, decided_at FROM workspace_items WHERE workspace_id = ?1 AND status = 'scheduled' AND group_id IS NULL AND updated_at < unixepoch() - 300 LIMIT 20")
    .bind(ws.id).all<{ id: string; content: string; scheduled_at: number | null; decided_at: number | null }>();
  for (const r of results) {
    const post = await env.DB
      .prepare('SELECT group_id FROM posts WHERE user_id = ?1 AND content = ?2 AND scheduled_at = ?3 AND created_at >= ?4 ORDER BY created_at LIMIT 1')
      .bind(ws.ownerId, r.content, r.scheduled_at ?? 0, (r.decided_at ?? 0) - 60).first<{ group_id: string }>();
    if (post) await env.DB.prepare('UPDATE workspace_items SET group_id = ?2 WHERE id = ?1 AND group_id IS NULL').bind(r.id, post.group_id).run();
    else await env.DB.prepare("UPDATE workspace_items SET status = 'approved', updated_at = unixepoch() WHERE id = ?1 AND status = 'scheduled' AND group_id IS NULL").bind(r.id).run();
  }
  return results.length;
}

export async function listItems(env: Env, workspaceId: string): Promise<Item[]> {
  const { results } = await env.DB.prepare(`${SELECT} WHERE i.workspace_id = ?1 ORDER BY i.updated_at DESC, i.rowid DESC LIMIT ?2`).bind(workspaceId, ITEMS_MAX).all<Row>();
  return results.map(toItem);
}

export async function getItem(env: Env, workspaceId: string, id: string): Promise<Item | null> {
  const r = await env.DB.prepare(`${SELECT} WHERE i.id = ?1 AND i.workspace_id = ?2`).bind(id, workspaceId).first<Row>();
  return r ? toItem(r) : null;
}

export async function listComments(env: Env, itemId: string): Promise<Comment[]> {
  // the latest 300 (the thread is capped at that anyway), oldest first
  const { results } = await env.DB.prepare('SELECT * FROM (SELECT c.id, c.author_id, u.email, c.client_label, c.body, c.created_at, c.rowid AS rid FROM workspace_comments c JOIN users u ON u.id = c.author_id WHERE c.item_id = ?1 ORDER BY c.created_at DESC, c.rowid DESC LIMIT 300) ORDER BY created_at, rid').bind(itemId)
    .all<{ id: string; author_id: string; email: string; client_label: string | null; body: string; created_at: number }>();
  return results.map((r) => ({ id: r.id, authorId: r.author_id, authorEmail: r.client_label ?? r.email, fromClient: r.client_label !== null, body: r.body, createdAt: r.created_at }));
}

export async function listLog(env: Env, workspaceId: string, limit = 30): Promise<LogRow[]> {
  const { results } = await env.DB.prepare('SELECT l.id, l.user_id, u.email, l.item_id, l.action, l.created_at FROM workspace_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.workspace_id = ?1 ORDER BY l.id DESC LIMIT ?2').bind(workspaceId, limit)
    .all<{ id: number; user_id: string | null; email: string | null; item_id: string | null; action: string; created_at: number }>();
  return results.map((r) => ({ id: r.id, userId: r.user_id, email: r.email, itemId: r.item_id, action: r.action, createdAt: r.created_at }));
}

export interface Fields { content: string; channelIds: string[]; mediaUrl: string | null; scheduledAt: number | null }

export async function createItem(env: Env, workspaceId: string, authorId: string, f: Fields): Promise<string | null> {
  const id = crypto.randomUUID();
  // the limit is checked in the very statement that inserts, so two requests at once cannot both slip under it
  const r = await env.DB.prepare('INSERT INTO workspace_items (id, workspace_id, author_id, content, channel_ids, media_url, scheduled_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE (SELECT COUNT(*) FROM workspace_items WHERE workspace_id = ?2) < ?8')
    .bind(id, workspaceId, authorId, f.content, JSON.stringify(f.channelIds), f.mediaUrl, f.scheduledAt, ITEMS_MAX).run();
  if (!r.meta.changes) return null;
  await logAction(env, workspaceId, id, authorId, 'created');
  return id;
}

/** The author or the owner may change or remove an item. */
export const mayTouch = (item: Item, userId: string, role: Role): boolean => role === 'owner' || ((role === 'editor' || role === 'manager') && item.authorId === userId);

export async function editItem(env: Env, workspaceId: string, id: string, userId: string, f: Fields): Promise<boolean> {
  const r = await env.DB.prepare("UPDATE workspace_items SET content = ?3, channel_ids = ?4, media_url = ?5, scheduled_at = ?6, updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2 AND status IN ('draft', 'returned')")
    .bind(id, workspaceId, f.content, JSON.stringify(f.channelIds), f.mediaUrl, f.scheduledAt).run();
  if (r.meta.changes) await logAction(env, workspaceId, id, userId, 'edited');
  return r.meta.changes > 0;
}

export async function deleteItem(env: Env, workspaceId: string, id: string, userId: string): Promise<boolean> {
  const r = await env.DB.prepare("DELETE FROM workspace_items WHERE id = ?1 AND workspace_id = ?2 AND status != 'scheduled'").bind(id, workspaceId).run();
  if (r.meta.changes) await logAction(env, workspaceId, null, userId, 'deleted');
  return r.meta.changes > 0;
}

export async function addComment(env: Env, workspaceId: string, itemId: string, userId: string, body: string): Promise<void> {
  await env.DB.prepare('INSERT INTO workspace_comments (id, item_id, author_id, body) VALUES (?1, ?2, ?3, ?4)').bind(crypto.randomUUID(), itemId, userId, body).run();
  await logAction(env, workspaceId, itemId, userId, 'commented');
}

export type Action = 'submit' | 'withdraw' | 'approve' | 'return' | 'schedule';
export const ACTIONS: Action[] = ['submit', 'withdraw', 'approve', 'return', 'schedule'];
/** From which statuses an action starts, and where it ends. */
const FLOW: Record<Exclude<Action, 'schedule'>, { from: Status[]; to: Status; log: string }> = {
  submit: { from: ['draft', 'returned'], to: 'review', log: 'submitted' },
  withdraw: { from: ['review', 'approved'], to: 'draft', log: 'withdrawn' },
  approve: { from: ['review'], to: 'approved', log: 'approved' },
  return: { from: ['review'], to: 'returned', log: 'returned' },
};

export type Moved = { ok: true; status: Status; groupId?: string } | { ok: false; status: 400 | 402 | 404 | 409 | 422 | 500; error: string };

export async function move(env: Env, ws: Workspace, item: Item, action: Action, userId: string, comment: string): Promise<Moved> {
  if (action === 'schedule') return schedule(env, ws, item, userId);
  const step = FLOW[action];
  if (action === 'submit' && (!item.content.trim() || item.channelIds.length === 0)) return { ok: false, status: 400, error: 'Write the text and choose at least one channel first.' };
  if (action === 'return' && !comment.trim()) return { ok: false, status: 400, error: 'Write what should change: a return needs a comment.' };
  const decides = action === 'approve' || action === 'return';
  const marks = step.from.map((_, i) => `?${i + 4}`).join(',');
  const by = `?${step.from.length + 4}`;
  const r = await env.DB
    .prepare(`UPDATE workspace_items SET status = ?3, decided_by = ${decides ? by : 'NULL'}, decided_at = ${decides ? 'unixepoch()' : 'NULL'}, updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2 AND status IN (${marks}) AND (${by} IS NOT NULL)`)
    .bind(item.id, ws.id, step.to, ...step.from, userId).run();
  if (!r.meta.changes) return { ok: false, status: 409, error: `This post is “${item.status}” now: it cannot be ${step.log}.` };
  if (action === 'return') await env.DB.prepare('INSERT INTO workspace_comments (id, item_id, author_id, body) VALUES (?1, ?2, ?3, ?4)').bind(crypto.randomUUID(), item.id, userId, comment.trim()).run();
  await logAction(env, ws.id, item.id, userId, step.log);
  return { ok: true, status: step.to };
}

async function schedule(env: Env, ws: Workspace, item: Item, userId: string): Promise<Moved> {
  if (item.status !== 'approved') return { ok: false, status: 409, error: 'Only an approved post can be scheduled.' };
  if (item.scheduledAt === null) return { ok: false, status: 400, error: 'Choose the time of the post first.' };
  // the owner's account, the owner's channels, the owner's quota: the same gate as any post
  const checked = await validateCreatePost(env, ws.ownerId, { content: item.content, channelIds: item.channelIds, mediaUrl: item.mediaUrl, scheduledAt: item.scheduledAt });
  if (!checked.ok) {
    let msg = 'This post cannot be scheduled.';
    try { const j = (await checked.response.json()) as { error?: string }; if (j.error) msg = j.error; } catch { /* keep the generic text */ }
    return { ok: false, status: 422, error: msg };
  }
  const v = checked.v, units = postUnits(v.channels.length);
  // claim the item first (approved → scheduled), so a second click finds nothing to claim and makes no second post
  const claim = await env.DB.prepare("UPDATE workspace_items SET status = 'scheduled', decided_by = ?3, decided_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2 AND status = 'approved'").bind(item.id, ws.id, userId).run();
  if (!claim.meta.changes) return { ok: false, status: 409, error: 'This post was already scheduled.' };
  const quota = await takeUiQuota(env, ws.ownerId, units);
  const undo = async (): Promise<void> => { await env.DB.prepare("UPDATE workspace_items SET status = 'approved' WHERE id = ?1 AND status = 'scheduled' AND group_id IS NULL").bind(item.id).run(); };
  if (!quota.ok) {
    await undo();
    let msg = 'The plan’s post quota is used up.';
    try { const j = (await quota.response.json()) as { error?: string }; if (j.error) msg = j.error; } catch { /* generic */ }
    return { ok: false, status: 402, error: msg };
  }
  const saved = await insertPostGroup(env, ws.ownerId, v, uiChargeLog(env, ws.ownerId, quota.reservation, units));
  await settleUiQuota(env, ws.ownerId, quota.reservation, units, saved.ok);
  if (!saved.ok) { await undo(); return { ok: false, status: 500, error: 'Could not schedule the post. Please try again.' }; }
  await env.DB.prepare('UPDATE workspace_items SET group_id = ?2 WHERE id = ?1').bind(item.id, saved.groupId).run();
  await logAction(env, ws.id, item.id, userId, 'scheduled');
  return { ok: true, status: 'scheduled', groupId: saved.groupId };
}

/** The owner's active channels, as the team may see them: id, network and label. No credentials ever leave the server. */
export async function ownerChannels(env: Env, ownerId: string): Promise<{ id: string; type: string; name: string }[]> {
  const { results } = await env.DB.prepare('SELECT id, type, name FROM channels WHERE user_id = ?1 AND is_active = 1 ORDER BY created_at').bind(ownerId).all<{ id: string; type: string; name: string }>();
  return results;
}
