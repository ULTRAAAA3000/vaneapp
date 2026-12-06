/**
 * Extra API posts an admin gives ONE account on top of its plan (/admin → Users → API posts). They are added to the plan's own API posts for
 * every month (the Free Trial: to its one total), they let an account whose plan has no API (Pro without the add-on) use live keys, and they
 * can end on a date. Nothing is charged and nothing counts as revenue. Stored in user_api_extra (migrations/0016-api-extra.sql); a database
 * without the table simply has no extras.
 */
import type { Env } from '../../../types';
import { isMissingTable } from './socials';
import type { Subscription } from './plans';

export const MAX_API_EXTRA = 1_000_000;
export const NEEDS_API_EXTRA_MIGRATION = 'Extra API posts are not set up yet. Run: npm run db:migrate:api-extra';

export interface ApiExtraRow { posts: number; untilAt: number | null; note: string | null; updatedAt: number }

interface Raw { posts: number; until_at: number | null; note: string | null; updated_at: number }

/** The row as stored (it may have run out). null = none, or no table yet. */
export async function loadApiExtraRow(env: Env, userId: string): Promise<ApiExtraRow | null> {
  try {
    const r = await env.DB.prepare('SELECT posts, until_at, note, updated_at FROM user_api_extra WHERE user_id = ?1').bind(userId).first<Raw>();
    return r ? { posts: r.posts, untilAt: r.until_at, note: r.note, updatedAt: r.updated_at } : null;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** How many extra API posts count right now (0 once the end date has passed). */
export const activeApiExtra = (row: ApiExtraRow | null, now: number): number => (row && row.posts > 0 && (row.untilAt === null || row.untilAt > now) ? row.posts : 0);

/** The subscription with this account's extra API posts on it. Every place that decides what an account may send goes through this. */
export async function withApiExtra(env: Env, sub: Subscription, userId: string, now: number): Promise<Subscription> {
  const posts = activeApiExtra(await loadApiExtraRow(env, userId), now);
  return posts > 0 ? { ...sub, apiExtra: posts } : sub;
}

/** Sets (posts > 0) or removes (posts = 0) the extra of one account. `days` empty = no end date. */
export async function setApiExtra(env: Env, userId: string, posts: number, days: number | null, note: string | null, now: number): Promise<void> {
  if (posts <= 0) {
    await env.DB.prepare('DELETE FROM user_api_extra WHERE user_id = ?1').bind(userId).run();
    return;
  }
  await env.DB
    .prepare(
      `INSERT INTO user_api_extra (user_id, posts, until_at, note, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(user_id) DO UPDATE SET posts = ?2, until_at = ?3, note = ?4, updated_at = ?5`,
    )
    .bind(userId, posts, days === null ? null : now + days * 86400, note, now)
    .run();
}
