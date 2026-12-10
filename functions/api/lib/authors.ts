/**
 * The Authors page: a public list of author profiles with filters.
 *
 *   recommended (the page opens on it)  pinned authors first (by the place the admin gave), then the ones whose topics match the viewer's,
 *                                       then checked authors, then the newest. A viewer who skipped the topics question, or is not signed in,
 *                                       simply gets the pinned ones first, any topic.
 *   new                                 the newest first, nothing pinned or boosted
 *   <topic id>                          authors who picked that topic; pinned first, then checked, then the newest
 *   search (q)                          by name or handle across everybody, whatever the filter: checked authors first, then names that START with the
 *                                       text, then pinned, then the newest
 *
 * A signed-in viewer never gets their own profile in the recommended list or in a topic list (nor in the topic counts); it stays in "new" and in a
 * search, where finding yourself is natural.
 *
 * Who is listed = who has a live public profile (switched on, a connected channel, not hidden by the admin).
 * Nothing in the answer tells that an author was pinned by hand; the star only means "in the promotion program".
 */
import type { Env } from '../../../types';
import { likeEscape } from './range';
import { parseTopics, TOPICS } from './interests';
import { FEED_ONLY } from './feedonly';

export const PAGE_SIZE = 24;
export const MAX_PAGE = 200;

export type Filter = { kind: 'recommended' } | { kind: 'new' } | { kind: 'topic'; id: string };

const KNOWN = new Set(TOPICS.map((t) => t.id));

/** The filter named in the request; anything unknown opens the recommended list. */
export function parseFilter(raw: unknown): Filter {
  if (raw === 'new') return { kind: 'new' };
  if (typeof raw === 'string' && KNOWN.has(raw)) return { kind: 'topic', id: raw };
  return { kind: 'recommended' };
}
export const filterKey = (f: Filter): string => (f.kind === 'topic' ? f.id : f.kind);

export interface AuthorCard {
  handle: string;
  name: string;
  bio: string;
  avatarKey: string | null;
  verified: boolean;
  /** in the promotion program: the small star */
  star: boolean;
}

const LIVE = `p.enabled = 1 AND (EXISTS (SELECT 1 FROM channels c WHERE c.user_id = p.user_id AND c.is_active = 1 AND c.type != 'vane') OR ${FEED_ONLY}) AND COALESCE(m.hidden, 0) = 0`;
const PIN = `(CASE WHEN m.pinned = 1 AND (m.pin_until IS NULL OR m.pin_until > unixepoch()) THEN 1 ELSE 0 END)`;
const PIN_PLACE = `(CASE WHEN ${PIN} = 1 THEN COALESCE(m.pin_rank, 0) ELSE 0 END)`;
const FROM = `FROM profiles p
  LEFT JOIN profile_promos m ON m.user_id = p.user_id
  LEFT JOIN program_members g ON g.user_id = p.user_id
  LEFT JOIN user_interests i ON i.user_id = p.user_id AND i.skipped = 0`;

/** A short one-line piece of the bio for the card. */
const snippet = (bio: string): string => {
  const t = bio.replace(/\s+/g, ' ').trim();
  return t.length > 110 ? `${t.slice(0, 107).trimEnd()}…` : t;
};

export interface ListOptions { filter: Filter; q: string; page: number; viewerTopics: string[]; /** the signed-in viewer, whose own profile is left out of the recommended and topic lists */ viewerId?: string | null }

export async function listAuthors(env: Env, o: ListOptions): Promise<{ authors: AuthorCard[]; hasMore: boolean }> {
  const where: string[] = [LIVE];
  const whereBinds: unknown[] = [];
  const order: string[] = [];
  const orderBinds: unknown[] = [];
  const q = o.q.trim();

  if (q) {
    const like = `%${likeEscape(q)}%`;
    where.push(`(p.name LIKE ? ESCAPE '\\' OR p.handle LIKE ? ESCAPE '\\')`);
    whereBinds.push(like, like);
    const starts = `${likeEscape(q)}%`;
    order.push(`COALESCE(m.verified, 0) DESC`, `(p.name LIKE ? ESCAPE '\\' OR p.handle LIKE ? ESCAPE '\\') DESC`, `${PIN} DESC`, `p.created_at DESC`);
    orderBinds.push(starts, starts);
  } else if (o.filter.kind === 'new') {
    order.push(`p.created_at DESC`);
  } else if (o.filter.kind === 'topic') {
    if (o.viewerId) { where.push('p.user_id != ?'); whereBinds.push(o.viewerId); }
    where.push(`EXISTS (SELECT 1 FROM json_each(COALESCE(i.topics, '[]')) j WHERE j.value = ?)`);
    whereBinds.push(o.filter.id);
    order.push(`${PIN} DESC`, `${PIN_PLACE} ASC`, `COALESCE(m.verified, 0) DESC`, `p.created_at DESC`);
  } else {
    if (o.viewerId) { where.push('p.user_id != ?'); whereBinds.push(o.viewerId); }
    order.push(`${PIN} DESC`, `${PIN_PLACE} ASC`);
    const mine = o.viewerTopics.slice(0, 3);
    if (mine.length) {
      order.push(`(SELECT COUNT(*) FROM json_each(COALESCE(i.topics, '[]')) j WHERE j.value IN (${mine.map(() => '?').join(', ')})) DESC`);
      orderBinds.push(...mine);
    }
    order.push(`COALESCE(m.verified, 0) DESC`, `p.created_at DESC`);
  }
  order.push('p.handle ASC');

  const page = Math.max(1, Math.min(MAX_PAGE, Math.floor(o.page) || 1));
  const { results } = await env.DB
    .prepare(
      `SELECT p.handle, p.name, p.bio, p.avatar_key, COALESCE(m.verified, 0) AS verified, CASE WHEN g.user_id IS NULL THEN 0 ELSE 1 END AS star
         ${FROM}
        WHERE ${where.join(' AND ')}
        ORDER BY ${order.join(', ')}
        LIMIT ? OFFSET ?`,
    )
    .bind(...whereBinds, ...orderBinds, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE)
    .all<{ handle: string; name: string; bio: string; avatar_key: string | null; verified: number; star: number }>();

  return {
    hasMore: results.length > PAGE_SIZE,
    authors: results.slice(0, PAGE_SIZE).map((r) => ({
      handle: r.handle,
      name: r.name || r.handle,
      bio: snippet(r.bio ?? ''),
      avatarKey: r.avatar_key,
      verified: r.verified === 1,
      star: r.star === 1,
    })),
  };
}

