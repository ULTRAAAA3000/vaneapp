/**
 * Comments on a profile post (the public feed, and vaneapp.dev/@handle). Any signed-in account may comment, whether or not it
 * has a public profile of its own. A database without migrations/0016-profile-post-comments.sql simply has the feature off
 * (featureMissing below) — nothing else about posts or likes is affected.
 *
 * Replies (migrations/0019-comment-replies.sql): a comment may have replies, one level deep. A reply to a reply is stored under
 * the same top-level comment (the client puts "@name" in front of the text), so the feed shows a comment and a row of answers.
 * A database without that migration lists its comments exactly as before and answers "not switched on" to a reply.
 */
import type { Env } from '../../../types';
import { blockedFromPost } from './feedaccess';
import { postIsPublic } from './profileposts';

export const MAX_COMMENT_LENGTH = 280;
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 30;
/** How many replies come with each comment in the first answer; the rest is fetched with listReplies. */
export const REPLY_PREVIEW = 2;

const isMissing = (err: unknown): boolean => /no such table|no such column|has no column named/i.test(err instanceof Error ? err.message : '');
export const featureMissing = isMissing;
const noReplyColumn = (err: unknown): boolean => /no such column:?\s*(c\.)?parent_id|no column named parent_id/i.test(err instanceof Error ? err.message : '');

export interface Comment {
  id: string;
  postId: string;
  userId: string;
  handle: string | null;
  name: string;
  avatarKey: string | null;
  body: string;
  createdAt: number;
  /** null for a top-level comment, the top-level comment's id for a reply */
  parentId: string | null;
  /** top-level comments only: how many replies it has, and the first few of them (oldest first) */
  replyCount?: number;
  replies?: Comment[];
}

interface Row { rid: number; id: string; post_id: string; user_id: string; body: string; created_at: number; parent_id: string | null; handle: string | null; name: string | null; avatar_key: string | null }

const toComment = (r: Row): Comment => ({
  id: r.id, postId: r.post_id, userId: r.user_id, handle: r.handle, name: r.name || (r.handle ? `@${r.handle}` : 'Someone'),
  avatarKey: r.avatar_key, body: r.body, createdAt: r.created_at, parentId: r.parent_id ?? null,
});

// A commenter need not have a public profile, so the join is LEFT: without one, handle/name/avatar_key come back null.
// c.rowid (not the random id) breaks a same-second tie in the order comments were actually made.
const COLS = (withParent: boolean): string => `c.rowid AS rid, c.id, c.post_id, c.user_id, c.body, c.created_at, ${withParent ? 'c.parent_id' : 'NULL AS parent_id'}, p.handle, p.name, p.avatar_key`;
const FROM = 'FROM profile_post_comments c LEFT JOIN profiles p ON p.user_id = c.user_id';
const SELECT = (withParent = true): string => `SELECT ${COLS(withParent)} ${FROM}`;

const CURSOR = /^(\d{1,12})_(\d{1,19})$/;
const clampLimit = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(n))) : PAGE_SIZE);

export interface Page { comments: Comment[]; next: string | null }

/**
 * A post's top-level comments, newest first (same order as the feed itself), each with its reply count and the first
 * REPLY_PREVIEW replies. `before` is the `next` of the previous page.
 */
