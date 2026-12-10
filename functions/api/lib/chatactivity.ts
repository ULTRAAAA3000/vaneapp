/**
 * The Activity tab of the chat (vaneapp.dev/messages), pinned above the chats like Inbox → Activity in TikTok: who started following you,
 * who liked, commented on or reposted a post of your profile, who visited your profile. The rules, in one place:
 *
 *   - Follows, likes, reposts and comments are read from the tables that already hold them (profile_follows, profile_post_likes,
 *     profile_post_reposts, profile_post_comments); only visits are stored here (profile_visits, migrations/0014-activity.sql). Nothing is
 *     copied, so unfollowing, un-liking, un-reposting or deleting a comment takes the entry away.
 *   - A person shows only while their own public page is live and not hidden by the admin: the same rule as the followers list, so every
 *     entry can be opened. Somebody who acted on a post or visited without a public profile is not shown (and visits are not even recorded for them).
 *   - Visits are recorded when a signed-in author opens a public page (follow.js asks POST /api/activity/visit); yours on your own page never.
 *     They are shown for VISIT_KEEP_DAYS days.
 *   - It must not flood: the same person is announced again only after the OWNER's gap, DEFAULT_VISIT_GAP_DAYS (3) days unless they chose
 *     another (activity_prefs.visit_gap_days, migrations/0015-activity-alerts.sql): 0 = every visit (still at least VISIT_GAP apart), 1..30 days,
 *     -1 = never. Until a person chooses, the default applies, also on a database without that table.
 *   - Visits are mutual, as in TikTok: with "Show my profile visits" off, yours are not recorded and you do not see anybody else's.
 *     It is on by default and the switch is in the Activity menu.
 *   - People blocked in either direction (the chat's blocks) never show and are never recorded.
 *   - Notices from moderation (a removed post, posting switched off or on: moderation_notices, lib/postmoderation.ts; a warning:
 *     account_warnings, lib/accountmoderation.ts; a removed comment, commenting switched off or on: comment_notices, lib/commentmoderation.ts)
 *     have no person behind them:
 *     they are read on their own, merged in by time, shown under "all" only, and count as new like the rest.
 *   - "New" is everything after the last time Activity was opened (activity_state.seen_at); the number goes on the chat button too.
 */
import type { Env } from '../../../types';
import type { NoticeKind } from './postmoderation';
import { withHiddenFilter } from './profilepromo';
import { isMissingTable } from './socials';
import { FEED_ONLY } from './feedonly';

export const NEEDS_MIGRATION = 'Activity is not set up yet. Run: npm run db:migrate:activity';
export const PAGE_SIZE = 30;
export const VISIT_KEEP_DAYS = 30;
export const VISIT_GAP = 30 * 60;   // the shortest gap there is: two opens of a page within it are one visit
export const DEFAULT_VISIT_GAP_DAYS = 3;
export const MAX_VISIT_GAP_DAYS = 30;
export const VISIT_NEVER = -1;
export const NEEDS_ALERTS_MIGRATION = 'The visit alert setting is not set up yet. Run: npm run db:migrate:activity-alerts';
export const isGapDays = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= VISIT_NEVER && v <= MAX_VISIT_GAP_DAYS;
export const VISITS_PER_HOUR = 120;
export const UNREAD_CAP = 99;
export const FILTERS = ['all', 'visits', 'follows', 'likes'] as const;
export type Filter = (typeof FILTERS)[number];
export const isFilter = (v: unknown): v is Filter => typeof v === 'string' && (FILTERS as readonly string[]).includes(v);
export type Kind = 'visit' | 'follow' | 'like' | 'comment' | 'repost' | 'moderation';
export const MODERATION_NAME = 'Vane moderation';
const KIND_OF: Record<Exclude<Filter, 'all'>, Kind> = { visits: 'visit', follows: 'follow', likes: 'like' };

const nowSec = (): number => Math.floor(Date.now() / 1000);

/** "the profile `p` is live on its public page" (the same rule as follows.ts and profileposts.ts). */
const LIVE = `p.enabled = 1 AND (EXISTS (SELECT 1 FROM channels rc WHERE rc.user_id = p.user_id AND rc.is_active = 1 AND rc.type != 'vane') OR ${FEED_ONLY})`;

// ───────────────────────── the person's own settings ─────────────────────────

