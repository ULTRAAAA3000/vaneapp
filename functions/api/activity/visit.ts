/**
 * POST /api/activity/visit { handle } — a signed-in author opened vaneapp.dev/@handle (follow.js on the public page sends it, because the
 * page itself is cached and sees nobody). → { ok, recorded }. It never fails the page: whatever is not recorded just answers recorded: false.
 *   - not recorded: your own page, no live profile of your own, your visits switched off, either of you blocked the other, a visit of yours
 *     in the last 30 minutes, or more than VISITS_PER_HOUR opened in an hour (a script walking through profiles).
 *   - 404 for a page that is not public. The rules are in lib/chatactivity.ts.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { recordVisit, VISITS_PER_HOUR } from '../lib/chatactivity';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { getOwnProfile, getProfileByHandle, HANDLE_RE, isPublishable, normalizeHandle } from '../lib/profiles';
import { isMissingTable } from '../lib/socials';
import { bump, retryAfter } from '../lib/throttle';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  const handle = normalizeHandle(typeof b.handle === 'string' ? b.handle : '');
  const target = HANDLE_RE.test(handle) ? await getProfileByHandle(env, handle) : null;
  if (!target || !(await isPublishable(env, target))) return fail(404, 'No such profile.');
  if (target.user_id === auth.userId) return json({ ok: true, recorded: false });
  try {
    const own = await getOwnProfile(env, auth.userId);
    if (!own || !(await isPublishable(env, own))) return json({ ok: true, recorded: false });   // nobody could open an entry without a live page
    const key = `visit:${auth.userId}`;
    if (await retryAfter(env, key, VISITS_PER_HOUR)) return json({ ok: true, recorded: false });
    await bump(env, key, 3600);
    return json({ ok: true, recorded: await recordVisit(env, auth.userId, target.user_id) });
  } catch (err) {
    if (isMissingTable(err)) return json({ ok: true, recorded: false });   // not migrated yet: the public page must not notice
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
