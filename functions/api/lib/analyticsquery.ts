import type { Env } from '../../../types';
import { UUID_RE } from './http';
import { FOLLOWER_PLATFORMS, METRIC_PLATFORMS } from './metrics';
import { COMPARE_STAGE } from './perfcore';
import { likeEscape } from './range';

// One list for both: the networks the cron reads (lib/metrics.ts) are the ones the dashboard offers.
export const SUPPORTED_RESULTS = METRIC_PLATFORMS;
export const SUPPORTED_FOLLOWERS = FOLLOWER_PLATFORMS;
/** The channel type of a person's own Vane profile (their public page). */
export const VANE = 'vane';
export const SORTS = ['new', 'old', 'reactions', 'likes', 'replies', 'reposts', 'views'] as const;
export type Sort = (typeof SORTS)[number];

export const FREE_PAGE = 10;
export const PRO_PAGE = 20;

// A post on the Vane profile has no network to ask: its likes, comments and reposts are counted from the profile tables, live (the author's own
// reactions are left out). Every other channel keeps the numbers the cron took from its network (post_metrics, `m`). Needs `p`, `c` and `m` from FROM.
export const own = (table: string): string => `(SELECT COUNT(*) FROM ${table} x WHERE x.post_id = p.id AND x.user_id <> p.user_id)`;
export const LIKES = `(CASE WHEN c.type = '${VANE}' THEN ${own('profile_post_likes')} ELSE COALESCE(m.likes, p.o_likes) END)`;
export const REPLIES = `(CASE WHEN c.type = '${VANE}' THEN ${own('profile_post_comments')} ELSE COALESCE(m.replies, p.o_replies) END)`;
export const REPOSTS = `(CASE WHEN c.type = '${VANE}' THEN ${own('profile_post_reposts')} ELSE COALESCE(m.reposts, p.o_reposts) END)`;
export const STAGE = `(CASE WHEN c.type = '${VANE}' THEN 0 ELSE COALESCE(m.stage, p.o_stage) END)`;   // 0 = live count: there are no hour/day snapshots to wait for
export const SCORE = `(COALESCE(${LIKES}, 0) + COALESCE(${REPLIES}, 0) + COALESCE(${REPOSTS}, 0))`;
const ORDER: Record<Sort, string> = {
  new: 'p.sent_at DESC',
  old: 'p.sent_at ASC',
  reactions: `${SCORE} DESC, p.sent_at DESC`,
  likes: `COALESCE(${LIKES}, 0) DESC, p.sent_at DESC`,
  replies: `COALESCE(${REPLIES}, 0) DESC, p.sent_at DESC`,
  reposts: `COALESCE(${REPOSTS}, 0) DESC, p.sent_at DESC`,
  views: 'COALESCE(m.views, 0) DESC, p.sent_at DESC',
};

// The followers of a Vane profile are the people who follow it, counted from the follows themselves (they are dated, so the history can be rebuilt day by day);
// the other networks are asked once a day and keep a snapshot. `now` / `first` are the number today and at the start of the period (?2 = its first day).
export const FOLLOWERS_NOW = `(CASE WHEN c.type = '${VANE}' THEN (SELECT COUNT(*) FROM profile_follows WHERE followee_id = c.user_id)
              ELSE (SELECT followers FROM channel_followers WHERE channel_id = c.id ORDER BY day DESC LIMIT 1) END)`;
export const FOLLOWERS_FIRST = `(CASE WHEN c.type = '${VANE}' THEN (SELECT COUNT(*) FROM profile_follows WHERE followee_id = c.user_id AND created_at < COALESCE(CAST(strftime('%s', ?2) AS INTEGER), 0))
              ELSE (SELECT followers FROM channel_followers WHERE channel_id = c.id AND day >= ?2 ORDER BY day ASC LIMIT 1) END)`;
/** A post counts for Best times and Formats once it has its numbers: a snapshot from the network, or (Vane profile) an hour of life, like the first snapshot. */
export const HAS_NUMBERS = `(m.stage IS NOT NULL OR p.o_stage IS NOT NULL OR (c.type = '${VANE}' AND p.sent_at <= unixepoch() - 3600))`;

export interface ChannelRow { id: string; type: string; name: string; now: number | null; first: number | null }

