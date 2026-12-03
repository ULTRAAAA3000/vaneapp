/**
 * POST /api/profile/like   { postId, liked: true|false }   (sign-in required)
 * Likes (or takes back a like on) a post of a public profile. Answer: { ok, liked, count }.
 * Only a post that is public right now can be liked; taking a like back always works.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { featureMissing, setLike } from '../lib/profileposts';
import { bump, retryAfter } from '../lib/throttle';

const MAX_PER_WINDOW = 240;       // likes and un-likes
const WINDOW_SECONDS = 600;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.postId !== 'string' || !UUID_RE.test(b.postId) || typeof b.liked !== 'boolean') return fail(400, 'Send { postId, liked }.');

  const key = `like:${auth.userId}`;
  const wait = await retryAfter(env, key, MAX_PER_WINDOW);
  if (wait) return failCode(429, 'slow_down', `Too many likes in a short time. Try again in ${Math.ceil(wait / 60)} min.`);
  await bump(env, key, WINDOW_SECONDS);

  try {
    const r = await setLike(env, auth.userId, b.postId, b.liked);
    return r.ok ? json({ ok: true, liked: r.liked, count: r.count }) : fail(r.status, r.error);
  } catch (err) {
    if (featureMissing(err)) return failCode(503, 'migration_needed', 'Likes are not switched on yet: run `npm run db:migrate:profile-posts` once.');
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
