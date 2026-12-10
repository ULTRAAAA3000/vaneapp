/**
 * Profile posts: a post published to the author's own public profile (vaneapp.dev/@handle), and likes on such posts.
 *
 * How it fits together (documentation/PROFILE_POSTS.md):
 *  - When a profile is switched on, the account gets a channel of type 'vane' (named @handle). It shows in the composer like any other channel,
 *    so scheduling, the queue, "post now", media, limits and analytics all work unchanged.
 *  - The cron worker "delivers" such a post by marking it sent: nothing leaves Vane. The post row IS the profile post.
 *  - A profile post is public when its row is sent, its channel is type 'vane' and its author's profile is live (switched on, has a real
 *    channel, not hidden by the admin). The same rule serves the profile page, the JSON feed and the Liked tab.
 *  - The feed queries are shaped so a mini-feed on the landing page is one call: latestPosts(env, { limit }).
 */
import type { Env } from '../../../types';
import { blockedFromPost } from './feedaccess';
import { siteOf } from './hosts';
import { FEED_ONLY } from './feedonly';
import { NOT_HIDDEN, withHiddenFilter } from './profilepromo';
import { isMissingTable } from './socials';

export const VANE_TYPE = 'vane';
/** Characters of one profile post. */
export const POST_LIMIT = 1000;
export const PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 30;

/** A profile is live when switched on and the author has a real channel (the 'vane' channel itself does not count). `p` = profiles. */
export const LIVE = `p.enabled = 1 AND (EXISTS (SELECT 1 FROM channels rc WHERE rc.user_id = p.user_id AND rc.is_active = 1 AND rc.type != 'vane') OR ${FEED_ONLY})`;

const isMissing = (err: unknown): boolean => /no such table|no such column/i.test(err instanceof Error ? err.message : '');

/** True when the database has not had migrations/0013-profile-posts.sql applied yet (no likes table). */
export const featureMissing = isMissing;

// ───────────────────────── the channel ─────────────────────────

/**
 * Keeps the 'vane' channel in step with the profile: on while the profile is live, off otherwise (the row stays, so old posts come back
 * when the profile is switched on again). Returns the channel id, or null when there is none (a database without the migration refuses the type:
 * the profile itself keeps working, only profile posts are unavailable).
 */
