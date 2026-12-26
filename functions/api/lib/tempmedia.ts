/**
 * Videos that are sent once and not kept. A video attached in the editor never shows up in the Library and does not use its storage: the
 * file waits in R2 until every post that carries it has gone out, and is then removed (the cron calls purgeTempMedia every 10 minutes).
 *
 *   still scheduled or being sent            stays
 *   every post finished                      removed an hour later (a network may still be fetching it by its link)
 *   in a saved draft                         stays for up to 7 days
 *   never used                               removed after a day
 */
import type { Env } from '../../../types';
import { isMissingTable } from './socials';

/** How much one person may have waiting at once. */
export const TEMP_MAX_BYTES = 300 * 1024 * 1024;
export const AFTER_SENT_SECONDS = 3600;
export const UNUSED_SECONDS = 24 * 3600;
export const DRAFT_SECONDS = 7 * 24 * 3600;

/** 'missing' = the database does not have the table yet (migration 0055): the caller then keeps the file in the Library, as before. */
export async function tempRoom(env: Env, userId: string, addBytes: number): Promise<'ok' | 'full' | 'missing'> {
  try {
    const r = await env.DB.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM temp_media WHERE user_id = ?1').bind(userId).first<{ bytes: number }>();
    return (r?.bytes ?? 0) + addBytes > TEMP_MAX_BYTES ? 'full' : 'ok';
  } catch (err) {
    if (isMissingTable(err)) return 'missing';
    throw err;
  }
}

/** Written BEFORE the file is stored, so a file can never be left behind without a row that will remove it. */
export async function recordTemp(env: Env, userId: string, key: string, size: number): Promise<void> {
  await env.DB.prepare('INSERT INTO temp_media (r2_key, user_id, size_bytes) VALUES (?1, ?2, ?3)').bind(key, userId, size).run();
}

export async function purgeTempMedia(env: Pick<Env, 'DB' | 'MEDIA'>, now: number, limit = 100): Promise<number> {
  if (!env.MEDIA) return 0;
  let rows: { r2_key: string; created_at: number; open: number; last: number | null; page: number; draft: number }[];
  try {
    // `open`: posts not sent yet; `page`: a post on the author's own Vane page, which plays the file from here; `last`: when the last one finished
    rows = (await env.DB
      .prepare(
        `SELECT t.r2_key, t.created_at,
                (SELECT COUNT(*) FROM posts p WHERE p.user_id = t.user_id AND p.media_keys LIKE '%' || t.r2_key || '%' AND p.status IN ('draft', 'scheduled', 'processing')) AS open,
                (SELECT MAX(p.updated_at) FROM posts p WHERE p.user_id = t.user_id AND p.media_keys LIKE '%' || t.r2_key || '%') AS last,
                (SELECT COUNT(*) FROM posts p JOIN channels c ON c.id = p.channel_id WHERE p.user_id = t.user_id AND c.type = 'vane' AND p.status = 'sent' AND p.media_keys LIKE '%' || t.r2_key || '%') AS page,
                (SELECT COUNT(*) FROM post_drafts d WHERE d.user_id = t.user_id AND d.media LIKE '%' || t.r2_key || '%') AS draft
           FROM temp_media t WHERE t.created_at <= ?1 ORDER BY t.created_at`,
      )
      .bind(now - AFTER_SENT_SECONDS)
      .all<(typeof rows)[number]>()).results;
  } catch (err) {
    if (isMissingTable(err)) return 0;
    throw err;
  }
  let removed = 0;
  for (const r of rows) {
    if (removed >= limit) break;
    if (r.open || r.page) continue;
    if (r.draft && now - r.created_at < DRAFT_SECONDS) continue;
    if (now - (r.last ?? r.created_at) < (r.last === null ? UNUSED_SECONDS : AFTER_SENT_SECONDS)) continue;
    await env.MEDIA.delete(r.r2_key);
    await env.DB.prepare('DELETE FROM temp_media WHERE r2_key = ?1').bind(r.r2_key).run();
    removed++;
  }
  return removed;
}
