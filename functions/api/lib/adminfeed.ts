/**
 * The admin's view of the feed (/admin → Feed, documentation/ADMIN_FEED.md): every post that people can see in the feed right now, searchable,
 * with the numbers that are really there (likes, comments, reposts, open reports).
 *
 *  - "In the feed" is exactly the public rule (profileposts.ts): the post is sent, its channel is the author's 'vane' channel, the author's
 *    profile is live and not hidden by the admin, and a post sent to several channels counts once. What the admin lists is what people see.
 *  - The numbers are counted from the tables, never stored or adjusted anywhere: this view only reads. Taking a post down goes through the
 *    existing moderation (PUT /api/admin/post-reports, lib/postmoderation.ts), which also tells the author why.
 *  - Search: plain text matches the post, the author's @handle or name; `#tag` is that exact tag (the same spelling rules as the feed's tag page).
 *  - Older databases: the tables of comments, reposts, check marks, reports and hashtags may not exist yet. The view then counts those as
 *    zero / absent instead of failing, like the public feed does. Only the likes table (migrations/0013-profile-posts.sql) is required.
 */
import type { Env } from '../../../types';
import { normalizeTag } from './hashtags';
import { imageOf, LIVE, ONE_PER_GROUP, videoOf } from './profileposts';
import { NOT_HIDDEN } from './profilepromo';
import { likeEscape } from './range';

export const ADMIN_FEED_PAGE = 25;
export const MAX_FEED_QUERY = 100;

/** all · reported: has an open report · quiet: nobody has liked, commented or reposted it yet. */
export const FEED_FILTERS = ['all', 'reported', 'quiet'] as const;
export type FeedFilter = (typeof FEED_FILTERS)[number];

export const NEEDS_MIGRATION = 'Profile posts are not set up yet. Run: npm run db:migrate:profile-posts';

export interface AdminFeedPost {
  id: string;
  authorId: string;
  handle: string;
  name: string;
  verified: boolean;
  content: string;
  image: string | null;
  video: string | null;
  sentAt: number;
  likes: number;
  comments: number;
  reposts: number;
  /** reports waiting for a decision */
  openReports: number;
  tags: string[];
}

export interface AdminFeedTotals {
  /** posts in the feed right now */
  posts: number;
  authors: number;
  /** posts nobody has reacted to yet */
  quiet: number;
  reported: number;
  likes: number;
  comments: number;
  reposts: number;
}

export interface AdminFeedPage { posts: AdminFeedPost[]; total: number; page: number; pageSize: number; totals: AdminFeedTotals }

interface Row {
  id: string; user_id: string; content: string; media_keys: string; sent_at: number; handle: string; name: string;
  likes: number; comments: number; reposts: number; reports: number; verified: number;
}

const TABLES = ['profile_post_likes', 'profile_post_comments', 'profile_post_reposts', 'profile_promos', 'post_reports', 'post_hashtags'];

async function existingTables(env: Env): Promise<Set<string>> {
  const { results } = await env.DB
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${TABLES.map((_, i) => `?${i + 1}`).join(',')})`)
    .bind(...TABLES)
    .all<{ name: string }>();
  return new Set(results.map((r) => r.name));
}

/** The WHERE part for the search box and its values. A tag search on a database without hashtags finds nothing. */
function searchOf(q: string, has: Set<string>): { sql: string; args: string[] } {
  if (!q) return { sql: '', args: [] };
  if (q.startsWith('#')) {
    const tag = normalizeTag(q);
    if (!tag || !has.has('post_hashtags')) return { sql: 'AND 0', args: [] };
    return { sql: 'AND EXISTS (SELECT 1 FROM post_hashtags h WHERE h.post_id = po.id AND h.tag = ?)', args: [tag] };
  }
  const like = `%${likeEscape(q.replace(/^@/, ''))}%`;
  return { sql: `AND (po.content LIKE ? ESCAPE '\\' OR p.handle LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')`, args: [like, like, like] };
}

const AFTER: Record<FeedFilter, string> = {
  all: '1 = 1',
  reported: 'f.reports > 0',
  quiet: 'f.likes + f.comments + f.reposts = 0',
};