export interface ActivityState { showMyVisits: boolean; seenAt: number; visitGapDays: number }

/** Visits are listed and counted only while they are on (the mutual switch) and the person did not choose to get no visit alerts. */
const visitsShown = (s: ActivityState): number => (s.showMyVisits && s.visitGapDays !== VISIT_NEVER ? 1 : 0);

/** How often this person wants to hear about the same visitor; no choice (or no table yet) = the default. */
export async function visitGapDays(env: Env, userId: string): Promise<number> {
  try {
    const row = await env.DB.prepare('SELECT visit_gap_days FROM activity_prefs WHERE user_id = ?1').bind(userId).first<{ visit_gap_days: number }>();
    return row && isGapDays(row.visit_gap_days) ? row.visit_gap_days : DEFAULT_VISIT_GAP_DAYS;
  } catch (err) {
    if (isMissingTable(err)) return DEFAULT_VISIT_GAP_DAYS;
    throw err;
  }
}

export async function setVisitGapDays(env: Env, userId: string, days: number): Promise<void> {
  await env.DB
    .prepare('INSERT INTO activity_prefs (user_id, visit_gap_days, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET visit_gap_days = ?2, updated_at = ?3')
    .bind(userId, days, nowSec())
    .run();
}

/** No row = the defaults: visits on, nothing seen yet. */
export async function getState(env: Env, userId: string): Promise<ActivityState> {
  const row = await env.DB.prepare('SELECT show_my_visits, seen_at FROM activity_state WHERE user_id = ?1').bind(userId).first<{ show_my_visits: number; seen_at: number }>();
  return { showMyVisits: row ? row.show_my_visits === 1 : true, seenAt: row?.seen_at ?? 0, visitGapDays: await visitGapDays(env, userId) };
}

export async function setShowMyVisits(env: Env, userId: string, on: boolean): Promise<void> {
  await env.DB
    .prepare('INSERT INTO activity_state (user_id, show_my_visits, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET show_my_visits = ?2, updated_at = ?3')
    .bind(userId, on ? 1 : 0, nowSec())
    .run();
}

export async function markSeen(env: Env, userId: string): Promise<void> {
  const now = nowSec();
  await env.DB
    .prepare('INSERT INTO activity_state (user_id, seen_at, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(user_id) DO UPDATE SET seen_at = ?2, updated_at = ?2')
    .bind(userId, now)
    .run();
}

// ───────────────────────── the feed ─────────────────────────

/**
 * Every event for `?1` (me). `k` is a sort key that breaks ties between events of the same second, so a page boundary never skips or
 * repeats one. ?4 = 1 when my visits are on (visits are shown only then), ?5 = the oldest visit still shown.
 */
const EVENTS = `
  SELECT 'follow' AS kind, f.follower_id AS actor, f.created_at AS at, NULL AS post_id, NULL AS text, 1 AS n,
         'follow:' || f.follower_id AS k
    FROM profile_follows f WHERE f.followee_id = ?1
  UNION ALL
  SELECT 'like', l.user_id, l.created_at, l.post_id, substr(po.content, 1, 140), 1, 'like:' || l.user_id || ':' || l.post_id
    FROM posts po
    JOIN channels vc ON vc.id = po.channel_id AND vc.type = 'vane'
    JOIN profile_post_likes l ON l.post_id = po.id
   WHERE po.user_id = ?1 AND po.status = 'sent' AND l.user_id != ?1
  UNION ALL
  SELECT 'repost', r.user_id, r.created_at, r.post_id, substr(po.content, 1, 140), 1, 'repost:' || r.user_id || ':' || r.post_id
    FROM posts po
    JOIN channels vc ON vc.id = po.channel_id AND vc.type = 'vane'
    JOIN profile_post_reposts r ON r.post_id = po.id
   WHERE po.user_id = ?1 AND po.status = 'sent' AND r.user_id != ?1
  UNION ALL
  SELECT 'comment', c.user_id, c.created_at, c.post_id, substr(c.body, 1, 140), 1, 'comment:' || c.id
    FROM posts po
    JOIN channels vc ON vc.id = po.channel_id AND vc.type = 'vane'
    JOIN profile_post_comments c ON c.post_id = po.id
   WHERE po.user_id = ?1 AND po.status = 'sent' AND c.user_id != ?1
  UNION ALL
  SELECT 'visit', v.visitor_id, v.last_at, NULL, NULL, v.visits, 'visit:' || v.visitor_id
    FROM profile_visits v WHERE v.profile_user_id = ?1 AND ?4 = 1 AND v.last_at > ?5`;

