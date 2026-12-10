/**
 * The advanced MCP tools of the paid plans (v1/mcp.ts): what turns an AI assistant from "a send button" into something that can
 * look at how your posts did, pick the times, write in your voice and schedule a whole run in one go.
 *
 *   vane_analyze_performance   facts and patterns from your own past posts and their measured results
 *   vane_best_times            the best free slots of the coming days, from your own results (sensible defaults without data)
 *   vane_get_voice             your saved tone of voice, so the assistant writes like you
 *   vane_create_series         schedule up to 14 posts in one call (one tool call instead of fourteen)
 *
 * Honest about what is computed here and what is not: this file does arithmetic on YOUR data (counts, averages, buckets) and the
 * assistant does the thinking (what to change, what to write). Nothing here calls an AI model, so none of it spends AI credits.
 */
import type { Env } from '../../../types';
import { baselines, COMPARE_STAGE, confidenceFor, liftOf, median, percent, safeZone, zoned, type Confidence } from './perfcore';
import { METRIC_PLATFORMS } from './metrics';

export const MAX_SERIES = 14;
export const MIN_LEAD_SECONDS = 60;
export const MAX_AHEAD_SECONDS = 365 * 86400;

export interface PerfRow {
  id: string; type: string; sent_at: number; len: number; has_media: number; snippet: string;
  /** the first 600 characters of the text (traits such as a link, hashtags or a question are read from it); falls back to `snippet` */
  content?: string;
  /** which delivery this is: the post group and the channel it went to */
  group_id?: string; channel_id?: string;
  views: number | null; likes: number | null; replies: number | null; reposts: number | null;
}

/**
 * Sent posts since `since`, newest first, each with its results one day after publishing (null = no such snapshot: too young, or the network gives none).
 * Every post is read at the same age (perfcore.COMPARE_STAGE), so an old post does not win just for having had longer.
 */
export async function loadPerformance(env: Env, userId: string, since: number, limit = 300, channelIds?: string[]): Promise<PerfRow[]> {
  const only = channelIds ? (channelIds.length ? `AND p.channel_id IN (${channelIds.map((_, i) => `?${i + 5}`).join(',')})` : 'AND 0') : '';
  const { results } = await env.DB
    .prepare(
      `SELECT p.id, p.group_id, p.channel_id, c.type, p.sent_at, length(p.content) AS len, (p.media_keys IS NOT NULL AND p.media_keys NOT IN ('', '[]')) AS has_media,
              substr(p.content, 1, 120) AS snippet, substr(p.content, 1, 600) AS content, m.views, m.likes, m.replies, m.reposts
         FROM posts p
         JOIN channels c ON c.id = p.channel_id
         LEFT JOIN post_metrics m ON m.post_id = p.id AND m.stage = ?4
        WHERE p.user_id = ?1 AND p.status = 'sent' AND p.sent_at >= ?2 ${only}
        ORDER BY p.sent_at DESC LIMIT ?3`,
    )
    .bind(userId, since, limit, COMPARE_STAGE, ...(channelIds ?? []))
    .all<PerfRow>();
  return results;
}

const reactions = (r: PerfRow): number => (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0);
const measured = (r: PerfRow): boolean => r.views !== null || r.likes !== null || r.replies !== null || r.reposts !== null;
const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const fmt = (n: number): string => (n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, ''));

export interface Bucket { label: string; n: number; avg: number; lift: number | null; confidence: Confidence }
export interface Analysis {
  total: number; measured: number;
  /** sent in the last two days with no one-day snapshot yet: they will join once it is taken */
  waiting: number;
  timeZone: string;
  byPlatform: { platform: string; posts: number; measured: number; avgReactions: number; usual: number | null; views: number; reads: boolean }[];
  top: PerfRow[]; bottom: PerfRow[];
  byWeekday: Bucket[]; bySlot: Bucket[]; byLength: Bucket[]; byMedia: Bucket[];
  enough: boolean;
}

/** Below this many measured posts the patterns are noise; the numbers are still shown but the assistant is told not to lean on them. */
export const ENOUGH_MEASURED = 8;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TWO_DAYS = 2 * 86400;

