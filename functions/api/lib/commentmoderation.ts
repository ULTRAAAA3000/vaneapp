/**
 * Moderation of comments on profile posts (the Vane feed). The rules, in one place:
 *
 *   - A signed-in person may report a comment or reply that is not their own, once per comment. The report keeps a copy of the text.
 *   - The admin (/admin → Reports → Comments) dismisses the reports, deletes that one comment (its replies go with it), deletes every comment
 *     of its author, or switches commenting off for the author altogether (comment_blocks, checked by POST /api/profile/comments).
 *   - The author is told in the Activity tab of the chat (comment_notices, read by lib/chatactivity.ts), with the reason the admin gives.
 *   - Posts, likes and reposts of the author are not touched: this is about what they write under other people's posts.
 */
import type { Env } from '../../../types';
import { MAX_MOD_REASON } from './postmoderation';
import { isMissingTable } from './socials';

export { MAX_MOD_REASON };
export const NEEDS_MIGRATION = 'Comment moderation is not set up yet. Run: npm run db:migrate:comment-moderation';
export const COMMENTS_BLOCKED_MESSAGE = 'Vane moderation switched off commenting for this account.';

export type CommentNoticeKind = 'comment_removed' | 'comments_removed' | 'commenting_blocked' | 'commenting_unblocked';

