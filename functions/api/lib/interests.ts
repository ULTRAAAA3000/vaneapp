/**
 * Interests: the fixed list of topics a person picks on the screen after sign-up ("What are you into?"), at most MAX_TOPICS.
 * They drive the author suggestions (Similar authors, the Authors page) and, in the admin, show which audience Vane attracts.
 * No row in `user_interests` = not asked yet; a row with skipped = 1 = asked and skipped (such a person is shown the recommended authors, any topic).
 */
import type { Env } from '../../../types';
import { isMissingTable } from './socials';

export const MAX_TOPICS = 3;

export const TOPICS: { id: string; label: string }[] = [
  { id: 'tech', label: 'Tech and IT' },
  { id: 'business', label: 'Business and startups' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'finance', label: 'Finance and crypto' },
  { id: 'design', label: 'Design and art' },
  { id: 'photo', label: 'Photo and video' },
  { id: 'music', label: 'Music' },
  { id: 'games', label: 'Games' },
  { id: 'sport', label: 'Sport and fitness' },
  { id: 'health', label: 'Health and wellness' },
  { id: 'food', label: 'Food and cooking' },
  { id: 'travel', label: 'Travel' },
  { id: 'fashion', label: 'Fashion and beauty' },
  { id: 'news', label: 'News and society' },
  { id: 'education', label: 'Education and science' },
  { id: 'books', label: 'Books and writing' },
  { id: 'lifestyle', label: 'Lifestyle' },
  { id: 'humor', label: 'Humor and memes' },
  { id: 'family', label: 'Family and parenting' },
  { id: 'nature', label: 'Nature and pets' },
  { id: 'auto', label: 'Cars and moto' },
  { id: 'home', label: 'Home and DIY' },
];

const KNOWN = new Set(TOPICS.map((t) => t.id));

export const topicLabel = (id: string): string => TOPICS.find((t) => t.id === id)?.label ?? id;

/** The cleaned list of topic ids (no repeats, in the order given), or the message to show. */
export function cleanTopics(raw: unknown): { ok: true; topics: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: 'Choose your topics.' };
  const topics: string[] = [];
  for (const t of raw) {
    if (typeof t !== 'string' || !KNOWN.has(t)) return { ok: false, error: 'Unknown topic.' };
    if (!topics.includes(t)) topics.push(t);
  }
  if (!topics.length) return { ok: false, error: 'Choose at least one topic, or skip this step.' };
  if (topics.length > MAX_TOPICS) return { ok: false, error: `Up to ${MAX_TOPICS} topics.` };
  return { ok: true, topics };
}

/** The ids stored in a row, tolerant of anything odd in the column. */
export function parseTopics(raw: unknown): string[] {
  try {
    const v = JSON.parse(typeof raw === 'string' ? raw : '[]');
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string' && KNOWN.has(t)).slice(0, MAX_TOPICS) : [];
  } catch {
    return [];
  }
}

export interface Interests { asked: boolean; skipped: boolean; topics: string[] }

/**
 * Where a person stands. Before migrations/0008-authors-hub.sql is applied the table is missing: then everybody counts as
 * asked, so nobody is sent to /welcome in a loop.
 */
export async function getInterests(env: Env, userId: string): Promise<Interests> {
  try {
    const row = await env.DB.prepare('SELECT topics, skipped FROM user_interests WHERE user_id = ?1').bind(userId).first<{ topics: string; skipped: number }>();
    if (!row) return { asked: false, skipped: false, topics: [] };
    return { asked: true, skipped: row.skipped === 1, topics: parseTopics(row.topics) };
  } catch (err) {
    if (isMissingTable(err)) return { asked: true, skipped: true, topics: [] };
    throw err;
  }
}

export async function saveInterests(env: Env, userId: string, topics: string[]): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO user_interests (user_id, topics, skipped, updated_at) VALUES (?1, ?2, 0, unixepoch())
       ON CONFLICT(user_id) DO UPDATE SET topics = ?2, skipped = 0, updated_at = unixepoch()`,
    )
    .bind(userId, JSON.stringify(topics))
    .run();
}

/** Skipping never wipes an earlier answer: it only records "asked" for a person who has no row yet. */
export async function skipInterests(env: Env, userId: string): Promise<void> {
  await env.DB.prepare('INSERT OR IGNORE INTO user_interests (user_id, topics, skipped) VALUES (?1, \'[]\', 1)').bind(userId).run();
}

/**
 * Admin → Users → "Reset interests": the row is deleted, so the person counts as "not asked yet" again and the dashboard shows them
 * the question once more on their next visit (api/auth/me.ts → /welcome). What they pick then replaces the old choice, and the author
 * suggestions, which read the row live, move them to the new topics. Returns what the person had before, for the Activity log.
 */
export async function resetInterests(env: Env, userId: string): Promise<Interests> {
  const before = await getInterests(env, userId);
  await env.DB.prepare('DELETE FROM user_interests WHERE user_id = ?1').bind(userId).run();
  return before;
}

export interface InterestStats {
  users: number;
  asked: number;
  skipped: number;
  topics: { id: string; label: string; count: number }[];
}

/** For admin → Profiles: how many people answered and which topics they chose, most chosen first. */
export async function interestStats(env: Env): Promise<InterestStats> {
  const [totals, byTopic] = await env.DB.batch([
    env.DB.prepare('SELECT (SELECT COUNT(*) FROM users) AS users, COUNT(*) AS asked, COALESCE(SUM(skipped), 0) AS skipped FROM user_interests'),
    env.DB.prepare('SELECT j.value AS id, COUNT(*) AS n FROM user_interests u, json_each(u.topics) j WHERE u.skipped = 0 GROUP BY j.value'),
  ]);
  const t = (totals.results[0] ?? {}) as { users?: number; asked?: number; skipped?: number };
  const counts = new Map((byTopic.results as { id: string; n: number }[]).map((r) => [r.id, r.n]));
  return {
    users: t.users ?? 0,
    asked: t.asked ?? 0,
    skipped: t.skipped ?? 0,
    topics: TOPICS.map((x) => ({ id: x.id, label: x.label, count: counts.get(x.id) ?? 0 })).sort((a, b) => b.count - a.count),
  };
}