export async function listChannels(env: Env, userId: string, sinceDay: string): Promise<(ChannelRow & { results: boolean; followers: boolean; posts: number })[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT c.id, c.type, c.name,
              ${FOLLOWERS_NOW} AS now,
              ${FOLLOWERS_FIRST} AS first,
              (SELECT COUNT(*) FROM posts p WHERE p.channel_id = c.id AND p.status = 'sent') AS posts
         FROM channels c WHERE c.user_id = ?1 ORDER BY posts DESC, c.created_at`,
    )
    .bind(userId, sinceDay)
    .all<ChannelRow & { posts: number }>();
  // The Vane profile joins the list by itself, as soon as it has a post (a profile with nothing on it is not a channel worth a chip), and gives numbers.
  return results
    .filter((r) => r.type !== VANE || r.posts > 0)
    .map((r) => ({ ...r, results: SUPPORTED_RESULTS.includes(r.type) || r.type === VANE, followers: SUPPORTED_FOLLOWERS.includes(r.type) || r.type === VANE }));
}

/** channels=all | id,id → the user's own channel ids; nothing valid → the busiest supported channel. */
export function pickChannels(param: string | null, owned: { id: string; results: boolean; followers: boolean }[]): string[] {
  const mine = new Set(owned.map((c) => c.id));
  if (param === 'all') return owned.filter((c) => c.results || c.followers).map((c) => c.id);
  const asked = (param ?? '').split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s) && mine.has(s));
  if (asked.length) return [...new Set(asked)].slice(0, 20);
  const first = owned.find((c) => c.results) ?? owned.find((c) => c.followers);
  return first ? [first.id] : [];
}

/** `until` (exclusive) is optional: set it to read an earlier window, e.g. the period just before the one on screen. */
export interface Filter { userId: string; since: number; until?: number; channels: string[]; q: string }

export function where(f: Filter): { sql: string; args: unknown[] } {
  const args: unknown[] = [f.userId, f.since];
  let sql = `p.user_id = ?1 AND p.status = 'sent' AND p.sent_at >= ?2`;
  if (f.until !== undefined) { sql += ` AND p.sent_at < ?${args.length + 1}`; args.push(f.until); }
  if (f.channels.length) { sql += ` AND p.channel_id IN (${f.channels.map((_, i) => `?${args.length + i + 1}`).join(',')})`; args.push(...f.channels); }
  else sql += ' AND 0';
  if (f.q) { sql += ` AND p.content LIKE ?${args.length + 1} ESCAPE '\\'`; args.push(`%${likeEscape(f.q)}%`); }
  return { sql, args };
}

// `p` is what Vane sent plus what the person published in the network's own app (outside_posts, lib/outside.ts). The numbers of an outside post travel
// in its own row (o_*), a Vane post has them in `m`. `outsideReady` keeps analytics working on a database without that table yet (migration 0055).
const COLS = 'id, group_id, user_id, channel_id, content, media_keys, status, sent_at';
const NO_OUTSIDE = 'NULL AS o_stage, NULL AS o_likes, NULL AS o_replies, NULL AS o_reposts, 0 AS outside';
const source = (ready: boolean, sameAge: boolean): string => {
  const ours = `SELECT ${COLS}, ${NO_OUTSIDE} FROM posts`;
  if (!ready) return `(${ours})`;
  const n = sameAge
    ? `(CASE WHEN COALESCE(day_likes, day_replies, day_reposts) IS NULL THEN NULL ELSE ${COMPARE_STAGE} END), day_likes, day_replies, day_reposts`
    : 'stage, likes, replies, reposts';
  return `(${ours} UNION ALL SELECT id, id, user_id, channel_id, content, CASE media WHEN '' THEN '[]' ELSE '["' || media || '"]' END, 'sent', sent_at, ${n}, 1 FROM outside_posts)`;
};
let ready = false;   // once the table is there it stays, so a yes is remembered
async function outsideReady(env: Env): Promise<boolean> {
  if (!ready) ready = Boolean(await env.DB.prepare(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'outside_posts'`).first());
  return ready;
}

/** The posts with their latest numbers. */
export const fromLatest = async (env: Env): Promise<string> => `FROM ${source(await outsideReady(env), false)} p JOIN channels c ON c.id = p.channel_id
  LEFT JOIN post_metrics m ON m.post_id = p.id AND m.stage = (SELECT MAX(stage) FROM post_metrics WHERE post_id = p.id)`;
// For comparing posts with each other (Best times, Formats) every post is read at the same age, the snapshot a day after publishing,
// otherwise a post that has had a month would beat one that has had an hour just for the time.
export const fromSameAge = async (env: Env): Promise<string> => `FROM ${source(await outsideReady(env), true)} p JOIN channels c ON c.id = p.channel_id
  LEFT JOIN post_metrics m ON m.post_id = p.id AND m.stage = ${COMPARE_STAGE}`;