/** May this account not comment? A database without the table yet blocks nobody. */
export async function commentsBlocked(env: Pick<Env, 'DB'>, userId: string): Promise<boolean> {
  try {
    return !!(await env.DB.prepare('SELECT 1 AS x FROM comment_blocks WHERE user_id = ?1').bind(userId).first());
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

const notice = (env: Env, userId: string, kind: CommentNoticeKind, text: string, reason: string) =>
  env.DB
    .prepare('INSERT INTO comment_notices (id, user_id, kind, post_text, reason) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), userId, kind, text.slice(0, 140), reason);

// ───────────────────────── reporting ─────────────────────────

export type ReportResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/** Stores one report. A second one by the same person for the same comment answers "ok" and stores nothing. */
export async function reportComment(env: Env, reporterId: string, commentId: string, reason: string, details: string): Promise<ReportResult> {
  const c = await env.DB
    .prepare('SELECT post_id, user_id, body FROM profile_post_comments WHERE id = ?1')
    .bind(commentId)
    .first<{ post_id: string; user_id: string; body: string }>();
  if (!c) return { ok: false, status: 404, error: 'This comment is gone.' };
  if (c.user_id === reporterId) return { ok: false, status: 400, error: 'This is your own comment.' };
  await env.DB
    .prepare('INSERT OR IGNORE INTO comment_reports (id, comment_id, post_id, author_id, reporter_id, reason, details, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
    .bind(crypto.randomUUID(), commentId, c.post_id, c.user_id, reporterId, reason, details, c.body)
    .run();
  return { ok: true };
}

// ───────────────────────── the admin's decisions ─────────────────────────

export async function dismissCommentReports(env: Env, commentId: string): Promise<boolean> {
  const r = await env.DB.prepare(`UPDATE comment_reports SET status = 'dismissed', handled_at = unixepoch() WHERE comment_id = ?1 AND status = 'open'`).bind(commentId).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Deletes one comment with its replies, closes the reports about them and tells the author, in one batch. Returns the author, or null when it is gone. */
export async function removeOneComment(env: Env, commentId: string, reason: string): Promise<{ authorId: string } | null> {
  const c = await env.DB.prepare('SELECT user_id, body FROM profile_post_comments WHERE id = ?1').bind(commentId).first<{ user_id: string; body: string }>();
  if (!c) return null;
  await env.DB.batch([
    env.DB.prepare(`UPDATE comment_reports SET status = 'removed', handled_at = unixepoch() WHERE status != 'removed' AND comment_id IN (SELECT id FROM profile_post_comments WHERE id = ?1 OR parent_id = ?1)`).bind(commentId),
    env.DB.prepare('DELETE FROM profile_post_comments WHERE id = ?1 OR parent_id = ?1').bind(commentId),
    notice(env, c.user_id, 'comment_removed', c.body.replace(/\s+/g, ' ').trim(), reason),
  ]);
  return { authorId: c.user_id };
}

/** Deletes every comment and reply of an account (and the replies others wrote under them). Returns how many of the account's own were deleted, or null when it wrote none. */
export async function removeAllComments(env: Env, userId: string, reason: string): Promise<number | null> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_post_comments WHERE user_id = ?1').bind(userId).first<{ n: number }>();
  const n = row?.n ?? 0;
  if (n === 0) return null;
  const MINE = `(SELECT id FROM profile_post_comments WHERE user_id = ?1 OR parent_id IN (SELECT id FROM profile_post_comments WHERE user_id = ?1))`;
  await env.DB.batch([
    env.DB.prepare(`UPDATE comment_reports SET status = 'removed', handled_at = unixepoch() WHERE status != 'removed' AND comment_id IN ${MINE}`).bind(userId),
    env.DB.prepare(`DELETE FROM profile_post_comments WHERE user_id = ?1 OR parent_id IN (SELECT id FROM (SELECT id FROM profile_post_comments WHERE user_id = ?1))`).bind(userId),
    notice(env, userId, 'comments_removed', n === 1 ? '1 comment' : `${n} comments`, reason),
  ]);
  return n;
}

/** Switches commenting off or back on. The author is told only when something changed. Returns false when there is no such account. */
export async function setCommentBlock(env: Env, userId: string, blocked: boolean, reason: string): Promise<boolean> {
  if (!(await env.DB.prepare('SELECT 1 AS x FROM users WHERE id = ?1').bind(userId).first())) return false;
  const r = blocked
    ? await env.DB.prepare('INSERT OR IGNORE INTO comment_blocks (user_id, reason) VALUES (?1, ?2)').bind(userId, reason).run()
    : await env.DB.prepare('DELETE FROM comment_blocks WHERE user_id = ?1').bind(userId).run();
  if ((r.meta?.changes ?? 0) > 0) await notice(env, userId, blocked ? 'commenting_blocked' : 'commenting_unblocked', '', blocked ? reason : '').run();
  return true;
}

// ───────────────────────── the admin's list ─────────────────────────

interface ReportRow {
  comment_id: string; post_id: string; author_id: string; reason: string; details: string; body: string; status: string; created_at: number;
  handle: string | null; name: string | null; email: string; reporter: string; present: number; blocked: number; total: number;
}

export interface ReportedComment {
  commentId: string;
  postId: string;
  authorId: string;
  handle: string | null;
  name: string;
  email: string;
  body: string;
  status: 'open' | 'dismissed' | 'removed';
  /** is the comment still there */
  exists: boolean;
  /** may the author not comment now */
  authorBlocked: boolean;
  /** how many comments the author has written (what "Delete all" would remove) */
  authorComments: number;
  lastAt: number;
  reports: { reason: string; details: string; reporter: string; createdAt: number }[];
}

/** Reported comments, one entry per comment, the ones that wait for a decision first. */
export async function listCommentReports(env: Env): Promise<ReportedComment[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT r.comment_id, r.post_id, r.author_id, r.reason, r.details, r.body, r.status, r.created_at, p.handle, p.name, u.email,
              COALESCE('@' || rp.handle, ru.email) AS reporter,
              EXISTS (SELECT 1 FROM profile_post_comments c WHERE c.id = r.comment_id) AS present,
              EXISTS (SELECT 1 FROM comment_blocks b WHERE b.user_id = r.author_id) AS blocked,
              (SELECT COUNT(*) FROM profile_post_comments c WHERE c.user_id = r.author_id) AS total
         FROM comment_reports r
         JOIN users u ON u.id = r.author_id
         JOIN users ru ON ru.id = r.reporter_id
         LEFT JOIN profiles p ON p.user_id = r.author_id
         LEFT JOIN profiles rp ON rp.user_id = r.reporter_id
        ORDER BY (r.status = 'open') DESC, r.created_at DESC
        LIMIT 300`,
    )
    .all<ReportRow>();
  const by = new Map<string, ReportedComment>();
  for (const r of results) {
    let e = by.get(r.comment_id);
    if (!e) {
      e = {
        commentId: r.comment_id, postId: r.post_id, authorId: r.author_id, handle: r.handle, name: r.name || r.handle || r.email, email: r.email, body: r.body,
        status: r.status as ReportedComment['status'], exists: r.present === 1, authorBlocked: r.blocked === 1, authorComments: r.total, lastAt: r.created_at, reports: [],
      };
      by.set(r.comment_id, e);
    }
    e.reports.push({ reason: r.reason, details: r.details, reporter: r.reporter, createdAt: r.created_at });
  }
  return [...by.values()];
}

export async function listCommentBlocks(env: Env): Promise<{ userId: string; handle: string | null; email: string; reason: string; createdAt: number }[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT b.user_id, b.reason, b.created_at, p.handle, u.email FROM comment_blocks b JOIN users u ON u.id = b.user_id
         LEFT JOIN profiles p ON p.user_id = b.user_id ORDER BY b.created_at DESC LIMIT 200`,
    )
    .all<{ user_id: string; reason: string; created_at: number; handle: string | null; email: string }>();
  return results.map((r) => ({ userId: r.user_id, handle: r.handle, email: r.email, reason: r.reason, createdAt: r.created_at }));
}
