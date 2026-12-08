/**
 * GET /api/tags/search?q=va — tags that start with what was typed, the most used first (the composer's and the feed search box's suggestions).
 * `q` may start with '#'. No sign-in needed; cached for a minute. → { ok, tags: [{ tag, posts, authors }] }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, json, methodNotAllowed } from '../lib/http';
import { isMissingTable } from '../lib/socials';
import { searchTags } from '../lib/hashtags';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  try {
    return json({ ok: true, tags: await searchTags(env, q) }, 200, { 'Cache-Control': 'public, max-age=60' });
  } catch (err) {
    if (isMissingTable(err)) return json({ ok: true, tags: [] }, 200, { 'Cache-Control': 'no-store' });
    return fail(500, 'Could not search the tags.');
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