export async function syncProfileChannel(env: Env, userId: string, handle: string, live: boolean): Promise<string | null> {
  try {
    const name = `@${handle}`;
    // One statement, so two requests that arrive together (the dashboard lists channels several times while it loads) cannot both create it.
    if (live) {
      await env.DB
        .prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active)
                  SELECT ?1, ?2, 'vane', ?3, '{}', 1 WHERE NOT EXISTS (SELECT 1 FROM channels WHERE user_id = ?2 AND type = 'vane')`)
        .bind(crypto.randomUUID(), userId, name)
        .run();
    }
    const id = await mergeProfileChannels(env, userId);
    if (!id) return null;
    await env.DB.prepare(`UPDATE channels SET name = ?2, is_active = ?3, updated_at = unixepoch() WHERE id = ?1`).bind(id, name, live ? 1 : 0).run();
    return id;
  } catch (err) {
    console.error('profile channel not synced', err instanceof Error ? err.message : 'unknown');
    return null;
  }
}

/**
 * A person has exactly one 'vane' channel. If an earlier race left several, the lowest id is kept, the posts of the others are moved onto it and
 * the others are removed, so nothing is lost and the composer shows one option. Returns the channel id, or null when there is none.
 */
async function mergeProfileChannels(env: Env, userId: string): Promise<string | null> {
  const { results } = await env.DB.prepare(`SELECT id FROM channels WHERE user_id = ?1 AND type = 'vane' ORDER BY id`).bind(userId).all<{ id: string }>();
  if (!results.length) return null;
  const keep = results[0].id;
  for (const extra of results.slice(1)) {
    await env.DB.batch([
      env.DB.prepare('UPDATE posts SET channel_id = ?1 WHERE channel_id = ?2').bind(keep, extra.id),
      env.DB.prepare('DELETE FROM channels WHERE id = ?1').bind(extra.id),
    ]);
  }
  return keep;
}

export type ProfileChannelState = 'ready' | 'off' | 'none' | 'needs_migration';

/**
 * Makes sure a person whose profile is switched on has the channel for posting to it, whenever their channels are listed. The channel used to be
 * made only at the moment the profile was saved, so a profile switched on before profile posts existed (or saved before the migration was run)
 * had no option in the composer until it was saved again. 'off' = a profile that is switched off, 'none' = no profile yet,
 * 'needs_migration' = the database still refuses the channel type (migrations/0013-profile-posts.sql).
 */
export async function ensureProfileChannel(env: Env, userId: string): Promise<ProfileChannelState> {
  try {
    const p = await env.DB.prepare('SELECT handle, enabled FROM profiles WHERE user_id = ?1').bind(userId).first<{ handle: string; enabled: number }>();
    if (!p) return 'none';
    if (p.enabled !== 1) return 'off';
    const { results: chs } = await env.DB.prepare(`SELECT id, name, is_active FROM channels WHERE user_id = ?1 AND type = 'vane'`).bind(userId).all<{ id: string; name: string; is_active: number }>();
    if (chs.length === 1 && chs[0].is_active === 1 && chs[0].name === `@${p.handle}`) return 'ready';
    return (await syncProfileChannel(env, userId, p.handle, true)) ? 'ready' : 'needs_migration';
  } catch (err) {
    console.error('profile channel not ensured', err instanceof Error ? err.message : 'unknown');
    return 'none';
  }
}

// ───────────────────────── media ─────────────────────────

const OWN_IMAGE = /^\/api\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp)$/;
const OWN_VIDEO = /^\/api\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:mp4|mov)$/;

/** A picture a profile post may carry: an image from Vane's own library. Anything else would let a post load a visitor's browser from a third-party address. */
export function isOwnImageUrl(url: unknown): url is string {
  return isOwnMedia(url, OWN_IMAGE);
}

/** A video a profile post may carry: an MP4 or MOV from Vane's own library, for the same reason. */
export function isOwnVideoUrl(url: unknown): url is string {
  return isOwnMedia(url, OWN_VIDEO);
}

function isOwnMedia(url: unknown, pathRe: RegExp): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && siteOf(u.hostname) !== 'other' && pathRe.test(u.pathname);
  } catch {
    return false;
  }
}

// ───────────────────────── reading the feed ─────────────────────────

export interface FeedPost {
  id: string;
  handle: string;
  name: string;
  avatarKey: string | null;
  content: string;
  image: string | null;
  /** The post's first media item when it is a video (then `image` is null). Optional: older callers know only pictures. */
  video?: string | null;
  sentAt: number;
  likes: number;
}

interface Row { id: string; content: string; media_keys: string; sent_at: number; handle: string; name: string; avatar_key: string | null; likes: number; cur: number }

/** A post sent to several channels is one post: when the same group has more than one row on this person's page channel(s), only the first shows. */
const ONE_PER_GROUP = `AND po.id = (SELECT MIN(x.id) FROM posts x JOIN channels xc ON xc.id = x.channel_id AND xc.type = 'vane' WHERE x.group_id = po.group_id AND x.user_id = po.user_id AND x.status = 'sent')`;

const SELECT = `SELECT po.id, po.content, po.media_keys, po.sent_at, p.handle, p.name, p.avatar_key,
       (SELECT COUNT(*) FROM profile_post_likes lk WHERE lk.post_id = po.id) AS likes`;

export function imageOf(mediaKeys: string): string | null {
  try {
    const first = (JSON.parse(mediaKeys) as unknown[])[0];
    return isOwnImageUrl(first) ? first : null;
  } catch {
    return null;
  }
}

export function videoOf(mediaKeys: string): string | null {
  try {
    const first = (JSON.parse(mediaKeys) as unknown[])[0];
    return isOwnVideoUrl(first) ? first : null;
  } catch {
    return null;
  }
}

const toPost = (r: Row): FeedPost => ({ id: r.id, handle: r.handle, name: r.name, avatarKey: r.avatar_key, content: r.content, image: imageOf(r.media_keys), video: videoOf(r.media_keys), sentAt: r.sent_at, likes: r.likes });

export interface Page { posts: FeedPost[]; next: string | null }

const CURSOR = /^(\d{1,12})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const clampLimit = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(n))) : PAGE_SIZE);

function paged(rows: Row[], limit: number): Page {
  const more = rows.length > limit;
  const shown = more ? rows.slice(0, limit) : rows;
  const last = shown[shown.length - 1];
  return { posts: shown.map(toPost), next: more && last ? `${last.cur}_${last.id}` : null };
}

/** The public posts of one profile, newest first. `before` is the `next` of the previous page. The caller has already checked the profile is live. */
export async function profilePosts(env: Env, userId: string, o: { limit?: number; before?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const args: unknown[] = [userId];
  let cursor = '';
  if (c) { args.push(Number(c[1]), c[2]); cursor = 'AND (po.sent_at < ?2 OR (po.sent_at = ?2 AND po.id < ?3))'; }
  const { results } = await env.DB
    .prepare(
      `${SELECT}, po.sent_at AS cur
         FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
        WHERE po.user_id = ?1 AND po.status = 'sent' ${ONE_PER_GROUP} ${cursor}
        ORDER BY po.sent_at DESC, po.id DESC LIMIT ${limit + 1}`,
    )
    .bind(...args)
    .all<Row>();
  return paged(results, limit);
}

/**
 * The newest public posts of the authors this person follows (the "Following" tab of the feed): plain recency, no boosts. People who are not live
 * any more are left out, the same as everywhere. A database without the follows table has nobody followed yet, so the answer is an empty page.
 */
export async function followingPosts(env: Env, userId: string, o: { limit?: number; before?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const args: unknown[] = [userId];
  let cursor = '';
  if (c) { args.push(Number(c[1]), c[2]); cursor = 'AND (po.sent_at < ?2 OR (po.sent_at = ?2 AND po.id < ?3))'; }
  try {
    const { results } = await withHiddenFilter((hidden) => env.DB
      .prepare(
        `${SELECT}, po.sent_at AS cur
           FROM profile_follows fo JOIN posts po ON po.user_id = fo.followee_id
                JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
          WHERE fo.follower_id = ?1 AND po.status = 'sent' AND ${LIVE} ${hidden} ${ONE_PER_GROUP} ${cursor}
          ORDER BY po.sent_at DESC, po.id DESC LIMIT ${limit + 1}`,
      )
      .bind(...args)
      .all<Row>());
    return paged(results, limit);
  } catch (err) {
    if (isMissingTable(err)) return { posts: [], next: null };
    throw err;
  }
}

/** What one person liked, newest like first. Posts whose author is no longer live are left out. */
export async function likedPosts(env: Env, userId: string, o: { limit?: number; before?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const args: unknown[] = [userId];
  let cursor = '';
  if (c) { args.push(Number(c[1]), c[2]); cursor = 'AND (l.created_at < ?2 OR (l.created_at = ?2 AND l.post_id < ?3))'; }
  const run = (hidden: string) => env.DB
    .prepare(
      `${SELECT}, l.created_at AS cur
         FROM profile_post_likes l JOIN posts po ON po.id = l.post_id AND po.status = 'sent'
         JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
        WHERE l.user_id = ?1 AND ${LIVE} ${hidden} ${ONE_PER_GROUP} ${cursor}
        ORDER BY l.created_at DESC, l.post_id DESC LIMIT ${limit + 1}`,
    )
    .bind(...args)
    .all<Row>();
  let results: Row[];
  try { results = (await run(`AND ${NOT_HIDDEN}`)).results; } catch (err) { if (!/profile_promos/.test(String(err))) throw err; results = (await run('')).results; }
  return paged(results, limit);
}

/**
 * What one person reposted, newest repost first. Posts whose author is no longer live are left out (a database without
 * migrations/0017-profile-post-reposts.sql simply has nothing to show).
 */
export async function repostedPosts(env: Env, userId: string, o: { limit?: number; before?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const args: unknown[] = [userId];
  let cursor = '';
  if (c) { args.push(Number(c[1]), c[2]); cursor = 'AND (r.created_at < ?2 OR (r.created_at = ?2 AND r.post_id < ?3))'; }
  const run = (hidden: string) => env.DB
    .prepare(
      `${SELECT}, r.created_at AS cur
         FROM profile_post_reposts r JOIN posts po ON po.id = r.post_id AND po.status = 'sent'
         JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
        WHERE r.user_id = ?1 AND ${LIVE} ${hidden} ${ONE_PER_GROUP} ${cursor}
        ORDER BY r.created_at DESC, r.post_id DESC LIMIT ${limit + 1}`,
    )
    .bind(...args)
    .all<Row>();
  let results: Row[] = [];
  try {
    try { results = (await run(`AND ${NOT_HIDDEN}`)).results; } catch (err) { if (!/profile_promos/.test(String(err))) throw err; results = (await run('')).results; }
  } catch (err) { if (!isMissing(err)) throw err; }
  return paged(results, limit);
}

/**
 * A post of a pinned author (Admin → Profiles), of an author in the promotion program, or (when the viewer picked topics)
 * of an author who shares one, counts as recommended: for ordering only, its clock runs RECOMMENDED_BOOST_SECONDS fast, so it
 * surfaces more often than a same-age post of anyone else without ever jumping ahead of something genuinely newer by more than that.
 * A pin or the program never resurrects a stale post; it only wins close calls.
 */
const RECOMMENDED_BOOST_SECONDS = 6 * 3600;

function recommendedCase(topics: string[]): string {
  const byTopic = topics.length
    ? ` OR EXISTS (SELECT 1 FROM user_interests ri, json_each(COALESCE(ri.topics, '[]')) rj WHERE ri.user_id = p.user_id AND ri.skipped = 0 AND rj.value IN (${topics.map(() => '?').join(',')}))`
    : '';
  return `CASE WHEN (
      EXISTS (SELECT 1 FROM profile_promos rm WHERE rm.user_id = p.user_id AND rm.pinned = 1 AND (rm.pin_until IS NULL OR rm.pin_until > unixepoch()))
      OR EXISTS (SELECT 1 FROM program_members rg WHERE rg.user_id = p.user_id)
      ${byTopic}
    ) THEN ${RECOMMENDED_BOOST_SECONDS} ELSE 0 END`;
}

/**
 * The newest public posts of every live profile (hidden ones left out), with recommended authors' posts boosted a few hours ahead
 * of their actual time (see recommendedCase above). This is the call the public feed (feed.vaneapp.dev) and the landing mini-feed make.
 * Posts with no text and no picture never reach it. `viewerTopics` (at most 3, same as the Authors page) is the signed-in viewer's own
 * topics, or omitted for a visitor or someone who skipped that question — they simply get the pinned/program boost, any topic.
 */
export async function latestPosts(env: Env, o: { limit?: number; before?: string | null; viewerTopics?: string[] } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const topics = (o.viewerTopics ?? []).slice(0, 3);
  const score = `po.sent_at + ${recommendedCase(topics)}`;

  const run = (hidden: string) => {
    const args: unknown[] = [...topics];
    let cursor = '';
    if (c) { args.push(Number(c[1]), Number(c[1]), c[2]); cursor = 'AND (f.cur < ? OR (f.cur = ? AND f.id < ?))'; }
    return env.DB
      .prepare(
        `SELECT * FROM (
           ${SELECT}, ${score} AS cur
             FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
            WHERE po.status = 'sent' AND ${LIVE} ${hidden} ${ONE_PER_GROUP}
         ) f WHERE 1 = 1 ${cursor}
         ORDER BY f.cur DESC, f.id DESC LIMIT ${limit + 1}`,
      )
      .bind(...args)
      .all<Row>();
  };

  let results: Row[];
  try { results = (await run(`AND ${NOT_HIDDEN}`)).results; } catch (err) {
    if (!/profile_promos|program_members|user_interests/.test(String(err))) throw err;
    // one of the boost tables is missing (an older database): fall back to plain recency, nothing boosted.
    const c2 = o.before ? CURSOR.exec(o.before) : null;
    const args2: unknown[] = [];
    let cursor2 = '';
    if (c2) { args2.push(Number(c2[1]), c2[2]); cursor2 = 'AND (po.sent_at < ?1 OR (po.sent_at = ?1 AND po.id < ?2))'; }
    const plain = await env.DB
      .prepare(
        `${SELECT}, po.sent_at AS cur
           FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
          WHERE po.status = 'sent' AND ${LIVE} ${ONE_PER_GROUP} ${cursor2}
          ORDER BY po.sent_at DESC, po.id DESC LIMIT ${limit + 1}`,
      )
      .bind(...args2)
      .all<Row>();
    results = plain.results;
  }
  return paged(results, limit);
}

/** One public post by id: what the feed shows when a post is opened from a link. null when it is not public right now. */
export async function publicPostById(env: Env, postId: string): Promise<FeedPost | null> {
  const run = (hidden: string) => env.DB
    .prepare(
      `${SELECT}
         FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
        WHERE po.id = ?1 AND po.status = 'sent' AND ${LIVE} ${hidden}`,
    )
    .bind(postId)
    .first<Row>();
  let row: Row | null;
  try { row = await run(`AND ${NOT_HIDDEN}`); } catch (err) { if (!/profile_promos/.test(String(err))) throw err; row = await run(''); }
  return row ? toPost(row) : null;
}

export interface FeedCounts { today: number; month: number }

/** How many public profile posts went out in the last 24 hours and the last 30 days, across every live profile (for a dashboard stat). */
export async function feedCounts(env: Env): Promise<FeedCounts> {
  const now = Math.floor(Date.now() / 1000);
  const dayAgo = now - 86400;
  const monthAgo = now - 30 * 86400;
  const run = (hidden: string) => env.DB
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN po.sent_at >= ?1 THEN 1 ELSE 0 END), 0) AS today,
         COUNT(*) AS month
         FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
        WHERE po.status = 'sent' AND po.sent_at >= ?2 AND ${LIVE} ${ONE_PER_GROUP} ${hidden}`,
    )
    .bind(dayAgo, monthAgo)
    .first<{ today: number; month: number }>();
  let row: { today: number; month: number } | null;
  try { row = await run(`AND ${NOT_HIDDEN}`); } catch (err) { if (!/profile_promos/.test(String(err))) throw err; row = await run(''); }
  return { today: row?.today ?? 0, month: row?.month ?? 0 };
}

