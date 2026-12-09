/**
 * Is this account banned right now? Asked by every way in: sign-in (password, emailed code, GitHub / Google), API keys and the publishing
 * worker. Kept small on purpose (the worker imports it). Deciding who is banned is lib/accountmoderation.ts.
 */
import type { Env } from '../../../types';
import { isMissingTable } from './socials';

/** `until` is unix seconds, null = permanent. */
export interface Ban { reason: string; until: number | null }

export const BANNED_POST_ERROR = 'This account is banned by Vane moderation, so the post was not published.';

/** The ban in force, or null. A database without the table yet bans nobody. */
export async function activeBan(env: Pick<Env, 'DB'>, userId: string): Promise<Ban | null> {
  try {
    const row = await env.DB
      .prepare('SELECT reason, until_at FROM account_bans WHERE user_id = ?1 AND (until_at IS NULL OR until_at > ?2)')
      .bind(userId, Math.floor(Date.now() / 1000))
      .first<{ reason: string; until_at: number | null }>();
    return row ? { reason: row.reason, until: row.until_at } : null;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** The words of a refused request; the sign-in page shows its own window from `ban`. */
export const bannedMessage = (b: Ban): string =>
  b.until === null ? `Your account is permanently banned. Reason: ${b.reason}` : `Your account is blocked until ${new Date(b.until * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC. Reason: ${b.reason}`;
