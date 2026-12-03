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
 * Who is listed = who has a live public profile (switched on, a connected channel, not hidden by the admin).
 * Nothing in the answer tells that an author was pinned by hand; the star only means "in the promotion program".
 */
import type { Env } from '../../../types';
import { likeEscape } from './range';
import { TOPICS } from './interests';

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

const LIVE = `p.enabled = 1 AND EXISTS (SELECT 1 FROM channels c WHERE c.user_id = p.user_id AND c.is_active = 1 AND c.type != 'vane') AND COALESCE(m.hidden, 0) = 0`;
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

export interface ListOptions { filter: Filter; q: string; page: number; viewerTopics: string[] }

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
    where.push(`EXISTS (SELECT 1 FROM json_each(COALESCE(i.topics, '[]')) j WHERE j.value = ?)`);
    whereBinds.push(o.filter.id);
    order.push(`${PIN} DESC`, `${PIN_PLACE} ASC`, `COALESCE(m.verified, 0) DESC`, `p.created_at DESC`);
  } else {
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

/** The topics that have at least one listed author, with how many; the page shows only these as filters. */
export async function topicsInUse(env: Env): Promise<{ id: string; label: string; count: number }[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT j.value AS id, COUNT(*) AS n
         ${FROM}
         JOIN json_each(COALESCE(i.topics, '[]')) j
        WHERE ${LIVE}
        GROUP BY j.value`,
    )
    .all<{ id: string; n: number }>();
  const counts = new Map(results.map((r) => [r.id, r.n]));
  return TOPICS.filter((t) => counts.has(t.id)).map((t) => ({ id: t.id, label: t.label, count: counts.get(t.id) ?? 0 })).sort((a, b) => b.count - a.count);
}