/** Pure: no database. `now` and the time zone come from the caller (weekdays and hours are the person's own, not UTC). */
export function analyze(rows: PerfRow[], o: { tz?: string; now?: number } = {}): Analysis {
  const tz = safeZone(o.tz);
  const now = o.now ?? Math.floor(Date.now() / 1000);
  const m = rows.filter(measured);
  const platforms = [...new Set(rows.map((r) => r.type))].sort();
  const usual = baselines(m, (r) => r.type, reactions);
  const lift = (r: PerfRow): number | null => (usual.has(r.type) ? liftOf(reactions(r), usual.get(r.type)!) : null);

  const ranked = [...m].sort((a, b) => (lift(b) ?? -Infinity) - (lift(a) ?? -Infinity) || reactions(b) - reactions(a) || (b.views ?? 0) - (a.views ?? 0) || b.sent_at - a.sent_at);
  const slotOf = (r: PerfRow): string => { const s = Math.floor(zoned(r.sent_at, tz).hour / 3) * 3; return `${String(s).padStart(2, '0')}-${String(s + 3).padStart(2, '0')}`; };
  const buckets = (key: (r: PerfRow) => string, order: string[]): Bucket[] => {
    const groups = new Map<string, PerfRow[]>();
    for (const r of m) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
    return order.filter((k) => groups.has(k)).map((k) => {
      const g = groups.get(k)!;
      const lifts = g.map(lift).filter((x): x is number => x !== null);
      return { label: k, n: g.length, avg: avg(g.map(reactions)), lift: lifts.length >= 2 ? median(lifts) : null, confidence: confidenceFor(g.length) };
    });
  };
  return {
    total: rows.length,
    measured: m.length,
    waiting: rows.filter((r) => !measured(r) && METRIC_PLATFORMS.includes(r.type) && now - r.sent_at < TWO_DAYS).length,
    timeZone: tz,
    byPlatform: platforms.map((p) => {
      const mine = rows.filter((r) => r.type === p), mm = mine.filter(measured);
      return { platform: p, posts: mine.length, measured: mm.length, avgReactions: avg(mm.map(reactions)), usual: usual.get(p) ?? null, views: mm.reduce((a, r) => a + (r.views ?? 0), 0), reads: METRIC_PLATFORMS.includes(p) };
    }),
    top: ranked.slice(0, 3),
    bottom: ranked.length >= 6 ? ranked.slice(-3).reverse() : [],
    byWeekday: buckets((r) => WEEKDAYS[zoned(r.sent_at, tz).weekday], WEEKDAYS),
    bySlot: buckets(slotOf, Array.from({ length: 8 }, (_, i) => `${String(i * 3).padStart(2, '0')}-${String(i * 3 + 3).padStart(2, '0')}`)),
    byLength: buckets((r) => (r.len < 100 ? 'short (under 100 chars)' : r.len <= 220 ? 'medium (100-220)' : 'long (over 220)'), ['short (under 100 chars)', 'medium (100-220)', 'long (over 220)']),
    byMedia: buckets((r) => (r.has_media ? 'with media' : 'text only'), ['with media', 'text only']),
    enough: m.length >= ENOUGH_MEASURED,
  };
}

const line = (b: Bucket): string =>
  `  ${b.label}: ${fmt(b.avg)} reactions on average (${b.n} ${b.n === 1 ? 'post' : 'posts'})` +
  (b.lift !== null ? `, ${percent(b.lift)} against the usual result of its network` : '') +
  (b.confidence === 'low' ? ' [too few posts to trust]' : b.confidence === 'medium' ? ' [moderate confidence]' : '');
const quote = (r: PerfRow): string => `"${r.snippet.replace(/\s+/g, ' ').trim()}"`;

