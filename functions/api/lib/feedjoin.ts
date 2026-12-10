/**
 * Joining the feed without connecting a network (POST /api/feed/join). The person has an account (a verified e-mail, or Google / GitHub) and
 * chooses a handle and a name; they accept the Terms; that is all. They get a profile that is switched on, a row in feed_accounts (which makes the
 * profile live: see FEED_ONLY) and the Vane channel, so they can post, comment, like, follow. Everything else (moderation, reports, blocks) is the same
 * as for anybody. Needs the table from migrations/0030-feed-accounts.sql.
 */
import type { Env } from '../../../types';
import { bioProblem, getOwnProfile, handleProblem, handleTaken, isFeedAccount, normalizeHandle } from './profiles';
import { syncProfileChannel } from './profileposts';
import { setShowInSearch } from './profilesearch';

export const MAX_NAME = 60;

export interface JoinState {
  /** the person has no live feed profile yet: the feed shows the "choose your name" step */
  needed: boolean;
  handle: string | null;
}

export async function joinState(env: Env, userId: string): Promise<JoinState> {
  const row = await getOwnProfile(env, userId);
  if (!row) return { needed: true, handle: null };
  const live = row.enabled === 1 && (await isFeedAccount(env, userId) || !!(await env.DB.prepare("SELECT 1 AS x FROM channels WHERE user_id = ?1 AND is_active = 1 AND type != 'vane' LIMIT 1").bind(userId).first()));
  return { needed: !live, handle: row.handle };
}

export type JoinResult = { ok: true; handle: string } | { ok: false; status: number; code: string; error: string };

export async function joinFeed(env: Env, userId: string, input: { handle: unknown; name: unknown; terms: unknown }): Promise<JoinResult> {
  if (input.terms !== true) return { ok: false, status: 400, code: 'terms', error: 'Please accept the Terms and the community rules to join.' };
  const existing = await getOwnProfile(env, userId);
  // somebody who already has a profile keeps its handle and name; only the switch is turned on
  const handle = existing ? existing.handle : normalizeHandle(typeof input.handle === 'string' ? input.handle : '');
  const problem = existing ? null : handleProblem(handle);
  if (problem) return { ok: false, status: 400, code: 'bad_handle', error: problem };
  if (!existing && (await handleTaken(env, handle, userId))) return { ok: false, status: 409, code: 'handle_taken', error: 'This handle is already taken.' };
  const name = existing ? existing.name : typeof input.name === 'string' ? input.name.trim().slice(0, MAX_NAME) : '';
  if (!existing) {
    const bad = bioProblem(env, name, '');
    if (bad) return { ok: false, status: 422, code: 'profanity', error: bad };
  }
  await env.DB
    .prepare(
      `INSERT INTO profiles (user_id, handle, name, bio, links, enabled, updated_at) VALUES (?1, ?2, ?3, '', '[]', 1, unixepoch())
       ON CONFLICT(user_id) DO UPDATE SET enabled = 1, updated_at = unixepoch()`,
    )
    .bind(userId, handle, name || handle)
    .run();
  await env.DB.prepare('INSERT OR IGNORE INTO feed_accounts (user_id) VALUES (?1)').bind(userId).run();
  await syncProfileChannel(env, userId, handle, true);
  // a page of a brand new account stays out of search engines until its owner chooses otherwise (/profile): no thin pages, no spam magnet
  if (!existing) await setShowInSearch(env, userId, false);
  return { ok: true, handle };
}
