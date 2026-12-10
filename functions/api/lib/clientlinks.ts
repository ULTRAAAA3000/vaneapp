/**
 * Cowork: the approval link for a client who has no account (closed preview, documentation/COWORK_IMPLEMENTATION.md).
 * The owner makes a link for posts that are in review. The token is 32 random bytes in the link's #fragment (never in a server log or a
 * Referer); only its SHA-256 is stored. The link opens exactly the posts it was made for, for 14 days by default, until the owner revokes it,
 * and lets the client do three things only: approve, return with a comment, comment. Scheduling stays with the owner.
 */
import type { Env } from '../../../types';
import { hashApiKey } from './apikeys';
import { COMMENT_MAX, getItem, logAction, ownerChannels } from './workspaceitems';
import { ownerOwnsMedia } from './library';
import type { Workspace } from './workspace';

export const LINK_DAYS = 14;
export const LINK_DAYS_MAX = 30;
export const LINK_ITEMS_MAX = 20;
export const LABEL_MAX = 60;
/** What one link may do in an hour, and how many comments a client may leave under one post: a link in the wrong hands cannot flood the owner. */
export const CLIENT_ACTS_PER_HOUR = 20;
export const CLIENT_COMMENTS_PER_POST = 30;

export interface LinkInfo { id: string; label: string; itemCount: number; expiresAt: number; lastUsedAt: number | null; createdAt: number }
export interface LinkRow { id: string; workspaceId: string; label: string; itemIds: string[]; createdBy: string; ownerId: string }

const nowS = (): number => Math.floor(Date.now() / 1000);
const tokenOf = (): string => Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, '0')).join('');

export type Made = { ok: true; id: string; token: string; expiresAt: number } | { ok: false; status: 400 | 404 | 409; error: string };

export async function createLink(env: Env, ws: Workspace, by: string, label: string, itemIds: string[], days: number): Promise<Made> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0 || ids.length > LINK_ITEMS_MAX) return { ok: false, status: 400, error: `Choose 1 to ${LINK_ITEMS_MAX} posts.` };
  for (const id of ids) {
    const it = await getItem(env, ws.id, id);
    if (!it) return { ok: false, status: 404, error: 'A chosen post was not found.' };
    if (it.status !== 'review') return { ok: false, status: 409, error: 'Only posts that are in review can go to a client. Send the post to review first.' };
  }
  const id = crypto.randomUUID(), token = tokenOf(), expiresAt = nowS() + Math.min(Math.max(1, Math.floor(days)), LINK_DAYS_MAX) * 86400;
  await env.DB.prepare('INSERT INTO approval_links (id, workspace_id, token_hash, label, item_ids, created_by, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(id, ws.id, await hashApiKey(token), label, JSON.stringify(ids), by, expiresAt).run();
  await logAction(env, ws.id, null, by, 'link_created');
  return { ok: true, id, token, expiresAt };
}

export async function listLinks(env: Env, workspaceId: string): Promise<LinkInfo[]> {
  const { results } = await env.DB
    .prepare('SELECT id, label, item_ids, expires_at, last_used_at, created_at FROM approval_links WHERE workspace_id = ?1 AND revoked_at IS NULL AND expires_at > ?2 ORDER BY created_at DESC LIMIT 50')
    .bind(workspaceId, nowS()).all<{ id: string; label: string; item_ids: string; expires_at: number; last_used_at: number | null; created_at: number }>();
  return results.map((r) => ({ id: r.id, label: r.label, itemCount: (JSON.parse(r.item_ids) as string[]).length, expiresAt: r.expires_at, lastUsedAt: r.last_used_at, createdAt: r.created_at }));
}

export async function revokeLink(env: Env, workspaceId: string, id: string, by: string): Promise<boolean> {
  const r = await env.DB.prepare('UPDATE approval_links SET revoked_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2 AND revoked_at IS NULL').bind(id, workspaceId).run();
  if (r.meta.changes) await logAction(env, workspaceId, null, by, 'link_revoked');
  return r.meta.changes > 0;
}

/** The link this token opens, or null: unknown, revoked and expired all look the same. */
export async function resolveLink(env: Env, token: string): Promise<LinkRow | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const r = await env.DB
    .prepare('SELECT l.id, l.workspace_id, l.label, l.item_ids, l.created_by, w.owner_id FROM approval_links l JOIN workspaces w ON w.id = l.workspace_id WHERE l.token_hash = ?1 AND l.revoked_at IS NULL AND l.expires_at > ?2')
    .bind(await hashApiKey(token), nowS()).first<{ id: string; workspace_id: string; label: string; item_ids: string; created_by: string; owner_id: string }>();
  if (!r) return null;
  await env.DB.prepare('UPDATE approval_links SET last_used_at = unixepoch() WHERE id = ?1').bind(r.id).run();
  return { id: r.id, workspaceId: r.workspace_id, label: r.label, itemIds: JSON.parse(r.item_ids), createdBy: r.created_by, ownerId: r.owner_id };
}