export interface PostItem { id: string; channel_id: string; type: string; channel: string; content: string; sent_at: number; stage: number | null; views: number | null; likes: number | null; replies: number | null; reposts: number | null; /** 1 = published in the network's own app, not through Vane */ outside: number; media: 'image' | 'video' | null }

export async function queryPosts(env: Env, f: Filter, sort: Sort, limit: number, offset: number): Promise<{ total: number; items: PostItem[] }> {
  const w = where(f);
  const total = await env.DB.prepare(`SELECT COUNT(*) n ${await fromLatest(env)} WHERE ${w.sql}`).bind(...w.args).first<{ n: number }>();
  const { results } = await env.DB
    .prepare(
      `SELECT p.id, p.channel_id, c.type, c.name AS channel, substr(p.content, 1, 280) AS content, p.sent_at, ${STAGE} AS stage, m.views, ${LIKES} AS likes, ${REPLIES} AS replies, ${REPOSTS} AS reposts, p.outside,
              CASE WHEN p.media_keys = '[]' OR p.media_keys = '' THEN NULL WHEN p.media_keys LIKE '%.mp4%' OR p.media_keys LIKE '%.mov%' OR p.media_keys = '["video"]' THEN 'video' ELSE 'image' END AS media
         ${await fromLatest(env)} WHERE ${w.sql} ORDER BY ${ORDER[sort]} LIMIT ${limit} OFFSET ${offset}`,
    )
    .bind(...w.args)
    .all<PostItem>();
  return { total: total?.n ?? 0, items: results };
}

/** `vane_*`: the part of the figures that comes from the user's own Vane profile (it is included in the totals, not added to them). */
export interface VaneShare { vane_posts: number; vane_likes: number; vane_replies: number; vane_reposts: number }
export interface Totals extends VaneShare { posts: number; views: number; likes: number; replies: number; reposts: number }

const ON_VANE = (expr: string): string => `COALESCE(SUM(CASE WHEN c.type = '${VANE}' THEN ${expr} ELSE 0 END), 0)`;
const VANE_COLS = `${ON_VANE('1')} vane_posts, ${ON_VANE(LIKES)} vane_likes, ${ON_VANE(REPLIES)} vane_replies, ${ON_VANE(REPOSTS)} vane_reposts`;
export const NO_VANE: VaneShare = { vane_posts: 0, vane_likes: 0, vane_replies: 0, vane_reposts: 0 };

export async function queryTotals(env: Env, f: Filter): Promise<Totals> {
  const w = where(f);
  const r = await env.DB
    .prepare(`SELECT COUNT(*) posts, COALESCE(SUM(m.views),0) views, COALESCE(SUM(${LIKES}),0) likes, COALESCE(SUM(${REPLIES}),0) replies, COALESCE(SUM(${REPOSTS}),0) reposts, ${VANE_COLS} ${await fromLatest(env)} WHERE ${w.sql}`)
    .bind(...w.args)
    .first<Totals>();
  return r ?? { posts: 0, views: 0, likes: 0, replies: 0, reposts: 0, ...NO_VANE };
}

export async function queryDaily(env: Env, f: Filter): Promise<({ day: string; posts: number; likes: number; replies: number; reposts: number; views: number } & VaneShare)[]> {
  const w = where(f);
  const { results } = await env.DB
    .prepare(`SELECT date(p.sent_at, 'unixepoch') day, COUNT(*) posts, COALESCE(SUM(${LIKES}),0) likes, COALESCE(SUM(${REPLIES}),0) replies, COALESCE(SUM(${REPOSTS}),0) reposts, COALESCE(SUM(m.views),0) views, ${VANE_COLS} ${await fromLatest(env)} WHERE ${w.sql} GROUP BY day ORDER BY day`)
    .bind(...w.args)
    .all<{ day: string; posts: number; likes: number; replies: number; reposts: number; views: number } & VaneShare>();
  return results;
}

export async function queryCompare(env: Env, f: Filter): Promise<{ channel_id: string; type: string; name: string; posts: number; reactions: number; views: number }[]> {
  const w = where(f);
  const { results } = await env.DB
    .prepare(`SELECT p.channel_id, c.type, c.name, COUNT(*) posts, COALESCE(SUM(${SCORE}),0) reactions, COALESCE(SUM(m.views),0) views ${await fromLatest(env)} WHERE ${w.sql} GROUP BY p.channel_id ORDER BY reactions DESC`)
    .bind(...w.args)
    .all<{ channel_id: string; type: string; name: string; posts: number; reactions: number; views: number }>();
  return results;
}

