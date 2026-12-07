/**
 * Hashtags, admin side (documentation/HASHTAGS.md).
 *
 * GET  /api/admin/hashtags                               how much is indexed, the tags trending now, and the blocked tags
 * PUT  /api/admin/hashtags { tag, blocked, reason? }     block a tag (it leaves trending, suggestions and its page: 404) or unblock it.
 *                                                         The posts stay on their authors' profiles.
 * POST /api/admin/hashtags { after?, limit? }            index the posts written BEFORE hashtags existed: `limit` posts (default 200, at most 500)
 *                                                         after the post id `after`. Answer: { scanned, indexed, next }; call again with
 *                                                         after = next until next is null. Safe to repeat or stop half way.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { backfill, blockedTags, indexSize, NEEDS_MIGRATION, normalizeTag, setTagBlocked, trendingTags } from '../lib/hashtags';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { isMissingTable } from '../lib/socials';

const missing = (err: unknown): Response | null => (isMissingTable(err) ? fail(503, NEEDS_MIGRATION) : null);

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  try {
    return json({ ok: true, index: await indexSize(env), trending: (await trendingTags(env, { limit: 10 })).tags, blocked: await blockedTags(env) });
  } catch (err) {
    const m = missing(err); if (m) return m;
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.blocked !== 'boolean') return fail(400, 'blocked must be true or false.');
  const tag = normalizeTag(b.tag);
  if (!tag) return fail(400, 'tag is not a hashtag.');
  const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
  try {
    await setTagBlocked(env, tag, b.blocked, reason);
  } catch (err) {
    const m = missing(err); if (m) return m;
    throw err;
  }
  await audit(env, request, b.blocked ? 'hashtag.block' : 'hashtag.unblock', tag, reason ? { reason } : undefined);
  return json({ ok: true, tag, blocked: b.blocked });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = isRecord(parsed.data) ? parsed.data : {};
  if (b.after !== undefined && b.after !== null && (typeof b.after !== 'string' || b.after.length > 64)) return fail(400, 'after must be a post id.');
  if (b.limit !== undefined && (typeof b.limit !== 'number' || !Number.isFinite(b.limit))) return fail(400, 'limit must be a number.');
  try {
    const r = await backfill(env, { after: (b.after as string | null | undefined) ?? null, limit: b.limit as number | undefined });
    await audit(env, request, 'hashtag.backfill', null, { scanned: r.scanned, indexed: r.indexed, done: r.next === null });
    return json({ ok: true, ...r });
  } catch (err) {
    const m = missing(err); if (m) return m;
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT, POST');
