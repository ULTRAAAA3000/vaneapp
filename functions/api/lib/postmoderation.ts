/**
 * Moderation of profile posts (the Vane feed and the public pages). The rules, in one place:
 *
 *   - A signed-in person may report a public post that is not their own, once per post. The report keeps a copy of what was reported.
 *   - The admin (/admin → Reports) dismisses the reports of a post, or removes the post, and may block its author from posting.
 *   - Removing deletes the rows of that post on the author's own page ('vane' channel) with their likes, comments, reposts and hashtags.
 *     The same text sent to other networks is not touched: Vane has no say there.
 *   - A blocked author cannot publish to their Vane profile (lib: posts/create.ts when scheduling, worker/src/dispatch.ts when the time comes).
 *     Their other channels keep working, and their older posts stay unless the admin removes them.
 *   - The author is told in the Activity tab of the chat (moderation_notices, read by lib/chatactivity.ts).
 */
import type { Env } from '../../../types';
import { isMissingTable } from './socials';

export const NEEDS_MIGRATION = 'Post moderation is not set up yet. Run: npm run db:migrate:moderation';
export const POST_REPORT_REASONS: Record<string, string> = {
  spam: 'Spam or scam',
  offensive: 'Insults or hate',
  adult: 'Sexual content',
  violence: 'Violence',
  illegal: 'Illegal content',
  other: 'Something else',
};
export const MAX_REPORT_DETAILS = 500;
export const MAX_MOD_REASON = 300;
export const BLOCKED_MESSAGE = 'Vane moderation switched off posting to the Vane feed for this account. Remove your Vane profile from the channels to post elsewhere.';

/** 'warning' comes from account_warnings (lib/accountmoderation.ts), the comment ones from comment_notices (lib/commentmoderation.ts), the others from moderation_notices. */
export type NoticeKind = 'post_removed' | 'posting_blocked' | 'posting_unblocked' | 'warning' | 'comment_removed' | 'comments_removed' | 'commenting_blocked' | 'commenting_unblocked';

