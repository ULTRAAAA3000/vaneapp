/**
 * The Library: every file a person uploaded for their posts, listed so it can be reused, copied or deleted, and counted against the
 * plan's `storageMb`. Rows are written by POST /api/media/upload. Studio videos live in their own table (`videos`) and are not part of this.
 */
import type { Env } from '../../../types';
import { fail } from './http';
import { specOf } from './plans';
import { getSettings } from './settings';
import { isMissingTable } from './socials';
import { loadSubscription } from './usage';

export const MB = 1024 * 1024;
export const GRACE_SECONDS = 3 * 24 * 3600;
export const PAGE_SIZE = 60;

export interface LibraryAsset {
  id: string;
  key: string;
  url: string;
  kind: 'image' | 'video';
  name: string;
  size: number;
  width: number | null;
  height: number | null;
  contentType: string;
  createdAt: number;
  /** attached to a post that has not been sent yet, so it cannot be deleted */
  inUse: boolean;
}

interface AssetRow {
  id: string; r2_key: string; kind: 'image' | 'video'; content_type: string; size_bytes: number;
  width: number | null; height: number | null; name: string; created_at: number; thumb_key: string | null;
  seq: number;                       // the table's rowid: files stored in the same second keep their upload order
}

/** A file name that is safe to store and show: no path, no control characters, one line, at most 120 characters. */
export function cleanFileName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const base = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const name = Array.from(base.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim()).slice(0, 120).join('');
  return name || fallback;
}

