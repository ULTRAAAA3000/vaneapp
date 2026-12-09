/**
 * GET /api/activity/new?since=<unix seconds> — what happened to you after `since`, for the toasts of the feed: who followed, liked,
 * commented on or reposted (visits are not toasts, they stay in Activity). The rules are in lib/chatactivity.ts (listSince).
 * → { ok, items (newest first, each with `key`), now }
 * Without `since` (the first call of a page) nothing is returned, only `now`: the page starts listening from there, so opening the feed
 * never brings up old news. `now` is the server's clock: the page sends it back as the next `since`, so its own clock never matters.
 * Signed-in users. A database without the tables yet answers 503 with the command to run.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { getState, listSince, NEEDS_MIGRATION } from '../lib/chatactivity';
import { fail, json, methodNotAllowed } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const now = Math.floor(Date.now() / 1000);
  const raw = new URL(request.url).searchParams.get('since');
  if (raw === null || raw === '') return json({ ok: true, items: [], now });
  const since = Number(raw);
  if (!Number.isInteger(since) || since < 0 || since > now + 60) return fail(400, 'since must be a unix time in seconds.');
  try {
    const items = await listSince(env, auth.userId, since, await getState(env, auth.userId));
    return json({ ok: true, items, now });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
