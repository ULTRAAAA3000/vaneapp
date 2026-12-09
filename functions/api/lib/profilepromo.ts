/**
 * What the admin decided about a public profile (admin → Profiles): the check mark, hiding it for moderation, pinning it to the
 * first places and a private note. Written only from /api/admin/profiles. A profile without a row is a plain one.
 * Nothing here is ever shown to the public as "pinned by hand": the lists simply put pinned authors first.
 */
import type { Env } from '../../../types';
import { isMissingTable } from './socials';

export const MAX_NOTE = 500;
export const MAX_PIN_DAYS = 3650;
export const MAX_PIN_RANK = 999;

export interface PromoRow {
  user_id: string;
  verified: number;
  hidden: number;
  pinned: number;
  pin_rank: number;
  pin_until: number | null;
  note: string;
}

/** SQL for "the profile `p` is not hidden by the admin". Callers fall back to no filter while the table is missing (see withHiddenFilter). */
export const NOT_HIDDEN = `NOT EXISTS (SELECT 1 FROM profile_promos h WHERE h.user_id = p.user_id AND h.hidden = 1)`;

/** Runs the query with the hidden filter; on a database that has no profile_promos yet it runs the plain one, so public pages keep working. */
export async function withHiddenFilter<T>(run: (hiddenFilter: string) => Promise<T>): Promise<T> {
  try {
    return await run(`AND ${NOT_HIDDEN}`);
  } catch (err) {
    if (!isMissingTable(err)) throw err;
    return run('');
  }
}

/** A pin counts while it is switched on and has not run out. */
export const pinActive = (r: Pick<PromoRow, 'pinned' | 'pin_until'>, now: number = Math.floor(Date.now() / 1000)): boolean =>
  r.pinned === 1 && (r.pin_until === null || r.pin_until > now);

export async function getPromo(env: Env, userId: string): Promise<PromoRow | null> {
  try {
    return await env.DB.prepare('SELECT * FROM profile_promos WHERE user_id = ?1').bind(userId).first<PromoRow>();
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/**
 * Which of these handles belong to authors with the check mark (`verified`, given by hand in the admin). One query for a whole page of posts,
 * so the feed can show the mark next to each author's name. A database that has no profile_promos yet has nobody verified.
 */
export async function verifiedHandles(env: Env, handles: string[]): Promise<Set<string>> {
  const unique = [...new Set(handles)];
  if (!unique.length) return new Set();
  try {
    const { results } = await env.DB
      .prepare(`SELECT p.handle FROM profiles p JOIN profile_promos v ON v.user_id = p.user_id WHERE v.verified = 1 AND p.handle IN (${unique.map(() => '?').join(',')})`)
      .bind(...unique)
      .all<{ handle: string }>();
    return new Set(results.map((r) => r.handle));
  } catch (err) {
    if (isMissingTable(err)) return new Set();
    throw err;
  }
}

export interface PromoPatch {
  verified?: boolean;
  hidden?: boolean;
  note?: string;
  pinned?: boolean;
  /** how long the pin lasts from now, in days; null = no end. Only read together with pinned: true */
  pinDays?: number | null;
  pinRank?: number;
  /** in the promotion program = the small star on the Authors page */
  participant?: boolean;
}

/** The admin's request, checked field by field; only what was sent is changed. */
export function parsePromoPatch(b: Record<string, unknown>): { ok: true; patch: PromoPatch } | { ok: false; error: string } {
  const patch: PromoPatch = {};
  if (b.verified !== undefined) {
    if (typeof b.verified !== 'boolean') return { ok: false, error: 'verified must be true or false.' };
    patch.verified = b.verified;
  }
  if (b.hidden !== undefined) {
    if (typeof b.hidden !== 'boolean') return { ok: false, error: 'hidden must be true or false.' };
    patch.hidden = b.hidden;
  }
  if (b.participant !== undefined) {
    if (typeof b.participant !== 'boolean') return { ok: false, error: 'participant must be true or false.' };
    patch.participant = b.participant;
  }
  if (b.note !== undefined) {
    if (typeof b.note !== 'string') return { ok: false, error: 'note must be text.' };
    patch.note = b.note.trim().slice(0, MAX_NOTE);
  }
  if (b.pinned !== undefined) {
    if (typeof b.pinned !== 'boolean') return { ok: false, error: 'pinned must be true or false.' };
    patch.pinned = b.pinned;
  }
  if (b.pinDays !== undefined) {
    if (b.pinDays !== null && !(Number.isInteger(b.pinDays) && (b.pinDays as number) >= 1 && (b.pinDays as number) <= MAX_PIN_DAYS)) {
      return { ok: false, error: `pinDays is 1 to ${MAX_PIN_DAYS}, or null for no end.` };
    }
    patch.pinDays = b.pinDays as number | null;
  }
  if (b.pinRank !== undefined) {
    if (!Number.isInteger(b.pinRank) || (b.pinRank as number) < 0 || (b.pinRank as number) > MAX_PIN_RANK) return { ok: false, error: `pinRank is 0 to ${MAX_PIN_RANK}.` };
    patch.pinRank = b.pinRank as number;
  }
  if (!Object.keys(patch).length) return { ok: false, error: 'Send verified, hidden, participant, pinned, pinDays, pinRank and / or note.' };
  return { ok: true, patch };
}

/** Creates the row if the profile has none yet, then changes only what the patch carries. Taking a pin off also clears its end date. The program flag is its own row in program_members. */
export async function setPromo(env: Env, userId: string, patch: PromoPatch): Promise<PromoRow> {
  if (patch.participant === true) await env.DB.prepare('INSERT OR IGNORE INTO program_members (user_id) VALUES (?1)').bind(userId).run();
  if (patch.participant === false) await env.DB.prepare('DELETE FROM program_members WHERE user_id = ?1').bind(userId).run();
  await env.DB.prepare('INSERT OR IGNORE INTO profile_promos (user_id) VALUES (?1)').bind(userId).run();
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown): void => { sets.push(`${col} = ?${vals.length + 2}`); vals.push(v); };
  if (patch.verified !== undefined) set('verified', patch.verified ? 1 : 0);
  if (patch.hidden !== undefined) set('hidden', patch.hidden ? 1 : 0);
  if (patch.note !== undefined) set('note', patch.note);
  if (patch.pinRank !== undefined) set('pin_rank', patch.pinRank);
  if (patch.pinned === false) {
    set('pinned', 0);
    sets.push('pin_until = NULL');
  } else if (patch.pinned === true) {
    set('pinned', 1);
    if (patch.pinDays === undefined || patch.pinDays === null) sets.push('pin_until = NULL');
    else set('pin_until', Math.floor(Date.now() / 1000) + patch.pinDays * 86400);
  }
  if (sets.length) await env.DB.prepare(`UPDATE profile_promos SET ${sets.join(', ')}, updated_at = unixepoch() WHERE user_id = ?1`).bind(userId, ...vals).run();
  return (await getPromo(env, userId)) as PromoRow;
}
