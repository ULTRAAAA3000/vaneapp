/**
 * The Activity tab of the chat (the /messages page). The rules are in lib/chatactivity.ts.
 *
 * GET /api/activity?filter=all|visits|follows|likes&cursor=   one page (30) of who followed, liked, commented, reposted or visited, newest
 *                                                              first (comments and reposts only ever show under "all", there is no filter
 *                                                              of their own for them yet):
 *                                                              { ok, items, more, cursor, seenAt, visits: { on, gapDays } }
 *                                                              `seenAt` is when Activity was last opened: entries after it are new.
 * PUT /api/activity { showMyVisits?: boolean, visitGapDays?: number }
 *                                                              showMyVisits: the switch for profile visits (yours are shown to others only when it is on,
 *                                                              and you see theirs only then).
 *                                                              visitGapDays: how often the same visitor is announced to you: 0 = every visit,
 *                                                              1..30 = at most once in that many days (3 is the default), -1 = never. → { ok, visits: { on, gapDays } }
 *
 * Signed-in users. A database without the tables yet answers 503 with the command to run.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { getState, isFilter, isGapDays, listActivity, NEEDS_ALERTS_MIGRATION, NEEDS_MIGRATION, setShowMyVisits, setVisitGapDays } from '../lib/chatactivity';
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
    return json({ ok: true, ...page, seenAt: state.seenAt, visits: { on: state.showMyVisits, gapDays: state.visitGapDays } });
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
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  const hasOn = b.showMyVisits !== undefined, hasGap = b.visitGapDays !== undefined;
  if (!hasOn && !hasGap) return fail(400, 'Send showMyVisits (true or false) or visitGapDays (-1 for never, 0 for every visit, or 1 to 30 days).');
  if (hasOn && typeof b.showMyVisits !== 'boolean') return fail(400, 'showMyVisits must be true or false.');
  if (hasGap && !isGapDays(b.visitGapDays)) return fail(400, 'visitGapDays must be -1 (never), 0 (every visit) or a whole number of days from 1 to 30.');
  let step: 'visits' | 'alerts' = 'visits';
  try {
    if (hasOn) await setShowMyVisits(env, auth.userId, b.showMyVisits as boolean);
    step = 'alerts';
    if (hasGap) await setVisitGapDays(env, auth.userId, b.visitGapDays as number);
    const state = await getState(env, auth.userId);
    return json({ ok: true, visits: { on: state.showMyVisits, gapDays: state.visitGapDays } });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, step === 'alerts' ? NEEDS_ALERTS_MIGRATION : NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
