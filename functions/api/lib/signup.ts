/**
 * How an account was created: with the e-mail form, or with Google or GitHub. Shown in /admin → Users (the list and the drawer).
 *
 * Nothing extra is stored for this: it is read from what sign-up already leaves behind, so it covers every account that exists today
 * and needs no migration.
 *   - Signing up with Google/GitHub creates the account and its row in oauth_identities within the same second (lib/oauthlogin.ts).
 *     An identity made within SIGNUP_WINDOW seconds of the account therefore means "registered with that provider".
 *   - Otherwise an account with a password was registered with the form (auth/register.ts).
 *   - An account with no password and an identity made later (nothing else explains it) is shown as that provider.
 *   - Anything else (no password, no identity: for instance an account made by hand) has no method: the admin sees a dash.
 * Signing in with Google/GitHub later, to an account the form created, adds an identity much later and does NOT change the answer.
 * This file is NOT a route.
 */
import type { Env } from '../../../types';

export type SignupMethod = 'email' | 'google' | 'github';
export const SIGNUP_WINDOW = 120;

/** SQL for the column, for a query in which the users table is called `u`. */
export const SIGNUP_SQL = `COALESCE(
    (SELECT oi.provider FROM oauth_identities oi WHERE oi.user_id = u.id AND oi.created_at <= u.created_at + ${SIGNUP_WINDOW} ORDER BY oi.created_at LIMIT 1),
    CASE WHEN u.password_hash IS NOT NULL THEN 'email' END,
    (SELECT oi.provider FROM oauth_identities oi WHERE oi.user_id = u.id ORDER BY oi.created_at LIMIT 1))`;

/** The same for a database that has no oauth_identities table yet (OAuth sign-in was never switched on there): only the form exists. */
export const SIGNUP_SQL_NO_OAUTH = `CASE WHEN u.password_hash IS NOT NULL THEN 'email' END`;

const missingTable = (e: unknown): boolean => e instanceof Error && /no such table/i.test(e.message);

/** Runs a query built with the signup column, and again without the OAuth part when that table does not exist. */
export async function withSignup<T>(run: (signupSql: string) => Promise<T>): Promise<T> {
  try {
    return await run(SIGNUP_SQL);
  } catch (err) {
    if (!missingTable(err)) throw err;
    return run(SIGNUP_SQL_NO_OAUTH);
  }
}

/** Every Google/GitHub sign-in linked to the account (for the drawer: "signed up with the form, also linked GitHub"). */
export async function linkedSignIns(env: Pick<Env, 'DB'>, userId: string): Promise<{ provider: string; at: number }[]> {
  try {
    const { results } = await env.DB
      .prepare('SELECT provider, created_at AS at FROM oauth_identities WHERE user_id = ?1 ORDER BY created_at')
      .bind(userId)
      .all<{ provider: string; at: number }>();
    return results;
  } catch (err) {
    if (!missingTable(err)) throw err;
    return [];
  }
}