/** Shown only for people who are live, not hidden by the admin and not blocked in either direction. */
const WHO = (hidden: string): string => `${LIVE} ${hidden}
  AND NOT EXISTS (SELECT 1 FROM chat_blocks cb WHERE (cb.blocker_id = ?1 AND cb.blocked_id = e.actor) OR (cb.blocker_id = e.actor AND cb.blocked_id = ?1))`;

export interface ActivityItem {
  kind: Kind;
  at: number;
  handle: string;
  name: string;
  avatarKey: string | null;
  /** Follow entries: do you follow them back already. */
  youFollow: boolean;
  /** Like/repost entries: the start of the post. Comment entries: the start of what they wrote. Empty for a picture-only post. */
  text: string;
  /** Visit entries: how many separate visits. */
  visits: number;
  /** Like, repost and comment entries: the post they acted on (so it can be linked to); null for a follow or a visit. */
  postId: string | null;
  /** Moderation entries only: what happened, and why (may be empty). `text` is then the start of the removed post. */
  notice?: NoticeKind;
  reason?: string;
}

interface FeedRow {
  kind: Kind; at: number; text: string | null; n: number; k: string; handle: string; name: string; avatar_key: string | null;
  you_follow: number; post_id: string | null;
}

const cutoff = (): number => nowSec() - VISIT_KEEP_DAYS * 86400;

/** The cursor is `at|k` of the last item of the page. */
const parseCursor = (c: string | null): { at: number; k: string } | null => {
  if (!c) return null;
  const i = c.indexOf('|');
  const at = Number(c.slice(0, i));
  return i > 0 && Number.isInteger(at) && at >= 0 ? { at, k: c.slice(i + 1) } : null;
};

interface NoticeRow { id: string; kind: NoticeKind; post_text: string; reason: string; created_at: number }

/** The places a notice can come from, in one shape. Each is read on its own, so a database that has only one of the tables still works. */
const NOTICE_SOURCES = [
  'SELECT id, kind, post_text, reason, created_at FROM moderation_notices',
  `SELECT id, kind, post_text, reason, created_at FROM (SELECT id, user_id, 'warning' AS kind, '' AS post_text, reason, created_at FROM account_warnings)`,
  `SELECT id, kind, post_text, reason, created_at FROM comment_notices`,
];

/** The moderation notices of `me` that belong on this page, newest first. A database without the tables yet has none. */
async function notices(env: Env, me: string, cur: { at: number; k: string } | null, after: number, limit: number): Promise<NoticeRow[]> {
  const lists = await Promise.all(NOTICE_SOURCES.map(async (source) => {
    try {
      const { results } = await env.DB
        .prepare(
          `${source}
            WHERE user_id = ?1 AND created_at > ?2 AND (?3 IS NULL OR created_at < ?3 OR (created_at = ?3 AND 'mod:' || id < ?4))
            ORDER BY created_at DESC, id DESC LIMIT ?5`,
        )
        .bind(me, after, cur ? cur.at : null, cur ? cur.k : '', limit)
        .all<NoticeRow>();
      return results;
    } catch (err) {
      if (isMissingTable(err)) return [];
      throw err;
    }
  }));
  return lists.flat().sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1)).slice(0, limit);
}