// ───────────────────────── likes ─────────────────────────

export async function likedByViewer(env: Env, viewerId: string, postIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(postIds)].slice(0, 60);
  if (!ids.length) return new Set();
  const { results } = await env.DB
    .prepare(`SELECT post_id FROM profile_post_likes WHERE user_id = ?1 AND post_id IN (${ids.map((_, i) => `?${i + 2}`).join(',')})`)
    .bind(viewerId, ...ids)
    .all<{ post_id: string }>();
  return new Set(results.map((r) => r.post_id));
}

export async function likeCounts(env: Env, postIds: string[]): Promise<Record<string, number>> {
  const ids = [...new Set(postIds)].slice(0, 60);
  const out: Record<string, number> = Object.fromEntries(ids.map((i) => [i, 0]));
  if (!ids.length) return out;
  const { results } = await env.DB
    .prepare(`SELECT post_id, COUNT(*) AS n FROM profile_post_likes WHERE post_id IN (${ids.map((_, i) => `?${i + 1}`).join(',')}) GROUP BY post_id`)
    .bind(...ids)
    .all<{ post_id: string; n: number }>();
  for (const r of results) out[r.post_id] = r.n;
  return out;
}

export async function repostedByViewer(env: Env, viewerId: string, postIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(postIds)].slice(0, 60);
  if (!ids.length) return new Set();
  try {
    const { results } = await env.DB
      .prepare(`SELECT post_id FROM profile_post_reposts WHERE user_id = ?1 AND post_id IN (${ids.map((_, i) => `?${i + 2}`).join(',')})`)
      .bind(viewerId, ...ids)
      .all<{ post_id: string }>();
    return new Set(results.map((r) => r.post_id));
  } catch (err) { if (!isMissing(err)) throw err; return new Set(); }
}

