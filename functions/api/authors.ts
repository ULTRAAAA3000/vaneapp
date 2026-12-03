/**
 * GET /api/authors?filter=recommended|new|<topic id>&q=&page=1   — the public Authors page.
 *   → { ok, filter, q, page, hasMore, authors: [{ handle, name, bio, avatarUrl, verified, star }], topics: [{ id, label, count }], week }
 *     week = the "Author of the week" card (same fields) when the admin switched it on and picked a live author; only on the first page and without a search, else null
 *
 * Open to everybody. If the visitor is signed in, the topics they picked after sign-up shape the "recommended" order, and their own profile is
 * left out of the recommended and topic lists, of the topic counts and of the author-of-the-week block (it stays in "new" and in a search). Nothing here
 * says which authors were pinned by hand. Answers are never cached by the browser because the order depends on who is asking.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { type AuthorCard, filterKey, listAuthors, parseFilter, topicsInUse } from './lib/authors';
import { currentAuthorOfWeek } from './lib/authorweek';
import { fail, json, methodNotAllowed } from './lib/http';
import { getInterests } from './lib/interests';
import { readSessionToken, userIdFromSession } from './lib/session';
import { isMissingTable } from './lib/socials';
import { bump, clientIp, retryAfter } from './lib/throttle';

const PER_IP_PER_MINUTE = 60;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const key = `authors:ip:${clientIp(request)}`;
  const wait = await retryAfter(env, key, PER_IP_PER_MINUTE);
  if (wait) return fail(429, 'Too many requests. Please slow down.', { 'Retry-After': String(wait) });
  await bump(env, key, 60);

  const url = new URL(request.url);
  const filter = parseFilter(url.searchParams.get('filter'));
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60);
  const page = Math.floor(Number(url.searchParams.get('page'))) || 1;

  try {
    // the viewer is optional: a signed-out visitor, or one who skipped the question, gets the pinned authors first, any topic
    let viewerTopics: string[] = [];
    const token = readSessionToken(request);
    const userId = token ? await userIdFromSession(env, token) : null;
    if (userId) viewerTopics = (await getInterests(env, userId)).topics;

    const [list, topics, week] = await Promise.all([
      listAuthors(env, { filter, q, page, viewerTopics, viewerId: userId }),
      topicsInUse(env, userId),
      page === 1 && !q ? currentAuthorOfWeek(env, userId) : Promise.resolve(null),
    ]);
    const card = (a: AuthorCard) => ({ handle: a.handle, name: a.name, bio: a.bio, avatarUrl: a.avatarKey ? `/api/media/${a.avatarKey}` : null, verified: a.verified, star: a.star });
    return json({
      ok: true,
      filter: filterKey(filter),
      q,
      page,
      hasMore: list.hasMore,
      authors: list.authors.map(card),
      topics,
      week: week ? card(week) : null,
    }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, 'The Authors page is not ready yet. Run: npm run db:migrate:authors');
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
