/**
 * The Activity tab of the chat (the /messages page). The rules are in lib/chatactivity.ts.
 *
 * GET /api/activity?filter=all|visits|follows|likes&cursor=   one page (30) of who followed, liked or visited, newest first:
 *                                                              { ok, items, more, cursor, seenAt, visits: { on } }
 *                                                              `seenAt` is when Activity was last opened: entries after it are new.
 * PUT /api/activity { showMyVisits: boolean }                 the switch for profile visits (yours are shown to others only when it is on, and
 *                                                              you see theirs only then) → { ok, visits: { on } }
 *
 * Signed-in users. A database without the tables yet answers 503 with the command to run.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { getState, isFilter, listActivity, NEEDS_MIGRATION, setShowMyVisits } from '../lib/chatactivity';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const filter = q.get('filter') ?? 'all';
  if (!isFilter(filter)) return failCode(400, 'bad_filter', 'filter must be all, visits, follows or likes.');
  try {
    const state = await getState(env, auth.userId);
    const page = await listActivity(env, auth.userId, filter, q.get('cursor'), state);
    return json({ ok: true, ...page, seenAt: state.seenAt, visits: { on: state.showMyVisits } });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.showMyVisits !== 'boolean') return fail(400, 'showMyVisits must be true or false.');
  try {
    await setShowMyVisits(env, auth.userId, b.showMyVisits);
    return json({ ok: true, visits: { on: b.showMyVisits } });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
