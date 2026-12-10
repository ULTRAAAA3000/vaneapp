/**
 * Blocking a person from the feed (the same block list as the chat: chat_blocks, lib/chat.ts `setBlocked`).
 *
 * GET /api/blocks                      the people you blocked: { blocked: [{ handle, name }] }
 * GET /api/blocks?handle=anna          { self, blocked } for the button on an author's page
 * PUT /api/blocks { handle, block }    block (true) or unblock (false)
 *
 * Blocking means: their posts and comments are no longer shown to you, they cannot see, like, repost or comment under your posts, nobody can
 * write to anyone in the chat, and the follow between you ends in both directions. They are not told. Sign-in needed.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { setBlocked } from '../lib/chat';
import { getProfileByHandle, HANDLE_RE, normalizeHandle } from '../lib/profiles';
import { isMissingTable } from '../lib/socials';
import { bump, retryAfter } from '../lib/throttle';

const MAX_PER_HOUR = 60;
const NEEDS_MIGRATION = 'Blocking is not set up yet. Run: npm run db:migrate:messages';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const raw = new URL(request.url).searchParams.get('handle');
  try {
    if (raw === null) {
      const { results } = await env.DB
        .prepare('SELECT p.handle, p.name FROM chat_blocks b JOIN profiles p ON p.user_id = b.blocked_id WHERE b.blocker_id = ?1 ORDER BY b.created_at DESC, p.handle LIMIT 500')
        .bind(auth.userId)
        .all<{ handle: string; name: string | null }>();
      return json({ ok: true, blocked: results.map((r) => ({ handle: r.handle, name: r.name || r.handle })) }, 200, { 'Cache-Control': 'no-store' });
    }
    const handle = normalizeHandle(raw);
    const target = HANDLE_RE.test(handle) ? await getProfileByHandle(env, handle) : null;
    if (!target) return fail(404, 'No such profile.');
    const row = target.user_id === auth.userId ? null : await env.DB
      .prepare('SELECT 1 AS x FROM chat_blocks WHERE blocker_id = ?1 AND blocked_id = ?2')
      .bind(auth.userId, target.user_id)
      .first();
    return json({ ok: true, self: target.user_id === auth.userId, blocked: !!row }, 200, { 'Cache-Control': 'no-store' });
  } catch (err) {
    if (isMissingTable(err)) return raw === null ? json({ ok: true, blocked: [] }) : json({ ok: true, self: false, blocked: false });
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  if (typeof b.block !== 'boolean') return fail(400, 'Send block: true or false.');

  const handle = normalizeHandle(typeof b.handle === 'string' ? b.handle : '');
  const target = HANDLE_RE.test(handle) ? await getProfileByHandle(env, handle) : null;
  if (!target) return fail(404, 'No such profile.');
  if (target.user_id === auth.userId) return failCode(400, 'self', 'You cannot block yourself.');

  const key = `block:${auth.userId}`;
  const wait = await retryAfter(env, key, MAX_PER_HOUR);
  if (wait) return failCode(429, 'rate_limited', 'Too many changes in a short time. Please try again later.', {}, { 'Retry-After': String(wait) });

  try {
    await setBlocked(env, auth.userId, target.user_id, b.block);
    if (b.block) {   // a block ends the follow between the two, both ways (a database without follows has nothing to end)
      try {
        await env.DB
          .prepare('DELETE FROM profile_follows WHERE (follower_id = ?1 AND followee_id = ?2) OR (follower_id = ?2 AND followee_id = ?1)')
          .bind(auth.userId, target.user_id)
          .run();
      } catch (err) {
        if (!isMissingTable(err)) throw err;
      }
    }
    await bump(env, key, 3600);
    return json({ ok: true, blocked: b.block });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