/** The text the assistant receives. Plain facts with their sample sizes; the advice is the assistant's job. */
export function renderAnalysis(a: Analysis, days: number): string {
  if (!a.total) return `No posts were sent in the last ${days} days, so there is nothing to analyse yet.`;
  const out: string[] = [`Last ${days} days: ${a.total} sent ${a.total === 1 ? 'post' : 'posts'} (one per channel), ${a.measured} with measured results. "Reactions" = likes + replies + reposts, counted one day after publishing so every post is compared at the same age.`];
  if (!a.measured) {
    out.push(a.waiting
      ? `No results yet: ${a.waiting} recent ${a.waiting === 1 ? 'post is' : 'posts are'} still waiting for the one-day snapshot, and not every network shares results. Do not invent numbers; say that results are still being collected.`
      : 'No results are measured yet. Vane reads them from the networks a day after publishing, and not every network shares them. Do not invent numbers; say that results are still being collected.');
    return out.join('\n');
  }
  out.push('', 'By network:');
  for (const p of a.byPlatform) {
    out.push(p.reads
      ? `  ${p.platform}: ${p.posts} posts, ${p.measured} measured, ${fmt(p.avgReactions)} reactions on average${p.usual !== null ? ` (usual, the median: ${fmt(p.usual)})` : ''}, ${p.views} views in total`
      : `  ${p.platform}: ${p.posts} posts. This network does not share results, so these posts are not part of any comparison.`);
  }
  if (a.waiting) out.push(`  (${a.waiting} recent ${a.waiting === 1 ? 'post is' : 'posts are'} not counted yet: its one-day snapshot is still to come.)`);
  out.push('', 'Best posts (against the usual result of their network):');
  a.top.forEach((r, i) => out.push(`  ${i + 1}. ${fmt(reactions(r))} reactions, ${r.views ?? '?'} views, ${r.type}: ${quote(r)}`));
  if (a.bottom.length) {
    out.push('', 'Weakest posts:');
    a.bottom.forEach((r, i) => out.push(`  ${i + 1}. ${fmt(reactions(r))} reactions, ${r.views ?? '?'} views, ${r.type}: ${quote(r)}`));
  }
  const sections: [string, Bucket[]][] = [[`Day of the week (${a.timeZone})`, a.byWeekday], [`Time of day (${a.timeZone})`, a.bySlot], ['Length', a.byLength], ['Media', a.byMedia]];
  for (const [title, bs] of sections) if (bs.length > 1) out.push('', `${title}:`, ...bs.map(line));
  out.push('', a.enough
    ? 'Enough measured posts for patterns, but they describe THIS account only and correlation is not proof: suggest tests, not rules. Groups marked as too few posts must not be treated as findings.'
    : `Only ${a.measured} measured ${a.measured === 1 ? 'post' : 'posts'} (patterns need about ${ENOUGH_MEASURED}): treat the groups above as anecdotes and say so.`);
  return out.join('\n');
}

// ───────────────────────── a series: when does each post go out

export interface SeriesPost { text: string; at?: number }

/**
 * Pure. Picks the time of every post of a series.
 *  - a post with its own time keeps it;
 *  - the others, in order: from `start` every `everySeconds`, else (when `slots` has enough) the best free slots, else every
 *    `everySeconds` from a couple of minutes from now.
 * Every time must be at least a minute ahead and within a year; the first that is not makes the whole plan fail, so nothing is half made.
 */
export function planSeriesTimes(posts: SeriesPost[], o: { now: number; start?: number; everySeconds: number; slots: number[] }): { times: number[] } | { error: string } {
  const loose = posts.filter((p) => p.at === undefined).length;
  const useSlots = o.start === undefined && o.slots.length >= loose;
  let k = 0;
  const times = posts.map((p) => {
    if (p.at !== undefined) return p.at;
    const i = k++;
    if (o.start !== undefined) return o.start + i * o.everySeconds;
    if (useSlots) return o.slots[i];
    return o.now + 120 + i * o.everySeconds;
  });
  for (let i = 0; i < times.length; i++) {
    if (!Number.isFinite(times[i])) return { error: `Post ${i + 1} has no usable time.` };
    if (times[i] < o.now + MIN_LEAD_SECONDS) return { error: `Post ${i + 1} would go out in the past or in under a minute (${new Date(times[i] * 1000).toISOString()}). Give later times.` };
    if (times[i] > o.now + MAX_AHEAD_SECONDS) return { error: `Post ${i + 1} is more than a year ahead (${new Date(times[i] * 1000).toISOString()}). Vane schedules at most one year ahead.` };
  }
  return { times: times.map((t) => Math.floor(t)) };
}
