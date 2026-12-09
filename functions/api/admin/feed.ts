/**
 * The feed, admin side (/admin → Feed; documentation/ADMIN_FEED.md).
 *
 * GET /api/admin/feed?q=&filter=all|reported|quiet&page=1
 *   → { ok, posts: [...], total, page, pageSize, totals }  every post that people can see in the feed right now, newest first, 25 per page,
 *     with its real likes, comments, reposts and open reports. `q` finds text, an author's @handle or name, or a `#tag`. `totals` is for the
 *     whole feed whatever the search says. Read only: a post is taken down with PUT /api/admin/post-reports (which tells the author why).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireAdmin } from '../lib/admin';
import { adminFeed, FEED_FILTERS, MAX_FEED_QUERY, NEEDS_MIGRATION, type FeedFilter } from '../lib/adminfeed';
import { fail, json, methodNotAllowed } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const filter = (url.searchParams.get('filter') ?? 'all') as FeedFilter;
  try {
    const feed = await adminFeed(env, {
      q: (url.searchParams.get('q') ?? '').slice(0, MAX_FEED_QUERY),
      filter: FEED_FILTERS.includes(filter) ? filter : 'all',
      page: Number(url.searchParams.get('page')) || 1,
    });
    if (!feed) return fail(503, NEEDS_MIGRATION);
    return json({ ok: true, ...feed });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
