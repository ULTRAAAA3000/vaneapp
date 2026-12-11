/**
 * POST /api/feed/report-user  { handle, reason, details? }   (sign-in required)   → 200 { ok: true }
 *
 * Reports a person from the feed (the same reports the site's /report page writes: table profile_reports, the admin sees them in /admin → Reports,
 * and can dismiss, warn, ban or hide the profile). The feed app has no way to open that page, and a signed-in person needs no human check.
 * Not your own page; one report per person per profile per day (a second one answers "ok" and stores nothing); 20 an hour. The reasons are
 * REPORT_REASONS of lib/applications.ts.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { clean, MAX_REPORT_DETAILS, REPORT_REASONS } from '../lib/applications';
import { requireUser } from '../lib/auth';
import { ipHash } from '../lib/guard';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { getProfileByHandle, HANDLE_RE } from '../lib/profiles';
import { isMissingTable } from '../lib/socials';
import { bump, clientIp, retryAfter } from '../lib/throttle';

const PER_HOUR = 20;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  const handle = typeof b.handle === 'string' ? b.handle.trim().replace(/^@/, '').toLowerCase() : '';
  if (!HANDLE_RE.test(handle)) return fail(400, 'Send { handle, reason }.');
  const reason = typeof b.reason === 'string' && Object.prototype.hasOwnProperty.call(REPORT_REASONS, b.reason) ? b.reason : '';
  if (!reason) return fail(400, 'Choose what is wrong with the profile.');

  const key = `userreport:${auth.userId}`;
  if (await retryAfter(env, key, PER_HOUR)) return failCode(429, 'slow_down', 'Too many reports in a short time. Please try again later.');
  await bump(env, key, 3600);

  const profile = await getProfileByHandle(env, handle);
  if (!profile) return fail(404, 'That profile does not exist.');
  if (profile.user_id === auth.userId) return fail(400, 'This is your own page.');

  const onceKey = `userreport:once:${auth.userId}:${profile.user_id}`;
  if (await retryAfter(env, onceKey, 1)) return json({ ok: true });
  await bump(env, onceKey, 86_400);

  try {
    await env.DB
      .prepare('INSERT INTO profile_reports (id, profile_user_id, reason, details, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(crypto.randomUUID(), profile.user_id, reason, clean(b.details, MAX_REPORT_DETAILS), await ipHash(env, clientIp(request)))
      .run();
  } catch (err) {
    if (isMissingTable(err)) return fail(503, 'Reports are not available yet.');
    throw err;
  }
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
