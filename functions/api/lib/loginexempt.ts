/**
 * Accounts the admin exempted from the second sign-in step (/admin → Users → one user).
 * Today that step is the emailed code for an account nobody opened for 3 days (activity.ts); a 2FA code
 * will be skipped by the same switch. Meant for the test account of a directory reviewer.
 *
 * Fails closed: if the table is missing (migration not run) nobody is exempt and the normal rule applies.
 */
import type { Env } from '../../../types';

export async function loginExempt(env: Env, userId: string): Promise<boolean> {
  try {
    const row = await env.DB.prepare('SELECT 1 AS x FROM user_login_exempt WHERE user_id = ?1').bind(userId).first();
    return !!row;
  } catch (err) {
    console.error('login exempt check failed', err instanceof Error ? err.message : 'unknown');
    return false;
  }
}

export async function setLoginExempt(env: Env, userId: string, exempt: boolean): Promise<void> {
  if (exempt) {
    await env.DB
      .prepare('INSERT INTO user_login_exempt (user_id, updated_at) VALUES (?1, ?2) ON CONFLICT(user_id) DO UPDATE SET updated_at = ?2')
      .bind(userId, Math.floor(Date.now() / 1000))
      .run();
  } else {
    await env.DB.prepare('DELETE FROM user_login_exempt WHERE user_id = ?1').bind(userId).run();
  }
}