/** How many times each post has been reposted. A database without migrations/0017-profile-post-reposts.sql simply shows zero everywhere. */
export async function repostCounts(env: Env, postIds: string[]): Promise<Record<string, number>> {
  const ids = [...new Set(postIds)].slice(0, 60);
  const out: Record<string, number> = Object.fromEntries(ids.map((i) => [i, 0]));
  if (!ids.length) return out;
  try {
    const { results } = await env.DB
      .prepare(`SELECT post_id, COUNT(*) AS n FROM profile_post_reposts WHERE post_id IN (${ids.map((_, i) => `?${i + 1}`).join(',')}) GROUP BY post_id`)
      .bind(...ids)
      .all<{ post_id: string; n: number }>();
    for (const r of results) out[r.post_id] = r.n;
  } catch (err) { if (!isMissing(err)) throw err; }
  return out;
}

/** How many comments each post has. A database without migrations/0016-profile-post-comments.sql simply shows zero everywhere. */
export async function commentCounts(env: Env, postIds: string[]): Promise<Record<string, number>> {
  const ids = [...new Set(postIds)].slice(0, 60);
  const out: Record<string, number> = Object.fromEntries(ids.map((i) => [i, 0]));
  if (!ids.length) return out;
  try {
    const { results } = await env.DB
      .prepare(`SELECT post_id, COUNT(*) AS n FROM profile_post_comments WHERE post_id IN (${ids.map((_, i) => `?${i + 1}`).join(',')}) GROUP BY post_id`)
      .bind(...ids)
      .all<{ post_id: string; n: number }>();
    for (const r of results) out[r.post_id] = r.n;
  } catch (err) { if (!isMissing(err)) throw err; }
  return out;
}