export async function listComments(env: Env, postId: string, o: { limit?: number; before?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const args: unknown[] = [postId];
  let cursor = '';
  if (c) { args.push(Number(c[1]), Number(c[2])); cursor = 'AND (c.created_at < ?2 OR (c.created_at = ?2 AND c.rowid < ?3))'; }
  const run = (withParent: boolean) => env.DB
    .prepare(`${SELECT(withParent)} WHERE c.post_id = ?1 ${withParent ? 'AND c.parent_id IS NULL' : ''} ${cursor} ORDER BY c.created_at DESC, c.rowid DESC LIMIT ${limit + 1}`)
    .bind(...args)
    .all<Row>();
  try {
    let results: Row[];
    let withParent = true;
    try { results = (await run(true)).results; } catch (err) {
      if (!noReplyColumn(err)) throw err;
      withParent = false;                          // a database from before replies: the flat list, exactly as it was
      results = (await run(false)).results;
    }
    const more = results.length > limit;
    const shown = more ? results.slice(0, limit) : results;
    const last = shown[shown.length - 1];
    const comments = shown.map(toComment);
    if (withParent) await attachReplies(env, comments);
    return { comments, next: more && last ? `${last.created_at}_${last.rid}` : null };
  } catch (err) {
    if (!isMissing(err)) throw err;
    return { comments: [], next: null };
  }
}

/** Fills in replyCount and the first REPLY_PREVIEW replies of each comment, in two queries however many comments there are. */
async function attachReplies(env: Env, comments: Comment[]): Promise<void> {
  if (!comments.length) return;
  const ids = comments.map((c) => c.id);
  const marks = ids.map((_, i) => `?${i + 1}`).join(',');
  const [counts, previews] = await Promise.all([
    env.DB.prepare(`SELECT parent_id, COUNT(*) AS n FROM profile_post_comments WHERE parent_id IN (${marks}) GROUP BY parent_id`).bind(...ids).all<{ parent_id: string; n: number }>(),
    env.DB
      .prepare(
        `SELECT * FROM (SELECT ${COLS(true)}, ROW_NUMBER() OVER (PARTITION BY c.parent_id ORDER BY c.created_at, c.rowid) AS rn ${FROM} WHERE c.parent_id IN (${marks}))
          WHERE rn <= ${REPLY_PREVIEW} ORDER BY created_at, rid`,
      )
      .bind(...ids)
      .all<Row>(),
  ]);
  const n = new Map(counts.results.map((r) => [r.parent_id, r.n]));
  const by = new Map<string, Comment[]>();
  for (const r of previews.results) {
    const list = by.get(r.parent_id as string) ?? [];
    list.push(toComment(r));
    by.set(r.parent_id as string, list);
  }
  for (const c of comments) { c.replyCount = n.get(c.id) ?? 0; c.replies = by.get(c.id) ?? []; }
}

/** The replies of one comment, oldest first (a conversation reads downwards). `after` is the `next` of the previous page. */
export async function listReplies(env: Env, parentId: string, o: { limit?: number; after?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.after ? CURSOR.exec(o.after) : null;
  const args: unknown[] = [parentId];
  let cursor = '';
  if (c) { args.push(Number(c[1]), Number(c[2])); cursor = 'AND (c.created_at > ?2 OR (c.created_at = ?2 AND c.rowid > ?3))'; }
  try {
    const { results } = await env.DB
      .prepare(`${SELECT(true)} WHERE c.parent_id = ?1 ${cursor} ORDER BY c.created_at, c.rowid LIMIT ${limit + 1}`)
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

/** Is `parentId` a comment of the post `postId`? (The replies of a comment are read only through the post they belong to.) */
export async function commentBelongsTo(env: Env, parentId: string, postId: string): Promise<boolean> {
  try {
    return !!(await env.DB.prepare('SELECT 1 AS x FROM profile_post_comments WHERE id = ?1 AND post_id = ?2').bind(parentId, postId).first());
  } catch (err) {
    if (!isMissing(err)) throw err;
    return false;
  }
}

export type AddResult = { ok: true; comment: Comment; count: number } | { ok: false; status: number; error: string };

/**
 * Only a post that is public right now takes a comment. With `parentId` the comment is a reply: the parent must be a comment of
 * the same post, and a reply to a reply goes under that reply's own top-level comment. Throws (featureMissing) when the database
 * has no replies column yet, so the route can say which migration to run.
 */
export async function addComment(env: Env, userId: string, postId: string, body: string, parentId: string | null = null): Promise<AddResult> {
  if (!(await postIsPublic(env, postId)) || (await blockedFromPost(env, userId, postId))) return { ok: false, status: 404, error: 'This post is not available.' };
  let top: string | null = null;
  if (parentId) {
    const parent = await env.DB
      .prepare('SELECT id, post_id, parent_id FROM profile_post_comments WHERE id = ?1')
      .bind(parentId)
      .first<{ id: string; post_id: string; parent_id: string | null }>();
    if (!parent || parent.post_id !== postId) return { ok: false, status: 404, error: 'That comment is gone.' };
    top = parent.parent_id ?? parent.id;
  }
  const id = crypto.randomUUID();
  if (top) await env.DB.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body, parent_id) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, postId, userId, body, top).run();
  else await env.DB.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?1, ?2, ?3, ?4)').bind(id, postId, userId, body).run();
  let row: Row | null;
  try { row = await env.DB.prepare(`${SELECT(true)} WHERE c.id = ?1`).bind(id).first<Row>(); } catch (err) {
    if (!noReplyColumn(err)) throw err;
    row = await env.DB.prepare(`${SELECT(false)} WHERE c.id = ?1`).bind(id).first<Row>();
  }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_post_comments WHERE post_id = ?1').bind(postId).first<{ n: number }>();
  const comment = toComment(row!);
  if (!comment.parentId) { comment.replyCount = 0; comment.replies = []; }
  return { ok: true, comment, count: n?.n ?? 0 };
}

export type DeleteResult = { ok: true; count: number } | { ok: false; status: number; error: string };

/** The comment's own author may delete it (its replies go with it); `asAdmin` lets the admin remove anyone's (moderation after the fact). */
export async function deleteComment(env: Env, userId: string, commentId: string, asAdmin = false): Promise<DeleteResult> {
  const row = await env.DB.prepare('SELECT post_id, user_id FROM profile_post_comments WHERE id = ?1').bind(commentId).first<{ post_id: string; user_id: string }>();
  if (!row) return { ok: false, status: 404, error: 'No such comment.' };
  if (!asAdmin && row.user_id !== userId) return { ok: false, status: 403, error: 'Not your comment.' };
  try {
    await env.DB.prepare('DELETE FROM profile_post_comments WHERE id = ?1 OR parent_id = ?1').bind(commentId).run();
  } catch (err) {
    if (!noReplyColumn(err)) throw err;
    await env.DB.prepare('DELETE FROM profile_post_comments WHERE id = ?1').bind(commentId).run();   // before replies existed
  }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_post_comments WHERE post_id = ?1').bind(row.post_id).first<{ n: number }>();
  return { ok: true, count: n?.n ?? 0 };
}
