/**
 * GET /api/tags/trending?limit=10 — what people are tagging now (documentation/HASHTAGS.md): the tags with the most different authors in the
 * last day, widening to a week and then a month while there are fewer than three. No sign-in needed; the answer is the same for everybody, so it is
 * cached for a minute. → { ok, tags: [{ tag, posts, authors }], windowHours }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, json, methodNotAllowed } from '../lib/http';
import { isMissingTable } from '../lib/socials';
import { trendingTags } from '../lib/hashtags';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const limit = Number(new URL(request.url).searchParams.get('limit'));
  try {
    const r = await trendingTags(env, { limit: Number.isFinite(limit) && limit > 0 ? limit : 10 });
    return json({ ok: true, ...r }, 200, { 'Cache-Control': 'public, max-age=60' });
  } catch (err) {
    // a database without the tables yet: no tags, not an error (the feed keeps working)
    if (isMissingTable(err)) return json({ ok: true, tags: [], windowHours: 24 }, 200, { 'Cache-Control': 'no-store' });
    return fail(500, 'Could not load the trending tags.');
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