/** Whether a post is public right now: sent, its author's channel live, and not hidden by the admin. Used before liking or commenting on it. */
export async function postIsPublic(env: Env, postId: string): Promise<boolean> {
  const run = (hidden: string) => env.DB
    .prepare(
      `SELECT po.id FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
        WHERE po.id = ?1 AND po.status = 'sent' AND ${LIVE} ${hidden}`,
    )
    .bind(postId)
    .first<{ id: string }>();
  let post: { id: string } | null;
  try { post = await run(`AND ${NOT_HIDDEN}`); } catch (err) { if (!/profile_promos/.test(String(err))) throw err; post = await run(''); }
  return !!post;
}

/** Of these post ids, the ones that are public right now (the numbers of any other post are nobody's business). */
export async function publicPostIds(env: Env, ids: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of [...new Set(ids)].slice(0, 30)) if (await postIsPublic(env, id)) out.push(id);
  return out;
}

export type LikeResult = { ok: true; liked: boolean; count: number } | { ok: false; status: 404; error: string };

/** Only a post that is public right now can be liked; taking a like back always works (so nothing stays stuck on a post that went private). */
export async function setLike(env: Env, userId: string, postId: string, liked: boolean): Promise<LikeResult> {
  if (liked) {
    if (!(await postIsPublic(env, postId)) || (await blockedFromPost(env, userId, postId))) return { ok: false, status: 404, error: 'This post is not available.' };
    await env.DB.prepare('INSERT OR IGNORE INTO profile_post_likes (post_id, user_id) VALUES (?1, ?2)').bind(postId, userId).run();
  } else {
    await env.DB.prepare('DELETE FROM profile_post_likes WHERE post_id = ?1 AND user_id = ?2').bind(postId, userId).run();
  }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_post_likes WHERE post_id = ?1').bind(postId).first<{ n: number }>();
  return { ok: true, liked, count: n?.n ?? 0 };
}