/** May this account not post to the feed? A database without the table yet blocks nobody. */
export async function feedBlocked(env: Pick<Env, 'DB'>, userId: string): Promise<boolean> {
  try {
    return !!(await env.DB.prepare('SELECT 1 AS x FROM feed_blocks WHERE user_id = ?1').bind(userId).first());
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

const notice = (env: Env, userId: string, kind: NoticeKind, postText: string, reason: string) =>
  env.DB
    .prepare('INSERT INTO moderation_notices (id, user_id, kind, post_text, reason) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), userId, kind, postText.slice(0, 140), reason);

// ───────────────────────── reporting ─────────────────────────

export type ReportResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/** Stores one report. A second one by the same person for the same post answers "ok" and stores nothing. The caller has checked the post is public. */
export async function reportPost(env: Env, reporterId: string, postId: string, reason: string, details: string): Promise<ReportResult> {
  const post = await env.DB.prepare('SELECT user_id, content, media_keys FROM posts WHERE id = ?1').bind(postId).first<{ user_id: string; content: string; media_keys: string }>();
  if (!post) return { ok: false, status: 404, error: 'This post is not available.' };
  if (post.user_id === reporterId) return { ok: false, status: 400, error: 'This is your own post.' };
  await env.DB
    .prepare(
      `INSERT OR IGNORE INTO post_reports (id, post_id, author_id, reporter_id, reason, details, content, image)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(crypto.randomUUID(), postId, post.user_id, reporterId, reason, details, post.content, firstImage(post.media_keys))
    .run();
  return { ok: true };
}

function firstImage(mediaKeys: string): string | null {
  try {
    const first = (JSON.parse(mediaKeys) as unknown[])[0];
    return typeof first === 'string' ? first : null;
  } catch {
    return null;
  }
}

// ───────────────────────── the author's own posts ─────────────────────────

/** Which of these posts the viewer wrote (so the feed can offer "Delete" on them). */
export async function ownedByViewer(env: Pick<Env, 'DB'>, viewerId: string, postIds: string[]): Promise<Set<string>> {
  if (!postIds.length) return new Set();
  const { results } = await env.DB
    .prepare(`SELECT id FROM posts WHERE user_id = ?1 AND id IN (${postIds.map((_, i) => `?${i + 2}`).join(',')})`)
    .bind(viewerId, ...postIds)
    .all<{ id: string }>();
  return new Set(results.map((r) => r.id));
}

/**
 * The author removes their own post from their Vane page, with its likes, comments, reposts and hashtags. Copies of the text sent to other
 * networks stay. Reports are left as they are: they keep their own copy, so the admin still sees what was reported. False: not your post.
 */
export async function deleteOwnPost(env: Pick<Env, 'DB'>, userId: string, postId: string): Promise<boolean> {
  const r = await env.DB
    .prepare(
      `DELETE FROM posts WHERE user_id = ?1 AND group_id = (SELECT group_id FROM posts WHERE id = ?2 AND user_id = ?1)
          AND channel_id IN (SELECT id FROM channels WHERE user_id = ?1 AND type = 'vane') AND status = 'sent'`,
    )
    .bind(userId, postId)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

// ───────────────────────── the admin's decisions ─────────────────────────

export async function dismissReports(env: Env, postId: string): Promise<boolean> {
  const r = await env.DB.prepare(`UPDATE post_reports SET status = 'dismissed', handled_at = unixepoch() WHERE post_id = ?1 AND status = 'open'`).bind(postId).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Removes a post from the author's page and tells them, in one batch. Returns the author, or null when there is no such profile post. */
export async function removePost(env: Env, postId: string, reason: string): Promise<{ authorId: string } | null> {
  const post = await env.DB
    .prepare(`SELECT po.user_id, po.group_id, po.content FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' WHERE po.id = ?1`)
    .bind(postId)
    .first<{ user_id: string; group_id: string; content: string }>();
  if (!post) return null;
  const OWN_PAGE = `user_id = ?1 AND group_id = ?2 AND channel_id IN (SELECT id FROM channels WHERE user_id = ?1 AND type = 'vane')`;
  await env.DB.batch([
    // first the reports (they are found through the rows that are about to go)
    env.DB.prepare(`UPDATE post_reports SET status = 'removed', handled_at = unixepoch() WHERE post_id IN (SELECT id FROM posts WHERE ${OWN_PAGE}) AND status != 'removed'`).bind(post.user_id, post.group_id),
    env.DB.prepare(`DELETE FROM posts WHERE ${OWN_PAGE}`).bind(post.user_id, post.group_id),
    notice(env, post.user_id, 'post_removed', post.content.replace(/\s+/g, ' ').trim(), reason),
  ]);
  return { authorId: post.user_id };
}

/** Switches posting to the feed off or back on. The author is told only when something changed. Returns false when there is no such account. */
export async function setFeedBlock(env: Env, userId: string, blocked: boolean, reason: string): Promise<boolean> {
  if (!(await env.DB.prepare('SELECT 1 AS x FROM users WHERE id = ?1').bind(userId).first())) return false;
  const r = blocked
    ? await env.DB.prepare('INSERT OR IGNORE INTO feed_blocks (user_id, reason) VALUES (?1, ?2)').bind(userId, reason).run()
    : await env.DB.prepare('DELETE FROM feed_blocks WHERE user_id = ?1').bind(userId).run();
  if ((r.meta?.changes ?? 0) > 0) await notice(env, userId, blocked ? 'posting_blocked' : 'posting_unblocked', '', blocked ? reason : '').run();
  return true;
}

// ───────────────────────── the admin's list ─────────────────────────

interface ReportRow {
  post_id: string; author_id: string; reason: string; details: string; content: string; image: string | null; status: string; created_at: number;
  handle: string | null; name: string | null; email: string; reporter: string; present: number; blocked: number;
}

export interface ReportedPost {
  postId: string;
  authorId: string;
  handle: string | null;
  name: string;
  email: string;
  content: string;
  image: string | null;
  /** 'open' while at least one report waits for a decision */
  status: 'open' | 'dismissed' | 'removed';
  /** is the post still there */
  exists: boolean;
  authorBlocked: boolean;
  lastAt: number;
  reports: { reason: string; details: string; reporter: string; createdAt: number }[];
}

/** Reported posts, one entry per post, the ones that wait for a decision first. */
export async function listPostReports(env: Env): Promise<ReportedPost[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT r.post_id, r.author_id, r.reason, r.details, r.content, r.image, r.status, r.created_at, p.handle, p.name, u.email,
              COALESCE('@' || rp.handle, ru.email) AS reporter,
              EXISTS (SELECT 1 FROM posts po WHERE po.id = r.post_id) AS present,
              EXISTS (SELECT 1 FROM feed_blocks b WHERE b.user_id = r.author_id) AS blocked
         FROM post_reports r
         JOIN users u ON u.id = r.author_id
         JOIN users ru ON ru.id = r.reporter_id
         LEFT JOIN profiles p ON p.user_id = r.author_id
         LEFT JOIN profiles rp ON rp.user_id = r.reporter_id
        ORDER BY (r.status = 'open') DESC, r.created_at DESC
        LIMIT 300`,
    )
    .all<ReportRow>();
  const byPost = new Map<string, ReportedPost>();
  for (const r of results) {
    let e = byPost.get(r.post_id);
    if (!e) {
      e = {
        postId: r.post_id, authorId: r.author_id, handle: r.handle, name: r.name || r.handle || r.email, email: r.email, content: r.content, image: r.image,
        status: r.status as ReportedPost['status'], exists: r.present === 1, authorBlocked: r.blocked === 1, lastAt: r.created_at, reports: [],
      };
      byPost.set(r.post_id, e);
    }
    e.reports.push({ reason: r.reason, details: r.details, reporter: r.reporter, createdAt: r.created_at });
  }
  return [...byPost.values()];
}

export async function listFeedBlocks(env: Env): Promise<{ userId: string; handle: string | null; email: string; reason: string; createdAt: number }[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT b.user_id, b.reason, b.created_at, p.handle, u.email FROM feed_blocks b JOIN users u ON u.id = b.user_id
         LEFT JOIN profiles p ON p.user_id = b.user_id ORDER BY b.created_at DESC LIMIT 200`,
    )
    .all<{ user_id: string; reason: string; created_at: number; handle: string | null; email: string }>();
  return results.map((r) => ({ userId: r.user_id, handle: r.handle, email: r.email, reason: r.reason, createdAt: r.created_at }));
}