/** The topics that have at least one listed author, with how many; the page shows only these as filters. The viewer's own profile is not counted. */
export async function topicsInUse(env: Env, exceptUserId?: string | null): Promise<{ id: string; label: string; count: number }[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT j.value AS id, COUNT(*) AS n
         ${FROM}
         JOIN json_each(COALESCE(i.topics, '[]')) j
        WHERE ${LIVE} ${exceptUserId ? 'AND p.user_id != ?' : ''}
        GROUP BY j.value`,
    )
    .bind(...(exceptUserId ? [exceptUserId] : []))
    .all<{ id: string; n: number }>();
  const counts = new Map(results.map((r) => [r.id, r.n]));
  return TOPICS.filter((t) => counts.has(t.id)).map((t) => ({ id: t.id, label: t.label, count: counts.get(t.id) ?? 0 })).sort((a, b) => b.count - a.count);
}

const row = (r: { handle: string; name: string; bio: string; avatar_key: string | null; verified: number; star: number }): AuthorCard => ({
  handle: r.handle,
  name: r.name || r.handle,
  bio: snippet(r.bio ?? ''),
  avatarKey: r.avatar_key,
  verified: r.verified === 1,
  star: r.star === 1,
});

const CARD = `SELECT p.handle, p.name, p.bio, p.avatar_key, COALESCE(m.verified, 0) AS verified, CASE WHEN g.user_id IS NULL THEN 0 ELSE 1 END AS star`;

/** One author as a card, only while their profile is live (so a hidden or switched-off author never shows up as "author of the week"). */
export async function cardOf(env: Env, userId: string): Promise<AuthorCard | null> {
  const r = await env.DB.prepare(`${CARD} ${FROM} WHERE ${LIVE} AND p.user_id = ?`).bind(userId).first<Parameters<typeof row>[0]>();
  return r ? row(r) : null;
}

/** How many authors the Authors page can show right now. */
export async function countLiveAuthors(env: Env): Promise<number> {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n ${FROM} WHERE ${LIVE}`).first<{ n: number }>();
  return r?.n ?? 0;
}

/**
 * "Similar authors" on a public profile. Candidates are live authors who share at least one topic with this author, or at least one
 * network. Order: those who share a topic first, and among them the pinned ones first (by the place the admin gave), then the ones sharing
 * more topics, then checked, then newest; the ones that only share a network follow, newest first. A pin never lifts an author who does not match.
 * Throws "no such table" before migrations 0008 to 0010 are applied; the caller falls back to the plain network list.
 */
export async function similarByTopics(env: Env, userId: string, networks: string[], limit: number, searchFilter = ''): Promise<AuthorCard[]> {
  let topics: string[] = [];
  const own = await env.DB.prepare('SELECT topics FROM user_interests WHERE user_id = ? AND skipped = 0').bind(userId).first<{ topics: string }>();
  if (own) topics = parseTopics(own.topics);
  if (!topics.length && !networks.length) return [];

  const overlap = topics.length ? `(SELECT COUNT(*) FROM json_each(COALESCE(i.topics, '[]')) j WHERE j.value IN (${topics.map(() => '?').join(', ')}))` : '0';
  const shares = networks.length ? `(CASE WHEN EXISTS (SELECT 1 FROM channels c2 WHERE c2.user_id = p.user_id AND c2.is_active = 1 AND c2.type IN (${networks.map(() => '?').join(', ')})) THEN 1 ELSE 0 END)` : '0';
  const { results } = await env.DB
    .prepare(
      `SELECT * FROM (
         ${CARD}, ${overlap} AS overlap, ${shares} AS shares, ${PIN} AS pin, ${PIN_PLACE} AS place, p.created_at AS created
           ${FROM}
          WHERE ${LIVE} AND p.user_id != ? ${searchFilter}
       )
       WHERE overlap > 0 OR shares > 0
       ORDER BY (overlap > 0) DESC, CASE WHEN overlap > 0 THEN pin ELSE 0 END DESC, CASE WHEN overlap > 0 AND pin = 1 THEN place ELSE 0 END ASC,
                overlap DESC, verified DESC, created DESC, handle ASC
       LIMIT ?`,
    )
    .bind(...topics, ...networks, userId, limit)
    .all<Parameters<typeof row>[0]>();
  return results.map(row);
}
