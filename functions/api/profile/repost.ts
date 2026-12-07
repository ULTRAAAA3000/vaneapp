/**
 * POST /api/profile/repost   { postId, reposted: true|false }   (sign-in required)
 * Reposts (or takes back a repost of) a post of a public profile: it then shows on the reposter's own page too. Answer: { ok, reposted, count }.
 * Only a post that is public right now can be reposted; taking a repost back always works.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { setRepost } from '../lib/profileposts';
import { bump, retryAfter } from '../lib/throttle';

const MAX_PER_WINDOW = 240;       // reposts and un-reposts
const WINDOW_SECONDS = 600;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.postId !== 'string' || !UUID_RE.test(b.postId) || typeof b.reposted !== 'boolean') return fail(400, 'Send { postId, reposted }.');

  const key = `repost:${auth.userId}`;
  const wait = await retryAfter(env, key, MAX_PER_WINDOW);
  if (wait) return failCode(429, 'slow_down', `Too many reposts in a short time. Try again in ${Math.ceil(wait / 60)} min.`);
  await bump(env, key, WINDOW_SECONDS);

  const r = await setRepost(env, auth.userId, b.postId, b.reposted);
  return r.ok ? json({ ok: true, reposted: r.reposted, count: r.count }) : failCode(r.status, r.status === 503 ? 'migration_needed' : 'not_found', r.error);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
