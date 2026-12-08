/**
 * GET /api/feed/search?q=anna — the feed's search box: authors and hashtags in one answer.
 *   q starts with @   authors only        q starts with #   hashtags only        otherwise both (see lib/feedsearch.ts)
 *   → { ok, authors: [{ handle, name, avatarUrl, verified, star }], tags: [{ tag, posts, authors }] }
 * An author's own posts are GET /api/feed?handle=, a hashtag's are GET /api/feed?tag=. No sign-in needed; the answer does not depend on who asks,
 * so it is cached for a minute. 120 questions a minute per address (typing sends one every ~150 ms).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, json, methodNotAllowed } from '../lib/http';
import { siteOrigin } from '../lib/feedapi';
import { searchFeed } from '../lib/feedsearch';
import { bump, clientIp, retryAfter } from '../lib/throttle';

const PER_IP_PER_MINUTE = 120;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const key = `feedsearch:ip:${clientIp(request)}`;
  const wait = await retryAfter(env, key, PER_IP_PER_MINUTE);
  if (wait) return fail(429, 'Too many searches. Please slow down.', { 'Retry-After': String(wait) });
  await bump(env, key, 60);

  try {
    const found = await searchFeed(env, new URL(request.url).searchParams.get('q'), siteOrigin(request));
    return json({ ok: true, ...found }, 200, { 'Cache-Control': 'public, max-age=60' });
  } catch {
    return fail(500, 'Could not search right now.');
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
