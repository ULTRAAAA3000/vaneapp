/**
 * Comments on a profile post (the public feed, and vaneapp.dev/@handle). Any signed-in account may comment, whether or not it
 * has a public profile of its own. A database without migrations/0016-profile-post-comments.sql simply has the feature off
 * (featureMissing below) — nothing else about posts or likes is affected.
 */
import type { Env } from '../../../types';
import { postIsPublic } from './profileposts';

export const MAX_COMMENT_LENGTH = 280;
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 30;

const isMissing = (err: unknown): boolean => /no such table|no such column/i.test(err instanceof Error ? err.message : '');
export const featureMissing = isMissing;

export interface Comment {
  id: string;
  postId: string;
  userId: string;
  handle: string | null;
  name: string;
  avatarKey: string | null;
  body: string;
  createdAt: number;
}

interface Row { rid: number; id: string; post_id: string; user_id: string; body: string; created_at: number; handle: string | null; name: string | null; avatar_key: string | null }

const toComment = (r: Row): Comment => ({
  id: r.id, postId: r.post_id, userId: r.user_id, handle: r.handle, name: r.name || (r.handle ? `@${r.handle}` : 'Someone'),
  avatarKey: r.avatar_key, body: r.body, createdAt: r.created_at,
});

// A commenter need not have a public profile, so the join is LEFT: without one, handle/name/avatar_key come back null.
// c.rowid (not the random id) breaks a same-second tie in the order comments were actually made, oldest of the tie last.
const SELECT = `SELECT c.rowid AS rid, c.id, c.post_id, c.user_id, c.body, c.created_at, p.handle, p.name, p.avatar_key
                  FROM profile_post_comments c LEFT JOIN profiles p ON p.user_id = c.user_id`;

const CURSOR = /^(\d{1,12})_(\d{1,19})$/;
const clampLimit = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(n))) : PAGE_SIZE);

export interface Page { comments: Comment[]; next: string | null }

/** A post's comments, newest first (same order as the feed itself). `before` is the `next` of the previous page. */
export async function listComments(env: Env, postId: string, o: { limit?: number; before?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const args: unknown[] = [postId];
  let cursor = '';
  if (c) { args.push(Number(c[1]), Number(c[2])); cursor = 'AND (c.created_at < ?2 OR (c.created_at = ?2 AND c.rowid < ?3))'; }
  try {
    const { results } = await env.DB
      .prepare(`${SELECT} WHERE c.post_id = ?1 ${cursor} ORDER BY c.created_at DESC, c.rowid DESC LIMIT ${limit + 1}`)
      .bind(...args)
      .all<Row>();
    const more = results.length > limit;
    const shown = more ? results.slice(0, limit) : results;
    const last = shown[shown.length - 1];
    return { comments: shown.map(toComment), next: more && last ? `${last.created_at}_${last.rid}` : null };
  } catch (err) {
    if (!isMissing(err)) throw err;
    return { comments: [], next: null };
  }
}

export type AddResult = { ok: true; comment: Comment; count: number } | { ok: false; status: number; error: string };

/** Only a post that is public right now takes a comment. */
export async function addComment(env: Env, userId: string, postId: string, body: string): Promise<AddResult> {
  if (!(await postIsPublic(env, postId))) return { ok: false, status: 404, error: 'This post is not available.' };
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?1, ?2, ?3, ?4)').bind(id, postId, userId, body).run();
  const row = await env.DB.prepare(`${SELECT} WHERE c.id = ?1`).bind(id).first<Row>();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_post_comments WHERE post_id = ?1').bind(postId).first<{ n: number }>();
  return { ok: true, comment: toComment(row!), count: n?.n ?? 0 };
}

export type DeleteResult = { ok: true; count: number } | { ok: false; status: number; error: string };

/** The comment's own author may delete it; `asAdmin` lets the admin remove anyone's (moderation after the fact). */
export async function deleteComment(env: Env, userId: string, commentId: string, asAdmin = false): Promise<DeleteResult> {
  const row = await env.DB.prepare('SELECT post_id, user_id FROM profile_post_comments WHERE id = ?1').bind(commentId).first<{ post_id: string; user_id: string }>();
  if (!row) return { ok: false, status: 404, error: 'No such comment.' };
  if (!asAdmin && row.user_id !== userId) return { ok: false, status: 403, error: 'Not your comment.' };
  await env.DB.prepare('DELETE FROM profile_post_comments WHERE id = ?1').bind(commentId).run();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_post_comments WHERE post_id = ?1').bind(row.post_id).first<{ n: number }>();
  return { ok: true, count: n?.n ?? 0 };
}