export async function listActivity(
  env: Env, me: string, filter: Filter, cursor: string | null, state: ActivityState,
): Promise<{ items: ActivityItem[]; more: boolean; cursor: string | null }> {
  const cur = parseCursor(cursor);
  const kind = filter === 'all' ? null : KIND_OF[filter];
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `SELECT e.kind, e.at, e.text, e.n, e.k, e.post_id, p.handle, p.name, p.avatar_key,
              EXISTS (SELECT 1 FROM profile_follows b WHERE b.follower_id = ?1 AND b.followee_id = e.actor) AS you_follow
         FROM (${EVENTS}) e JOIN profiles p ON p.user_id = e.actor
        WHERE ${WHO(hidden)}
          AND (?2 IS NULL OR e.kind = ?2)
          AND (?3 IS NULL OR e.at < ?3 OR (e.at = ?3 AND e.k < ?6))
        ORDER BY e.at DESC, e.k DESC
        LIMIT ?7`,
    )
    .bind(me, kind, cur ? cur.at : null, visitsShown(state), cutoff(), cur ? cur.k : '', PAGE_SIZE + 1)
    .all<FeedRow>());
  const people = results.map((r) => ({
    at: r.at, k: r.k,
    item: {
      kind: r.kind, at: r.at, handle: r.handle, name: r.name, avatarKey: r.avatar_key,
      youFollow: r.you_follow === 1, text: (r.text ?? '').replace(/\s+/g, ' ').trim(), visits: r.n,
      postId: r.post_id,
    } as ActivityItem,
  }));
  const system = (filter === 'all' ? await notices(env, me, cur, -1, PAGE_SIZE + 1) : []).map((n) => ({
    at: n.created_at, k: `mod:${n.id}`,
    item: {
      kind: 'moderation', at: n.created_at, handle: '', name: MODERATION_NAME, avatarKey: null, youFollow: false,
      text: n.post_text, visits: 1, postId: null, notice: n.kind, reason: n.reason,
    } as ActivityItem,
  }));
  const all = [...people, ...system].sort((a, b) => b.at - a.at || (a.k < b.k ? 1 : a.k > b.k ? -1 : 0));
  const page = all.slice(0, PAGE_SIZE);
  const last = page[page.length - 1];
  return {
    items: page.map((e) => e.item),
    more: all.length > PAGE_SIZE,
    cursor: all.length > PAGE_SIZE && last ? `${last.at}|${last.k}` : null,
  };
}

/** What the feed shows as a toast: what people do to you, not that they looked (visits stay in Activity). */
export const TOAST_MAX = 20;
export const TOAST_LOOKBACK = 3600;   // however long ago the page asked last, nothing older than this is announced

/** An entry of the toast list: the same as the Activity one, and its `key` so the page can tell an entry it has already shown. */
export type ActivityToast = ActivityItem & { key: string };

/**
 * The follows, likes, comments and reposts newer than `since` (unix seconds), newest first, at most TOAST_MAX. Nothing that Activity
 * already shows as seen: what was opened there (in another tab, say) is no news any more, so the later of `since` and the last time
 * Activity was opened decides. The same people as Activity: live, not hidden, not blocked.
 */
export async function listSince(env: Env, me: string, since: number, state: ActivityState): Promise<ActivityToast[]> {
  const after = Math.max(since, state.seenAt, nowSec() - TOAST_LOOKBACK);
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `SELECT e.kind, e.at, e.text, e.n, e.k, e.post_id, p.handle, p.name, p.avatar_key,
              EXISTS (SELECT 1 FROM profile_follows b WHERE b.follower_id = ?1 AND b.followee_id = e.actor) AS you_follow
         FROM (${EVENTS}) e JOIN profiles p ON p.user_id = e.actor
        WHERE ${WHO(hidden)} AND e.at > ?2
        ORDER BY e.at DESC, e.k DESC
        LIMIT ?3`,
    )
    .bind(me, after, TOAST_MAX, 0, cutoff())   // ?4 = 0: no visits
    .all<FeedRow>());
  return results.map((r): ActivityToast => ({
    kind: r.kind, at: r.at, handle: r.handle, name: r.name, avatarKey: r.avatar_key,
    youFollow: r.you_follow === 1, text: (r.text ?? '').replace(/\s+/g, ' ').trim(), visits: r.n,
    postId: r.post_id, key: r.k,
  }));
}

/** The entries newer than the last time Activity was opened, counted by kind (at most UNREAD_CAP of them, the newest, are looked at). */
export async function unreadKinds(env: Env, me: string, state: ActivityState): Promise<Record<Kind, number>> {
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `SELECT e.kind FROM (${EVENTS}) e JOIN profiles p ON p.user_id = e.actor
        WHERE ${WHO(hidden)} AND e.at > ?2
        ORDER BY e.at DESC LIMIT ?6`,
    )
    .bind(me, state.seenAt, null, visitsShown(state), cutoff(), UNREAD_CAP)
    .all<{ kind: Kind }>());
  const out: Record<Kind, number> = { follow: 0, like: 0, visit: 0, comment: 0, repost: 0, moderation: 0 };
  for (const r of results) out[r.kind]++;
  out.moderation = (await notices(env, me, null, state.seenAt, UNREAD_CAP)).length;
  return out;
}

