/**
 * Analytics → Deep dive: the questions the other tabs do not answer.
 *
 *  - Records: the best post, the best day and the best week of the period, the longest posting streak.
 *  - Calendar: reactions day by day, drawn like a contribution grid.
 *  - Momentum: how fast a post collects what it ends up with (share of its 30-day reactions reached after 1 hour, 24 hours, 7 days).
 *  - Cross-posts: the same post sent to several networks: which network wins it, and by how much.
 *  - Hashtags and words: which ones come with more reactions than your usual post (lift), counted only when they appear often enough.
 *  - Length curve: reactions by length in steps of 50 characters, to find the sweet spot.
 *  - Engagement: reactions per post per 100 followers and the share of replies, per channel, so a small channel is not judged by size.
 *  - Links: the tracked links people clicked most.
 *
 * Posts are compared at the same age (the 24-hour snapshot, as Best times and Formats do), except Records and the calendar, which show
 * what the posts have now. Everything is computed from the user's own posts; the pure parts are exported for the tests.
 */
import type { Env } from '../../../types';
import { fromLatest, fromSameAge, HAS_NUMBERS, REPLIES, SCORE, VANE, where, type Filter } from './analyticsquery';

const HASHTAG = /(?:^|\s)#([\p{L}\p{N}_]{2,40})/gu;
const WORD = /[\p{L}][\p{L}\p{N}'’-]{3,24}/gu;
const STOP = new Set(('this that with from have just what your about will they them then than were been when into here there their which would could should '
  + 'more some only also very much like make made over after before because while where these those other just ever every need does doing done '
  + 'https http www com dev app vaneapp пост это как что для или все уже еще ещё тоже чтобы если когда только было будет есть очень').split(' '));

export interface DeepPost { id: string; group_id: string; channel_id: string; type: string; channel: string; content: string; sent_at: number; score: number }

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** The lift of every term that appears in at least `min` posts: its average reactions against the average of all posts. */
export function termLift(posts: { content: string; score: number }[], pick: (content: string) => string[], min: number, limit: number): { term: string; n: number; avg: number; lift: number }[] {
  if (!posts.length) return [];
  const base = posts.reduce((s, p) => s + p.score, 0) / posts.length;
  const acc = new Map<string, { n: number; sum: number }>();
  for (const p of posts) {
    for (const t of new Set(pick(p.content))) {
      const c = acc.get(t) ?? { n: 0, sum: 0 };
      c.n++; c.sum += p.score; acc.set(t, c);
    }
  }
  return [...acc.entries()]
    .filter(([, c]) => c.n >= min)
    .map(([term, c]) => ({ term, n: c.n, avg: round1(c.sum / c.n), lift: base > 0 ? Math.round(((c.sum / c.n) / base - 1) * 100) : 0 }))
    .sort((a, b) => b.lift - a.lift || b.n - a.n)
    .slice(0, limit);
}

export const hashtagsOf = (content: string): string[] => [...content.matchAll(HASHTAG)].map((m) => '#' + m[1].toLowerCase());
export const wordsOf = (content: string): string[] =>
  (content.replace(/https?:\/\/\S+/g, ' ').replace(HASHTAG, ' ').match(WORD) ?? []).map((w) => w.toLowerCase().replace(/['’]s$/, '')).filter((w) => !STOP.has(w) && !/^\d/.test(w));

/** Reactions by length, in steps of 50 characters (the last step is "500 or more"). */
export function lengthCurve(posts: { content: string; score: number }[]): { from: number; to: number | null; n: number; avg: number }[] {
  const out: { from: number; to: number | null; n: number; sum: number }[] = [];
  for (let i = 0; i <= 10; i++) out.push({ from: i * 50, to: i === 10 ? null : i * 50 + 49, n: 0, sum: 0 });
  for (const p of posts) { const b = out[Math.min(10, Math.floor(p.content.length / 50))]; b.n++; b.sum += p.score; }
  const used = out.filter((b) => b.n);
  if (!used.length) return [];
  const last = out.indexOf(used[used.length - 1]);
  return out.slice(out.indexOf(used[0]), last + 1).map((b) => ({ from: b.from, to: b.to, n: b.n, avg: b.n ? round1(b.sum / b.n) : 0 }));
}

/** For posts that reached the 30-day snapshot: the median share of their final reactions they had at 1 hour, 24 hours and 7 days. */
export function momentum(rows: { post_id: string; stage: number; score: number }[]): { posts: number; at: { stage: number; share: number }[] } {
  const by = new Map<string, number[]>();
  for (const r of rows) { const a = by.get(r.post_id) ?? [NaN, NaN, NaN, NaN]; a[r.stage - 1] = r.score; by.set(r.post_id, a); }
  const shares: number[][] = [[], [], []];
  let posts = 0;
  for (const a of by.values()) {
    if (!(a[3] > 0)) continue;   // only posts with a final number above zero say anything about speed
    posts++;
    for (let s = 0; s < 3; s++) if (Number.isFinite(a[s])) shares[s].push(Math.min(1, a[s] / a[3]));
  }
  const median = (v: number[]): number => { if (!v.length) return 0; const s = v.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  return { posts, at: shares.map((v, i) => ({ stage: i + 1, share: Math.round(median(v) * 100) })).filter((x, i) => shares[i].length) };
}

/** The same post (one group) on two or more networks: how often each network got the most reactions, and its average share of the group. */
export function crossPosts(posts: DeepPost[]): { groups: number; nets: { type: string; wins: number; played: number; share: number }[] } {
  const groups = new Map<string, DeepPost[]>();
  for (const p of posts) { const g = groups.get(p.group_id) ?? []; g.push(p); groups.set(p.group_id, g); }
  const acc = new Map<string, { wins: number; played: number; share: number }>();
  let n = 0;
  for (const g of groups.values()) {
    const types = new Set(g.map((p) => p.type));
    const total = g.reduce((s, p) => s + p.score, 0);
    if (types.size < 2 || total <= 0) continue;
    n++;
    const best = Math.max(...g.map((p) => p.score));
    for (const p of g) {
      const c = acc.get(p.type) ?? { wins: 0, played: 0, share: 0 };
      c.played++; c.share += p.score / total;
      if (p.score === best) c.wins++;
      acc.set(p.type, c);
    }
  }
  return { groups: n, nets: [...acc.entries()].map(([type, c]) => ({ type, wins: c.wins, played: c.played, share: Math.round((c.share / c.played) * 100) })).sort((a, b) => b.wins / b.played - a.wins / a.played || b.played - a.played) };
}

/** Records of the period from the posts with their current numbers and the daily totals. `tz` decides what a day is. */
export function records(posts: DeepPost[], daily: { day: string; score: number; posts: number }[]): {
  bestPost: DeepPost | null; bestDay: { day: string; score: number } | null; bestWeek: { from: string; score: number } | null; streak: { best: number; current: number }; activeDays: number;
} {
  const bestPost = posts.reduce<DeepPost | null>((b, p) => (p.score > (b?.score ?? 0) ? p : b), null);
  const bestDay = daily.reduce<{ day: string; score: number } | null>((b, d) => (d.score > (b?.score ?? 0) ? { day: d.day, score: d.score } : b), null);
  const weeks = new Map<string, number>();
  for (const d of daily) {
    const t = Date.parse(d.day + 'T00:00:00Z');
    const monday = new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    weeks.set(monday, (weeks.get(monday) ?? 0) + d.score);
  }
  let bestWeek: { from: string; score: number } | null = null;
  for (const [from, score] of weeks) if (score > (bestWeek?.score ?? 0)) bestWeek = { from, score };
  const days = new Set(daily.filter((d) => d.posts > 0).map((d) => d.day));
  let best = 0, run = 0, prev = NaN;
  for (const d of [...days].sort()) { const t = Date.parse(d + 'T00:00:00Z') / 86400000; run = t === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = t; }
  // the streak is alive while yesterday had a post: nothing yet today does not break it
  const iso = (t: number): string => new Date(t * 86400000).toISOString().slice(0, 10);
  let t = Math.floor(Date.now() / 86400000);
  if (!days.has(iso(t))) t--;
  let current = 0;
  while (days.has(iso(t))) { current++; t--; }
  return { bestPost, bestDay, bestWeek, streak: { best, current }, activeDays: days.size };
}

export async function deepDive(env: Env, f: Filter, pro: boolean, tz: string): Promise<Record<string, unknown>> {
  const w = where(f);
  let dayFmt: Intl.DateTimeFormat;
  try { dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }); } catch { dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }); }
  const dayOf = (t: number): string => dayFmt.format(new Date(t * 1000));

  const now = (await env.DB.prepare(`SELECT p.id, p.group_id, p.channel_id, c.type, c.name AS channel, substr(p.content, 1, 600) AS content, p.sent_at, ${SCORE} AS score ${await fromLatest(env)} WHERE ${w.sql} ORDER BY p.sent_at DESC LIMIT 5000`).bind(...w.args).all<DeepPost>()).results;
  const byDay = new Map<string, { day: string; score: number; posts: number }>();
  for (const p of now) { const d = dayOf(p.sent_at); const x = byDay.get(d) ?? { day: d, score: 0, posts: 0 }; x.score += p.score; x.posts++; byDay.set(d, x); }
  const daily = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
  const rec = records(now, daily);
  const out: Record<string, unknown> = {
    records: { ...rec, bestPost: rec.bestPost ? { ...rec.bestPost, content: rec.bestPost.content.slice(0, 280) } : null, posts: now.length },
    calendar: daily,
  };
  if (!pro) return out;

  const same = (await env.DB.prepare(`SELECT p.id, p.group_id, p.channel_id, c.type, c.name AS channel, p.content, p.sent_at, ${SCORE} AS score ${await fromSameAge(env)} WHERE ${w.sql} AND ${HAS_NUMBERS} ORDER BY p.sent_at DESC LIMIT 5000`).bind(...w.args).all<DeepPost>()).results;
  const stages = (await env.DB.prepare(`SELECT m.post_id, m.stage, COALESCE(m.likes,0)+COALESCE(m.replies,0)+COALESCE(m.reposts,0) AS score FROM posts p JOIN post_metrics m ON m.post_id = p.id WHERE ${w.sql} LIMIT 20000`).bind(...w.args).all<{ post_id: string; stage: number; score: number }>()).results;
  const chans = (await env.DB.prepare(
    `SELECT c.id, c.type, c.name, COUNT(*) AS posts, COALESCE(SUM(${SCORE}),0) AS reactions, COALESCE(SUM(CASE WHEN c.type = '${VANE}' THEN 0 ELSE COALESCE(${REPLIES},0) END),0) AS replies,
            (CASE WHEN c.type = '${VANE}' THEN (SELECT COUNT(*) FROM profile_follows WHERE followee_id = c.user_id) ELSE (SELECT followers FROM channel_followers WHERE channel_id = c.id ORDER BY day DESC LIMIT 1) END) AS followers
       ${await fromSameAge(env)} WHERE ${w.sql} AND ${HAS_NUMBERS} GROUP BY c.id`).bind(...w.args).all<{ id: string; type: string; name: string; posts: number; reactions: number; replies: number; followers: number | null }>()).results;
  let links: { url: string; network: string; clicks: number }[] = [];
  try {
    links = (await env.DB.prepare('SELECT url, network, clicks FROM link_clicks WHERE user_id = ?1 AND created_at >= ?2 AND clicks > 0 ORDER BY clicks DESC LIMIT 10').bind(f.userId, f.since).all<{ url: string; network: string; clicks: number }>()).results;
  } catch { /* no link table yet: no links */ }

  out.momentum = momentum(stages);
  out.cross = crossPosts(same);
  out.hashtags = termLift(same, hashtagsOf, 2, 12);
  out.words = termLift(same, wordsOf, 3, 12);
  out.length = lengthCurve(same);
  out.engagement = chans.map((c) => ({
    channel_id: c.id, type: c.type, name: c.name, posts: c.posts, perPost: c.posts ? round1(c.reactions / c.posts) : 0,
    rate: c.followers && c.posts ? Math.round((c.reactions / c.posts / c.followers) * 10000) / 100 : null,
    replyShare: c.reactions ? Math.round((c.replies / c.reactions) * 100) : 0, followers: c.followers,
  })).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
  out.links = links;
  out.sample = same.length;
  return out;
}
