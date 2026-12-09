/**
 * Whether search engines may list a public profile (/@handle): the author's own switch, "Show my page in search engines"
 * (Edit profile; table profile_feed_prefs, column show_in_search, migrations/0018-profile-search.sql).
 *
 * Switched off: the page says noindex (a meta tag and the X-Robots-Tag header) and carries no structured data, the profile is left
 * out of /sitemap-profiles.xml, and it is left out of the "Similar authors" cards that other profile pages show (those are plain
 * HTML a crawler reads). The page itself still opens by its address and its link previews (Telegram, X, Slack) still work.
 *
 * The default is ON, on purpose: public pages have been indexable since they exist, and the "Public page" switch has always told the
 * author so; no row, no column and no table all mean "searchable". Changing the default is one place: DEFAULT_IN_SEARCH here and
 * the column default in schema.sql and the migration.
 */
import type { Env } from '../../../types';

export const DEFAULT_IN_SEARCH = true;

// SQLite words it "no such column" for a SELECT and "table … has no column named …" for an INSERT.
export const isMissing = (err: unknown): boolean => /no such table|no such column|has no column named/i.test(err instanceof Error ? err.message : '');

/** SQL for "the profile `p` allows search engines". Callers fall back to no filter while the column is missing (see withSearchFilter). */
export const IN_SEARCH = `NOT EXISTS (SELECT 1 FROM profile_feed_prefs sp WHERE sp.user_id = p.user_id AND sp.show_in_search = 0)`;

/** SQL for "the profile `p` allows search engines" as a 1 / 0 column to select. */
export const SEARCHABLE_COL = `(CASE WHEN ${IN_SEARCH} THEN 1 ELSE 0 END)`;

/** Runs the query with the search filter; on a database without the column yet nobody has switched it off, so it runs the plain one. */
export async function withSearchFilter<T>(run: (searchFilter: string) => Promise<T>): Promise<T> {
  try {
    return await run(`AND ${IN_SEARCH}`);
  } catch (err) {
    if (!isMissing(err)) throw err;
    return run('');
  }
}

export async function showInSearch(env: Env, userId: string): Promise<boolean> {
  try {
    const r = await env.DB.prepare('SELECT show_in_search FROM profile_feed_prefs WHERE user_id = ?1').bind(userId).first<{ show_in_search: number }>();
    return r ? r.show_in_search === 1 : DEFAULT_IN_SEARCH;
  } catch (err) {
    if (isMissing(err)) return DEFAULT_IN_SEARCH;
    throw err;
  }
}

/** False when the database has not had the migration yet (the switch then cannot be saved). */
export async function setShowInSearch(env: Env, userId: string, value: boolean): Promise<boolean> {
  try {
    await env.DB
      .prepare(`INSERT INTO profile_feed_prefs (user_id, show_in_search, updated_at) VALUES (?1, ?2, unixepoch()) ON CONFLICT(user_id) DO UPDATE SET show_in_search = ?2, updated_at = unixepoch()`)
      .bind(userId, value ? 1 : 0)
      .run();
    return true;
  } catch (err) {
    if (!isMissing(err)) throw err;
    return false;
  }
}