/** How many entries are new (at most UNREAD_CAP, which the badge shows as 99+). */
export async function unreadCount(env: Env, me: string, state: ActivityState): Promise<number> {
  const k = await unreadKinds(env, me, state);
  return totalOf(k);
}

const totalOf = (k: Record<Kind, number>): number => Math.min(UNREAD_CAP, Object.values(k).reduce((a, n) => a + n, 0));

export interface ActivityPerson { handle: string; name: string; avatarKey: string | null }
export interface ActivityOverview {
  enabled: boolean;
  unread: number;
  /** The new entries by kind: the chips on the pinned card. */
  counts: Record<Kind, number>;
  latest: { kind: Kind; name: string; handle: string; at: number; notice?: NoticeKind } | null;
  /** Up to three different people from the latest entries (newest first): the stack of pictures on the pinned card. */
  recent: ActivityPerson[];
}

const NOTHING: ActivityOverview = { enabled: false, unread: 0, counts: { follow: 0, like: 0, visit: 0, comment: 0, repost: 0, moderation: 0 }, latest: null, recent: [] };

/** For the pinned card of the chat list and for the badge. A database without the tables yet answers "not enabled", so the chat keeps working. */
export async function overview(env: Env, me: string, withLatest: boolean): Promise<ActivityOverview> {
  try {
    const state = await getState(env, me);
    const counts = await unreadKinds(env, me, state);
    const out: ActivityOverview = { enabled: true, unread: totalOf(counts), counts, latest: null, recent: [] };
    if (withLatest) {
      const items = (await listActivity(env, me, 'all', null, state)).items;
      const first = items[0];
      if (first) out.latest = { kind: first.kind, name: first.name, handle: first.handle, at: first.at, ...(first.notice ? { notice: first.notice } : {}) };
      const seen = new Set<string>();
      for (const it of items) {
        if (it.kind === 'moderation' || seen.has(it.handle)) continue;
        seen.add(it.handle);
        out.recent.push({ handle: it.handle, name: it.name, avatarKey: it.avatarKey });
        if (out.recent.length === 3) break;
      }
    }
    return out;
  } catch (err) {
    if (isMissingTable(err)) return { ...NOTHING, counts: { ...NOTHING.counts } };
    throw err;
  }
}

// ───────────────────────── visits ─────────────────────────

/**
 * Records that `visitorId` opened the public page of `profileUserId`. The caller has checked that the visitor is signed in, has a profile
 * of their own and is not the owner, and that the page is live. Returns whether anything was recorded (not when the visitor's visits are off,
 * when either blocked the other, when the owner gets no visit alerts, or when this person was already announced within the owner's gap).
 */
export async function recordVisit(env: Env, visitorId: string, profileUserId: string): Promise<boolean> {
  if (visitorId === profileUserId) return false;
  if (!(await getState(env, visitorId)).showMyVisits) return false;
  const blocked = await env.DB
    .prepare('SELECT 1 AS x FROM chat_blocks WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1) LIMIT 1')
    .bind(visitorId, profileUserId)
    .first();
  if (blocked) return false;
  // The owner decides how often the same person is announced: never, or at most once per their gap (3 days unless they chose another).
  const days = await visitGapDays(env, profileUserId);
  if (days === VISIT_NEVER) return false;
  const gap = Math.max(VISIT_GAP, days * 86400);
  const now = nowSec();
  const res = await env.DB
    .prepare(
      `INSERT INTO profile_visits (profile_user_id, visitor_id, first_at, last_at, visits) VALUES (?1, ?2, ?3, ?3, 1)
       ON CONFLICT(profile_user_id, visitor_id) DO UPDATE SET last_at = ?3, visits = visits + 1 WHERE last_at <= ?3 - ?4`,
    )
    .bind(profileUserId, visitorId, now, gap)
    .run();
  // old rows are never shown; clear them now and then (about one visit in fifty) instead of running a job
  if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM profile_visits WHERE last_at < ?1').bind(cutoff()).run();
  return (res.meta?.changes ?? 0) > 0;
}