/** One page of the feed for the admin. null when the database has no profile posts at all (the likes table is missing). */
export async function adminFeed(env: Env, o: { q?: string; filter?: FeedFilter; page?: number }): Promise<AdminFeedPage | null> {
  const has = await existingTables(env);
  if (!has.has('profile_post_likes')) return null;
  const q = (o.q ?? '').trim().slice(0, MAX_FEED_QUERY);
  const filter: FeedFilter = FEED_FILTERS.includes(o.filter as FeedFilter) ? (o.filter as FeedFilter) : 'all';
  const page = Math.max(1, Math.min(10_000, Math.floor(o.page ?? 1) || 1));
  const search = searchOf(q, has);
  const count = (table: string, alias: string, extra = ''): string => (has.has(table) ? `(SELECT COUNT(*) FROM ${table} ${alias} WHERE ${alias}.post_id = po.id${extra})` : '0');

  const inner = (searchSql: string): string =>
    `SELECT po.id, po.user_id, po.content, po.media_keys, po.sent_at, p.handle, p.name,
            ${count('profile_post_likes', 'lk')} AS likes,
            ${count('profile_post_comments', 'cm')} AS comments,
            ${count('profile_post_reposts', 'rp')} AS reposts,
            ${count('post_reports', 'rr', " AND rr.status = 'open'")} AS reports,
            ${has.has('profile_promos') ? 'COALESCE((SELECT m.verified FROM profile_promos m WHERE m.user_id = p.user_id), 0)' : '0'} AS verified
       FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane' JOIN profiles p ON p.user_id = po.user_id
      WHERE po.status = 'sent' AND ${LIVE} ${has.has('profile_promos') ? `AND ${NOT_HIDDEN}` : ''} ${ONE_PER_GROUP} ${searchSql}`;

  const [list, counted, totals] = await Promise.all([
    env.DB.prepare(`SELECT f.* FROM (${inner(search.sql)}) f WHERE ${AFTER[filter]} ORDER BY f.sent_at DESC, f.id DESC LIMIT ? OFFSET ?`)
      .bind(...search.args, ADMIN_FEED_PAGE, (page - 1) * ADMIN_FEED_PAGE).all<Row>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM (${inner(search.sql)}) f WHERE ${AFTER[filter]}`).bind(...search.args).first<{ n: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS posts, COUNT(DISTINCT f.handle) AS authors,
              COALESCE(SUM(CASE WHEN f.likes + f.comments + f.reposts = 0 THEN 1 ELSE 0 END), 0) AS quiet,
              COALESCE(SUM(CASE WHEN f.reports > 0 THEN 1 ELSE 0 END), 0) AS reported,
              COALESCE(SUM(f.likes), 0) AS likes, COALESCE(SUM(f.comments), 0) AS comments, COALESCE(SUM(f.reposts), 0) AS reposts
         FROM (${inner('')}) f`,
    ).first<AdminFeedTotals>(),
  ]);

  const ids = list.results.map((r) => r.id);
  const tags = new Map<string, string[]>();
  if (ids.length && has.has('post_hashtags')) {
    const { results } = await env.DB
      .prepare(`SELECT post_id, tag FROM post_hashtags WHERE post_id IN (${ids.map((_, i) => `?${i + 1}`).join(',')}) ORDER BY tag`)
      .bind(...ids)
      .all<{ post_id: string; tag: string }>();
    for (const r of results) tags.set(r.post_id, [...(tags.get(r.post_id) ?? []), r.tag]);
  }

  return {
    posts: list.results.map((r) => ({
      id: r.id, authorId: r.user_id, handle: r.handle, name: r.name, verified: r.verified === 1, content: r.content,
      image: imageOf(r.media_keys), video: videoOf(r.media_keys), sentAt: r.sent_at,
      likes: r.likes, comments: r.comments, reposts: r.reposts, openReports: r.reports, tags: tags.get(r.id) ?? [],
    })),
    total: counted?.n ?? 0,
    page,
    pageSize: ADMIN_FEED_PAGE,
    totals: totals ?? { posts: 0, authors: 0, quiet: 0, reported: 0, likes: 0, comments: 0, reposts: 0 },
  };
}