export type RepostResult = { ok: true; reposted: boolean; count: number } | { ok: false; status: 404 | 503; error: string };

/** Only a post that is public right now can be reposted; taking a repost back always works. */
export async function setRepost(env: Env, userId: string, postId: string, reposted: boolean): Promise<RepostResult> {
  try {
    if (reposted) {
      if (!(await postIsPublic(env, postId)) || (await blockedFromPost(env, userId, postId))) return { ok: false, status: 404, error: 'This post is not available.' };
      await env.DB.prepare('INSERT OR IGNORE INTO profile_post_reposts (post_id, user_id) VALUES (?1, ?2)').bind(postId, userId).run();
    } else {
      await env.DB.prepare('DELETE FROM profile_post_reposts WHERE post_id = ?1 AND user_id = ?2').bind(postId, userId).run();
    }
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_post_reposts WHERE post_id = ?1').bind(postId).first<{ n: number }>();
    return { ok: true, reposted, count: n?.n ?? 0 };
  } catch (err) {
    if (isMissing(err)) return { ok: false, status: 503, error: 'Reposts are not switched on yet.' };
    throw err;
  }
}

// ───────────────────────── "Liked" tab privacy ─────────────────────────

/** No row (or no table yet) = the Liked tab is public. */
export async function showLiked(env: Env, userId: string): Promise<boolean> {
  try {
    const r = await env.DB.prepare('SELECT show_liked FROM profile_feed_prefs WHERE user_id = ?1').bind(userId).first<{ show_liked: number }>();
    return r ? r.show_liked === 1 : true;
  } catch (err) {
    if (isMissing(err)) return true;
    throw err;
  }
}

