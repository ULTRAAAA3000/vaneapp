/**
 * Deleting an account (POST /api/auth/delete). Everything that belongs to the person goes: the row in `users` takes with it, through
 * ON DELETE CASCADE, the profile, channels, posts, comments, likes, follows, blocks, keys and sessions; the uploaded files in R2 are removed
 * first (they are not reachable from the database any more once the rows are gone). Orders and invoices are part of the cascade too.
 *
 * Two things stop it, both with a message the person can act on:
 *   - a paid plan that is still running (provider other than "manual", period not over): they would lose what they paid for, so it has to be
 *     cancelled or run out first;
 *   - the account is banned right now (a lifted or expired ban does not count): a ban is kept by user id, so deleting the account would wipe it.
 */
import type { Env } from '../../../types';

export type DeleteRefusal = 'not_found' | 'wrong_email' | 'subscription_active' | 'banned';

const R2_BATCH = 1000;   // one R2 delete call takes up to 1000 keys

/** Why this account cannot be deleted right now, or null. `confirm` is what the person typed (their e-mail). */
export async function deleteRefusal(env: Env, userId: string, confirm: string): Promise<DeleteRefusal | null> {
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(userId).first<{ email: string }>();
  if (!user) return 'not_found';
  if (confirm.trim().toLowerCase() !== user.email.toLowerCase()) return 'wrong_email';
  const now = Math.floor(Date.now() / 1000);
  const sub = await env.DB
    .prepare(
      `SELECT 1 AS x FROM subscriptions
        WHERE user_id = ?1 AND plan != 'free' AND provider != 'manual' AND status IN ('active', 'past_due')
          AND (current_period_end IS NULL OR current_period_end > ?2)`,
    )
    .bind(userId, now)
    .first();
  if (sub) return 'subscription_active';
  try {
    if (await env.DB.prepare('SELECT 1 AS x FROM account_bans WHERE user_id = ?1 AND (until_at IS NULL OR until_at > ?2)').bind(userId, now).first()) return 'banned';
  } catch (err) {
    if (!/no such table/i.test(err instanceof Error ? err.message : String(err))) throw err;   // a database from before bans has none
  }
  return null;
}

/** Remove every uploaded file of the person from R2, then the account itself. Returns how many files were removed. */
export async function deleteAccount(env: Env, userId: string): Promise<number> {
  let files = 0;
  if (env.MEDIA) {
    const { results } = await env.DB
      .prepare('SELECT r2_key, thumb_key FROM media_assets WHERE user_id = ?1')
      .bind(userId)
      .all<{ r2_key: string; thumb_key: string | null }>();
    const keys = results.flatMap((r) => (r.thumb_key ? [r.r2_key, r.thumb_key] : [r.r2_key]));
    for (let i = 0; i < keys.length; i += R2_BATCH) await env.MEDIA.delete(keys.slice(i, i + R2_BATCH));
    files = keys.length;
  }
  await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(userId).run();
  return files;
}
