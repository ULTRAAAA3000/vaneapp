/**
 * POST /api/report  { handle, reason, details?, turnstileToken?, website? }   (the page /report?h=handle, linked from every public profile)
 *   → 200 { ok: true }
 *
 * Anybody can report a public profile, signed in or not. The admin sees the reports in admin → Reports and can dismiss them, warn, ban or hide the profile (lib/accountmoderation.ts).
 * Protection: the human check when Turnstile is on, a hidden field bots fill, a limit per address, and one report per address per profile
 * per day (a second one answers "ok" and stores nothing). The address is kept only as a hash.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { clean, MAX_REPORT_DETAILS, REPORT_REASONS } from './lib/applications';
import { guard, ipHash } from './lib/guard';
import { crossOriginViolation, fail, isRecord, json, methodNotAllowed, readJson } from './lib/http';
import { getProfileByHandle, HANDLE_RE } from './lib/profiles';
import { isMissingTable } from './lib/socials';
import { bump, clientIp, retryAfter } from './lib/throttle';
import { requireHuman } from './lib/turnstile';

const PER_IP_PER_HOUR = 10;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const xo = crossOriginViolation(request);
  if (xo) return xo;
  const blocked = await guard(env, request, 'api');
  if (blocked) return blocked;

  const ip = clientIp(request);
  const ipKey = `report:ip:${ip}`;
  const wait = await retryAfter(env, ipKey, PER_IP_PER_HOUR);
  if (wait) return fail(429, 'Too many reports from your network. Please try again later.', { 'Retry-After': String(wait) });

  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  await bump(env, ipKey, 3600);
  if (typeof b.website === 'string' && b.website.trim() !== '') return json({ ok: true });   // a bot filled the hidden field: pretend it worked

  const human = await requireHuman(env, request, b.turnstileToken);
  if (human) return human;

  const handle = typeof b.handle === 'string' ? b.handle.trim().toLowerCase() : '';
  if (!HANDLE_RE.test(handle)) return fail(400, 'Open this page from a profile.');
  const reason = typeof b.reason === 'string' && b.reason in REPORT_REASONS ? b.reason : '';
  if (!reason) return fail(400, 'Choose what is wrong with the profile.');
  const details = clean(b.details, MAX_REPORT_DETAILS);

  const profile = await getProfileByHandle(env, handle);
  if (!profile) return fail(404, 'That profile does not exist.');

  const onceKey = `report:once:${ip}:${profile.user_id}`;
  if (await retryAfter(env, onceKey, 1)) return json({ ok: true });
  await bump(env, onceKey, 86_400);

  try {
    await env.DB
      .prepare('INSERT INTO profile_reports (id, profile_user_id, reason, details, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(crypto.randomUUID(), profile.user_id, reason, details, await ipHash(env, ip))
      .run();
  } catch (err) {
    if (isMissingTable(err)) return fail(503, 'Reports are not available yet. Please write to us from the contact form.');
    throw err;
  }
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