/** Called after a file is stored in R2. Never throws: before schema.sql is applied the table is missing and uploads must keep working. */
export async function recordUpload(
  env: Env,
  a: { userId: string; key: string; kind: 'image' | 'video'; contentType: string; size: number; width?: number; height?: number; name: string },
): Promise<void> {
  try {
    await env.DB
      .prepare('INSERT OR IGNORE INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, width, height, name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
      .bind(crypto.randomUUID(), a.userId, a.key, a.kind, a.contentType, a.size, a.width ?? null, a.height ?? null, a.name)
      .run();
  } catch (err) {
    if (!isMissingTable(err)) console.error('library: could not record an upload', a.key, err instanceof Error ? err.message : 'unknown');
  }
}

export async function storageUsage(env: Env, userId: string): Promise<{ usedBytes: number; count: number }> {
  const r = await env.DB
    .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS bytes, COUNT(*) AS n FROM media_assets WHERE user_id = ?1')
    .bind(userId)
    .first<{ bytes: number; n: number }>();
  return { usedBytes: r?.bytes ?? 0, count: r?.n ?? 0 };
}

/**
 * The plan's storage allowance in bytes, or null when it is unlimited or the plan limits are not being enforced yet.
 * `upgrade` is true on the Free Trial: that is where "choose a plan" is an answer to a full library.
 */
export async function storageLimit(env: Env, userId: string): Promise<{ bytes: number | null; planBytes: number | null; label: string; mb: number | null; upgrade: boolean }> {
  const sub = await loadSubscription(env, userId);
  const spec = specOf(sub.plan);
  const on = (await getSettings(env)).enforce_limits;
  const upgrade = sub.plan === 'free';
  const own = await userStorageMb(env, userId);
  const mb = own ?? (typeof spec.storageMb === 'number' ? spec.storageMb : null);
  const planBytes = mb === null ? null : mb * MB;
  return planBytes !== null && on
    ? { bytes: planBytes, planBytes, label: spec.label, mb, upgrade }
    : { bytes: null, planBytes, label: spec.label, mb: null, upgrade };
}

/** The allowance an admin set for this one account (MB), or null to follow the plan. */
export async function userStorageMb(env: Env, userId: string): Promise<number | null> {
  try {
    const row = await env.DB.prepare('SELECT storage_mb FROM user_storage_limits WHERE user_id = ?1').bind(userId).first<{ storage_mb: number }>();
    return row ? row.storage_mb : null;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/**
 * What the Library shows next to the maximum: { usedBytes, count, limitBytes, enforced, upgrade, over }. `limitBytes` is what the plan (or an
 * admin, for this account) allows, shown even while limits are not enforced yet; null only when there is no limit. `over` is set while limits
 * are enforced and the account holds more than it may: { since, deadline } (unix seconds), the day the newest uploads will be removed.
 * One definition for GET /api/library/assets and /usage.
 */
export async function libraryUsage(env: Env, userId: string, now = Math.floor(Date.now() / 1000)): Promise<{ usedBytes: number; count: number; limitBytes: number | null; enforced: boolean; upgrade: boolean; over: { since: number; deadline: number } | null }> {
  const [usage, limit] = await Promise.all([storageUsage(env, userId), storageLimit(env, userId)]);
  const over = limit.bytes !== null && usage.usedBytes > limit.bytes ? await markOver(env, userId, now) : await clearOver(env, userId);
  return { usedBytes: usage.usedBytes, count: usage.count, limitBytes: limit.planBytes, enforced: limit.bytes !== null, upgrade: limit.upgrade, over: over === null ? null : { since: over, deadline: over + GRACE_SECONDS } };
}

/** The day the account went over (started now if it was not marked yet). Null when the table is not there yet: no warning, nothing is removed. */
export async function markOver(env: Env, userId: string, now: number): Promise<number | null> {
  try {
    await env.DB.prepare('INSERT OR IGNORE INTO storage_overages (user_id, since) VALUES (?1, ?2)').bind(userId, now).run();
    const r = await env.DB.prepare('SELECT since FROM storage_overages WHERE user_id = ?1').bind(userId).first<{ since: number }>();
    return r?.since ?? null;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

export async function clearOver(env: Env, userId: string): Promise<null> {
  try {
    await env.DB.prepare('DELETE FROM storage_overages WHERE user_id = ?1').bind(userId).run();
  } catch (err) {
    if (!isMissingTable(err)) throw err;
  }
  return null;
}

/**
 * After the 3 days: the newest uploads go first, until what is left fits. A file that a post waiting to be sent still points at stays
 * (the worker needs it), so the account may remain slightly over until that post is sent. Returns how many files were removed.
 */
export async function removeNewestUntilFits(env: Env, userId: string, limitBytes: number): Promise<number> {
  if (!env.MEDIA) return 0;
  const keep = await referencedKeys(env, userId);
  const { results } = await env.DB
    .prepare('SELECT id, r2_key, thumb_key, size_bytes FROM media_assets WHERE user_id = ?1 ORDER BY created_at DESC, rowid DESC')
    .bind(userId)
    .all<{ id: string; r2_key: string; thumb_key: string | null; size_bytes: number }>();
  let used = results.reduce((n, r) => n + r.size_bytes, 0);
  let removed = 0;
  for (const r of results) {
    if (used <= limitBytes) break;
    if (keep.has(r.r2_key)) continue;
    await env.MEDIA.delete(r.thumb_key ? [r.r2_key, r.thumb_key] : r.r2_key);
    await env.DB.prepare('DELETE FROM media_assets WHERE id = ?1 AND user_id = ?2').bind(r.id, userId).run();
    used -= r.size_bytes;
    removed++;
  }
  return removed;
}

/** 402 when the file does not fit in what the plan includes. Applies only while "enforce_limits" is on, like the channel limit. */
export async function checkStorageQuota(env: Env, userId: string, addBytes: number): Promise<Response | null> {
  const limit = await storageLimit(env, userId);
  if (limit.bytes === null) return null;
  let used: number;
  try {
    used = (await storageUsage(env, userId)).usedBytes;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
  return used + addBytes > limit.bytes ? doesNotFit(limit) : null;
}

const doesNotFit = (limit: { label: string; mb: number | null; upgrade: boolean }): Response =>
  fail(402, `Your ${limit.label} plan includes ${limit.mb} MB of library storage and this file does not fit. Delete files you no longer need in the Library${limit.upgrade ? ', or choose a paid plan for more room' : ''}.`);

/**
 * The check before an upload is not atomic: two uploads that start together both see the room and each fits alone. So once a file is
 * recorded, the files up to and including it (in the order they were recorded) must still fit; if they do not, this one is taken back
 * and the same 402 is answered. Of two parallel uploads only the later one can be over, so one of them always stays.
 */
export async function settleStorageQuota(env: Env, userId: string, key: string): Promise<Response | null> {
  const limit = await storageLimit(env, userId);
  if (limit.bytes === null) return null;
  let upTo: number;
  try {
    const r = await env.DB
      .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM media_assets WHERE user_id = ?1 AND rowid <= (SELECT rowid FROM media_assets WHERE user_id = ?1 AND r2_key = ?2)')
      .bind(userId, key)
      .first<{ bytes: number }>();
    upTo = r?.bytes ?? 0;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
  if (upTo <= limit.bytes) return null;
  await env.DB.prepare('DELETE FROM media_assets WHERE user_id = ?1 AND r2_key = ?2').bind(userId, key).run();
  await env.MEDIA?.delete(key).catch((err: unknown) => console.error('library: could not remove an upload that did not fit', key, err instanceof Error ? err.message : 'unknown'));
  return doesNotFit(limit);
}

const KEY_AT_END = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp|mp4|mov))(?:[?#].*)?$/;

/** R2 keys of the files that posts waiting to be sent point at. The worker downloads them at send time, so they must stay. */
export async function referencedKeys(env: Env, userId: string): Promise<Set<string>> {
  const { results } = await env.DB
    .prepare("SELECT media_keys FROM posts WHERE user_id = ?1 AND status IN ('scheduled', 'processing') AND media_keys != '[]'")
    .bind(userId)
    .all<{ media_keys: string }>();
  const keys = new Set<string>();
  for (const row of results) {
    let list: unknown;
    try { list = JSON.parse(row.media_keys); } catch { continue; }
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const m = typeof entry === 'string' ? KEY_AT_END.exec(entry) : null;
      if (m) keys.add(m[1]);
    }
  }
  return keys;
}

const OWN_MEDIA_PATH = /^\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp|mp4|mov))$/;

/**
 * True when the link is one of our own uploads (/api/media/<key>) and the file is no longer in storage, i.e. it was deleted from the
 * Library after being attached. A post created with such a link would fail when it is sent, so creation refuses it up front.
 * Any other link, or a server without storage bound, is not checked.
 */
export async function ownMediaMissing(env: Env, url: string): Promise<boolean> {
  if (!env.MEDIA) return false;
  let path: string;
  try { path = new URL(url).pathname; } catch { return false; }
  const m = OWN_MEDIA_PATH.exec(path);
  return m ? (await env.MEDIA.head(m[1])) === null : false;
}

/**
 * Is this address one of THIS owner's own Library files on this site (https://<our host>/api/media/<key>, key in their media_assets)?
 * Cowork uses it so a team member can only attach what the owner can see in their Library, not any address on the internet.
 */
export async function ownerOwnsMedia(env: Env, ownerId: string, url: string, origin: string): Promise<boolean> {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.origin !== origin || u.search || u.hash) return false;
  const m = OWN_MEDIA_PATH.exec(u.pathname);
  if (!m) return false;
  return Boolean(await env.DB.prepare('SELECT 1 AS x FROM media_assets WHERE user_id = ?1 AND r2_key = ?2').bind(ownerId, m[1]).first());
}

const CURSOR = /^(\d+)_(\d+)$/;               // '<created_at>_<rowid>' of the last file on the previous page

export async function listAssets(
  env: Env,
  userId: string,
  o: { kind?: 'image' | 'video'; q?: string; cursor?: string | null; origin: string },
): Promise<{ assets: LibraryAsset[]; nextCursor: string | null }> {
  const where = ['user_id = ?1'];
  const args: unknown[] = [userId];
  if (o.kind) { args.push(o.kind); where.push(`kind = ?${args.length}`); }
  const q = (o.q ?? '').trim().slice(0, 60);
  if (q) { args.push('%' + q.replace(/[\\%_]/g, '\\$&') + '%'); where.push(`name LIKE ?${args.length} ESCAPE '\\'`); }
  const c = o.cursor ? CURSOR.exec(o.cursor) : null;
  if (c) { args.push(Number(c[1]), Number(c[2])); where.push(`(created_at < ?${args.length - 1} OR (created_at = ?${args.length - 1} AND rowid < ?${args.length}))`); }

  const { results } = await env.DB
    .prepare(`SELECT rowid AS seq, id, r2_key, kind, content_type, size_bytes, width, height, name, created_at, thumb_key FROM media_assets WHERE ${where.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT ${PAGE_SIZE + 1}`)
    .bind(...args)
    .all<AssetRow>();

  const more = results.length > PAGE_SIZE;
  const page = more ? results.slice(0, PAGE_SIZE) : results;
  const inUse = page.length ? await referencedKeys(env, userId) : new Set<string>();
  const assets = page.map((r): LibraryAsset => ({
    id: r.id, key: r.r2_key, url: `${o.origin}/api/media/${r.r2_key}`, kind: r.kind, name: r.name, size: r.size_bytes,
    width: r.width, height: r.height, contentType: r.content_type, createdAt: r.created_at, inUse: inUse.has(r.r2_key),
  }));
  const last = page[page.length - 1];
  return { assets, nextCursor: more && last ? `${last.created_at}_${last.seq}` : null };
}

export async function getAsset(env: Env, userId: string, id: string): Promise<AssetRow | null> {
  return env.DB
    .prepare('SELECT rowid AS seq, id, r2_key, kind, content_type, size_bytes, width, height, name, created_at, thumb_key FROM media_assets WHERE id = ?1 AND user_id = ?2')
    .bind(id, userId)
    .first<AssetRow>();
}
