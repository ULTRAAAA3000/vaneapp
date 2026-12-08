import type { Env } from '../../../types';
import { FOLLOWERS_FIRST, FOLLOWERS_NOW, LIKES, REPLIES, REPOSTS, STAGE, VANE } from './analyticsquery';
import { loadSubscription, nowSeconds } from './usage';

export const FREE_POSTS = 10;
export const FREE_DAYS = 30;
export const PRO_DAYS = 365;

export async function isAnalyticsPro(env: Env, userId: string, now = nowSeconds()): Promise<boolean> {
  const sub = await loadSubscription(env, userId, now);
  if (sub.plan === 'suite' || sub.plan === 'agency') return true;
  const row = await env.DB
    .prepare('SELECT status, current_period_end FROM analytics_subscriptions WHERE user_id = ?1')
    .bind(userId)
    .first<{ status: string; current_period_end: number | null }>();
  return !!row && row.status === 'active' && (row.current_period_end === null || row.current_period_end > now);
}

export interface PostRow {
  id: string;
  channel_id: string;
  type: string;
  channel: string;
  content: string;
  sent_at: number;
  stage: number | null;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
}

export async function listPostResults(env: Env, userId: string, since: number, limit: number): Promise<PostRow[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT p.id, p.channel_id, c.type, c.name AS channel, substr(p.content, 1, 160) AS content, p.sent_at,
              ${STAGE} AS stage, m.views, ${LIKES} AS likes, ${REPLIES} AS replies, ${REPOSTS} AS reposts
         FROM posts p
         JOIN channels c ON c.id = p.channel_id
         LEFT JOIN post_metrics m ON m.post_id = p.id AND m.stage = (SELECT MAX(stage) FROM post_metrics WHERE post_id = p.id)
        WHERE p.user_id = ?1 AND p.status = 'sent' AND p.sent_at >= ?2
        ORDER BY p.sent_at DESC LIMIT ?3`,
    )
    .bind(userId, since, limit)
    .all<PostRow>();
  return results;
}

export interface FollowerRow { channel_id: string; type: string; name: string; now: number | null; first: number | null }

export async function followerSummary(env: Env, userId: string, sinceDay: string): Promise<FollowerRow[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT c.id AS channel_id, c.type, c.name, ${FOLLOWERS_NOW} AS now, ${FOLLOWERS_FIRST} AS first
         FROM channels c
        WHERE c.user_id = ?1 AND (c.type IN ('bluesky', 'mastodon', 'telegram', 'devto') OR (c.type = '${VANE}' AND ${HAS_POSTS}))
        ORDER BY c.created_at`,
    )
    .bind(userId, sinceDay)
    .all<FollowerRow>();
  return results;
}

/** A Vane profile that has at least one sent post: the only kind that counts as a channel (see listChannels). */
const HAS_POSTS = `EXISTS (SELECT 1 FROM posts p WHERE p.channel_id = c.id AND p.status = 'sent')`;

/** The Vane profile's channel (id and name), if it has a post. */
async function vaneChannel(env: Env, userId: string): Promise<{ id: string; name: string } | null> {
  return env.DB.prepare(`SELECT c.id, c.name FROM channels c WHERE c.user_id = ?1 AND c.type = '${VANE}' AND ${HAS_POSTS} LIMIT 1`).bind(userId).first<{ id: string; name: string }>();
}

/**
 * How many people followed the Vane profile at the end of each day since `sinceDay`, up to today (UTC, like the daily snapshots of the networks).
 * Rebuilt from the dates of the follows that still stand: someone who followed and left is not in it, so earlier days can only read a little low.
 */
export async function vaneFollowerDays(env: Env, userId: string, sinceDay: string, now = nowSeconds()): Promise<{ day: string; followers: number }[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceDay)) return [];
  const base = await env.DB.prepare(`SELECT COUNT(*) n FROM profile_follows WHERE followee_id = ?1 AND date(created_at, 'unixepoch') < ?2`).bind(userId, sinceDay).first<{ n: number }>();
  const { results } = await env.DB
    .prepare(`SELECT date(created_at, 'unixepoch') day, COUNT(*) n FROM profile_follows WHERE followee_id = ?1 AND date(created_at, 'unixepoch') >= ?2 GROUP BY day`)
    .bind(userId, sinceDay)
    .all<{ day: string; n: number }>();
  const gained = new Map(results.map((r) => [r.day, r.n]));
  const out: { day: string; followers: number }[] = [];
  let total = base?.n ?? 0;
  const last = new Date(now * 1000).toISOString().slice(0, 10);
  for (let t = Date.parse(sinceDay + 'T00:00:00Z'), i = 0; i < 400; t += 86400000, i++) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day > last) break;
    total += gained.get(day) ?? 0;
    out.push({ day, followers: total });
  }
  return out;
}

export async function followerSeries(env: Env, userId: string, sinceDay: string): Promise<{ channel_id: string; day: string; followers: number }[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT f.channel_id, f.day, f.followers FROM channel_followers f JOIN channels c ON c.id = f.channel_id
        WHERE c.user_id = ?1 AND f.day >= ?2 ORDER BY f.day`,
    )
    .bind(userId, sinceDay)
    .all<{ channel_id: string; day: string; followers: number }>();
  const vane = await vaneChannel(env, userId);
  if (!vane) return results;
  const days = await vaneFollowerDays(env, userId, sinceDay);
  return [...results, ...days.map((d) => ({ channel_id: vane.id, ...d }))].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** The numbers about the Vane profile itself that no post can show: its followers and the people who came to look at it. */
export interface VaneProfileStats { followers: number; newFollowers: number; visitors: number; newVisitors: number }
export async function vaneProfileStats(env: Env, userId: string, since: number): Promise<VaneProfileStats> {
  const f = await env.DB.prepare(`SELECT COUNT(*) followers, COALESCE(SUM(created_at >= ?2), 0) newFollowers FROM profile_follows WHERE followee_id = ?1`).bind(userId, since).first<{ followers: number; newFollowers: number }>();
  const v = await env.DB.prepare(`SELECT COUNT(*) visitors, COALESCE(SUM(first_at >= ?2), 0) newVisitors FROM profile_visits WHERE profile_user_id = ?1 AND last_at >= ?2`).bind(userId, since).first<{ visitors: number; newVisitors: number }>();
  return { followers: f?.followers ?? 0, newFollowers: f?.newFollowers ?? 0, visitors: v?.visitors ?? 0, newVisitors: v?.newVisitors ?? 0 };
}

/** Rows for the followers CSV: one line per channel and day, only for the chosen channels. */
export async function followerRows(env: Env, userId: string, sinceDay: string, channels: string[]): Promise<{ type: string; name: string; day: string; followers: number }[]> {
  if (!channels.length) return [];
  const { results } = await env.DB
    .prepare(
      `SELECT c.type, c.name, f.day, f.followers FROM channel_followers f JOIN channels c ON c.id = f.channel_id
        WHERE c.user_id = ?1 AND f.day >= ?2 AND f.channel_id IN (${channels.map((_, i) => `?${i + 3}`).join(',')}) ORDER BY f.day, c.name`,
    )
    .bind(userId, sinceDay, ...channels)
    .all<{ type: string; name: string; day: string; followers: number }>();
  const vane = await vaneChannel(env, userId);
  if (!vane || !channels.includes(vane.id)) return results;
  const days = await vaneFollowerDays(env, userId, sinceDay);
  return [...results, ...days.map((d) => ({ type: VANE, name: vane.name, ...d }))].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}