export async function setShowLiked(env: Env, userId: string, value: boolean): Promise<void> {
  try {
    await env.DB
      .prepare(`INSERT INTO profile_feed_prefs (user_id, show_liked, updated_at) VALUES (?1, ?2, unixepoch()) ON CONFLICT(user_id) DO UPDATE SET show_liked = ?2, updated_at = unixepoch()`)
      .bind(userId, value ? 1 : 0)
      .run();
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
}

// ───────────────────────── "Reposted" tab privacy ─────────────────────────

/** No row (or no table/column yet) = the Reposted tab is public. */
export async function showReposted(env: Env, userId: string): Promise<boolean> {
  try {
    const r = await env.DB.prepare('SELECT show_reposted FROM profile_feed_prefs WHERE user_id = ?1').bind(userId).first<{ show_reposted: number }>();
    return r ? r.show_reposted === 1 : true;
  } catch (err) {
    if (isMissing(err)) return true;
    throw err;
  }
}

export async function setShowReposted(env: Env, userId: string, value: boolean): Promise<void> {
  try {
    await env.DB
      .prepare(`INSERT INTO profile_feed_prefs (user_id, show_reposted, updated_at) VALUES (?1, ?2, unixepoch()) ON CONFLICT(user_id) DO UPDATE SET show_reposted = ?2, updated_at = unixepoch()`)
      .bind(userId, value ? 1 : 0)
      .run();
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
}

// The pieces a second reader of the same posts (hashtags.ts: the page of one tag) builds its own query from.
export { SELECT as POST_SELECT, ONE_PER_GROUP, paged, CURSOR, clampLimit };
export type { Row as PostRow };