/** Average reactions per post for each weekday × 3-hour slot, in the user's own time zone. */
export async function queryBestTimes(env: Env, f: Filter, timeZone: string): Promise<{ grid: { n: number; avg: number }[][]; top: { day: number; slot: number; avg: number; n: number }[] }> {
  const w = where(f);
  const { results } = await env.DB
    .prepare(`SELECT p.sent_at, ${SCORE} AS score ${await fromSameAge(env)} WHERE ${w.sql} AND ${HAS_NUMBERS} ORDER BY p.sent_at DESC LIMIT 5000`)
    .bind(...w.args)
    .all<{ sent_at: number; score: number }>();
  let fmt: Intl.DateTimeFormat;
  try { fmt = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }); } catch { fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }); }
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const sum = Array.from({ length: 7 }, () => Array<number>(8).fill(0));
  const cnt = Array.from({ length: 7 }, () => Array<number>(8).fill(0));
  for (const r of results) {
    const parts = fmt.formatToParts(new Date(r.sent_at * 1000));
    const d = DAYS.indexOf(parts.find((p) => p.type === 'weekday')?.value ?? '');
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? -1);
    if (d < 0 || h < 0) continue;
    sum[d][Math.floor(h / 3)] += r.score;
    cnt[d][Math.floor(h / 3)]++;
  }
  const grid = sum.map((row, d) => row.map((s, i) => ({ n: cnt[d][i], avg: cnt[d][i] ? Math.round((s / cnt[d][i]) * 10) / 10 : 0 })));
  const top = grid.flatMap((row, day) => row.map((c, slot) => ({ day, slot, avg: c.avg, n: c.n }))).filter((c) => c.n >= 2).sort((a, b) => b.avg - a.avg || b.n - a.n).slice(0, 3);
  return { grid, top };
}

export interface FormatRow { label: string; n: number; avg: number }
export interface FormatGroup { key: string; title: string; rows: FormatRow[] }

const HASHTAG = /(?:^|\s)#[\p{L}\p{N}_]+/gu;
const LINK = /https?:\/\//i;

/** The traits of one post that the "Formats" tab compares. Pure, so it is easy to test. */
export function formatTraits(content: string, mediaKeys: string): Record<string, string> {
  let media = false;
  try { const a = JSON.parse(mediaKeys); media = Array.isArray(a) && a.length > 0; } catch { /* a broken value counts as no media */ }
  const tags = (content.match(HASHTAG) ?? []).length;
  const len = content.length;
  return {
    media: media ? 'With media' : 'Text only',
    length: len < 80 ? 'Short (under 80 characters)' : len < 200 ? 'Medium (80–199)' : 'Long (200 or more)',
    link: LINK.test(content) ? 'With a link' : 'No link',
    hashtags: tags === 0 ? 'No hashtags' : tags <= 2 ? '1–2 hashtags' : '3 or more hashtags',
    question: content.includes('?') ? 'Asks a question' : 'No question',
  };
}

const FORMAT_TITLES: [string, string][] = [['media', 'Media'], ['length', 'Length'], ['link', 'Link'], ['hashtags', 'Hashtags'], ['question', 'Question']];

/** Average reactions per post for each trait value, over posts that already have their numbers. */
export async function queryFormats(env: Env, f: Filter): Promise<{ n: number; groups: FormatGroup[] }> {
  const w = where(f);
  const { results } = await env.DB
    .prepare(`SELECT p.content, p.media_keys, ${SCORE} AS score ${await fromSameAge(env)} WHERE ${w.sql} AND ${HAS_NUMBERS} ORDER BY p.sent_at DESC LIMIT 5000`)
    .bind(...w.args)
    .all<{ content: string; media_keys: string; score: number }>();
  const acc = new Map<string, Map<string, { n: number; sum: number }>>();
  for (const r of results) {
    const t = formatTraits(r.content, r.media_keys);
    for (const [key] of FORMAT_TITLES) {
      const m = acc.get(key) ?? new Map();
      const c = m.get(t[key]) ?? { n: 0, sum: 0 };
      c.n++; c.sum += r.score;
      m.set(t[key], c); acc.set(key, m);
    }
  }
  const groups = FORMAT_TITLES.map(([key, title]) => ({
    key, title,
    rows: [...(acc.get(key)?.entries() ?? [])].map(([label, c]) => ({ label, n: c.n, avg: Math.round((c.sum / c.n) * 10) / 10 })).sort((a, b) => b.avg - a.avg || b.n - a.n),
  })).filter((g) => g.rows.length);
  return { n: results.length, groups };
}
