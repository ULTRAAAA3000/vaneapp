/**
 * "Author of the week" on the Authors page. The admin switches it on or off and picks the author by hand (admin → Profiles); nothing rotates by
 * itself. It is kept as one row in the `settings` table (key author_of_week), so it needs no migration. Off by default: the plan is to
 * switch it on when there are around 10 to 12 live authors.
 * An author who is hidden, switched off or has no connected channel is not shown even if still picked.
 */
import type { Env } from '../../../types';
import { type AuthorCard, cardOf } from './authors';

const KEY = 'author_of_week';

export interface AuthorWeek { enabled: boolean; userId: string | null; since: number | null }

const OFF: AuthorWeek = { enabled: false, userId: null, since: null };

export async function getAuthorWeek(env: Env): Promise<AuthorWeek> {
  try {
    const r = await env.DB.prepare('SELECT value FROM settings WHERE key = ?1').bind(KEY).first<{ value: string }>();
    if (!r) return OFF;
    const v = JSON.parse(r.value) as Partial<AuthorWeek>;
    return {
      enabled: v.enabled === true,
      userId: typeof v.userId === 'string' ? v.userId : null,
      since: typeof v.since === 'number' ? v.since : null,
    };
  } catch {
    return OFF;   // no table yet, or a damaged value: the feature stays off
  }
}

/** Changes only what is sent. Picking another author restarts "since"; null clears the pick. */
export async function saveAuthorWeek(env: Env, patch: { enabled?: boolean; userId?: string | null }): Promise<AuthorWeek> {
  const now = await getAuthorWeek(env);
  const next: AuthorWeek = { ...now };
  if (patch.enabled !== undefined) next.enabled = patch.enabled;
  if (patch.userId !== undefined) {
    if (patch.userId !== now.userId) next.since = patch.userId ? Math.floor(Date.now() / 1000) : null;
    next.userId = patch.userId;
  }
  await env.DB
    .prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, unixepoch()) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(KEY, JSON.stringify(next))
    .run();
  return next;
}

/** The card to show at the top of the Authors page, or null (feature off, nobody picked, the picked author is not live, or the viewer is that author). */
export async function currentAuthorOfWeek(env: Env, exceptUserId?: string | null): Promise<AuthorCard | null> {
  const w = await getAuthorWeek(env);
  if (!w.enabled || !w.userId) return null;
  if (exceptUserId && w.userId === exceptUserId) return null;   // the author of the week does not see themselves recommended
  return cardOf(env, w.userId);
}