export interface ClientPost { id: string; content: string; mediaUrl: string | null; channels: string; scheduledAt: number | null; status: string; comments: { from: string; body: string; at: number }[] }

/**
 * What the client sees: the posts of the link, their text, channel names (no ids, no credentials), time, state and the client's own comments.
 * Not the team's talk: comments written by team members stay inside the workspace.
 * A post that is back to a draft (withdrawn, being reworked) shows no text at all until it is sent to review again.
 */
export async function clientView(env: Env, link: LinkRow, origin: string): Promise<ClientPost[]> {
  const names = new Map((await ownerChannels(env, link.ownerId)).map((c) => [c.id, c.name]));
  const out: ClientPost[] = [];
  for (const id of link.itemIds) {
    const it = await getItem(env, link.workspaceId, id);
    if (!it) continue;
    if (it.status === 'draft') { out.push({ id: it.id, content: '', mediaUrl: null, channels: '', scheduledAt: null, status: 'draft', comments: [] }); continue; }
    // only what the client wrote itself: the team's comments (and the reasons the owner gave when returning) are internal
    const { results } = await env.DB.prepare('SELECT c.body, c.client_label, c.created_at FROM workspace_comments c WHERE c.item_id = ?1 AND c.client_label IS NOT NULL ORDER BY c.created_at, c.rowid')
      .bind(id).all<{ body: string; client_label: string | null; created_at: number }>();
    const media = it.mediaUrl && (await ownerOwnsMedia(env, link.ownerId, it.mediaUrl, origin)) ? it.mediaUrl : null;
    out.push({
      id: it.id, content: it.content, mediaUrl: media, channels: it.channelIds.map((c) => names.get(c) ?? 'a channel').join(', '), scheduledAt: it.scheduledAt, status: it.status,
      comments: results.map((c) => ({ from: c.client_label ?? 'Team', body: c.body, at: c.created_at })),
    });
  }
  return out;
}

export type ClientAction = 'approve' | 'return' | 'comment';
export type Acted = { ok: true } | { ok: false; status: 400 | 404 | 409; error: string };

export async function clientAct(env: Env, link: LinkRow, itemId: string, action: ClientAction, comment: string): Promise<Acted> {
  if (!link.itemIds.includes(itemId)) return { ok: false, status: 404, error: 'Not found.' };
  const it = await getItem(env, link.workspaceId, itemId);
  if (!it) return { ok: false, status: 404, error: 'Not found.' };
  if (it.status === 'draft') return { ok: false, status: 409, error: 'This post is being reworked by the team. It will be sent to you again.' };
  const text = comment.trim();
  if (text.length > COMMENT_MAX) return { ok: false, status: 400, error: `A comment can be at most ${COMMENT_MAX} characters.` };
  if ((action === 'return' || action === 'comment') && !text) return { ok: false, status: 400, error: action === 'return' ? 'Write what should change.' : 'Write a comment.' };
  if (action !== 'approve') {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_comments WHERE item_id = ?1 AND client_label IS NOT NULL').bind(itemId).first<{ n: number }>();
    if ((n?.n ?? 0) >= CLIENT_COMMENTS_PER_POST) return { ok: false, status: 409, error: 'This post has enough comments from the link already. Please tell the sender directly.' };
  }
  const who = link.label || 'Client';
  const note = (): Promise<unknown> => env.DB.prepare('INSERT INTO workspace_comments (id, item_id, author_id, body, client_label) VALUES (?1, ?2, ?3, ?4, ?5)').bind(crypto.randomUUID(), itemId, link.createdBy, text, who).run();
  if (action === 'comment') { await note(); await env.DB.prepare('INSERT INTO workspace_log (workspace_id, item_id, user_id, action) VALUES (?1, ?2, NULL, ?3)').bind(link.workspaceId, itemId, 'client_commented').run(); return { ok: true }; }
  const to = action === 'approve' ? 'approved' : 'returned';
  const r = await env.DB.prepare("UPDATE workspace_items SET status = ?3, decided_by = NULL, decided_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2 AND status = 'review'").bind(itemId, link.workspaceId, to).run();
  if (!r.meta.changes) return { ok: false, status: 409, error: 'This post is not waiting for approval any more.' };
  if (action === 'return') await note();
  await env.DB.prepare('INSERT INTO workspace_log (workspace_id, item_id, user_id, action) VALUES (?1, ?2, NULL, ?3)').bind(link.workspaceId, itemId, action === 'approve' ? 'client_approved' : 'client_returned').run();
  return { ok: true };
}
