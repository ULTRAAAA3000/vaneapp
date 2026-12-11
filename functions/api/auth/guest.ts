/**
 * POST /api/auth/guest  { turnstileToken? }  → 201 + session cookie
 *
 * "Continue as a guest" on the login page: no email, no password, no form. Creates a throwaway
 * users row with a synthesised @guest.vaneapp.dev address (password_hash left null: a guest never
 * signs in with a password, only through the cookie this response sets) and puts it straight on
 * the 'guest' plan (lib/guest.ts) for settings.guest_days. Its limits (posts, channels, …) are the
 * 'guest' row in /admin → Plans; which modules it may touch at all is /admin → Guests.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env, UserPublic } from '../../../types';
import { crossOriginViolation, fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { requireHuman } from '../lib/turnstile';
import { guard } from '../lib/guard';
import { bump, clientIp, retryAfter } from '../lib/throttle';
import { logAttempt, maybeAutoBan } from '../lib/attempts';
import { getSettings } from '../lib/settings';
import { grantGuest } from '../lib/guest';
import { createSession, SESSION_TTL_SECONDS, sessionCookie } from '../lib/session';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const xo = crossOriginViolation(request);
  if (xo) return xo;
  if (!(await getSettings(env)).registration_open) return fail(403, 'Sign-ups are closed right now.');
  const blocked = await guard(env, request, 'register', 'register');
  if (blocked) return blocked;

  // A guest account costs us nothing to type into a form (no password to hash, no email to verify), so it is the
  // cheapest possible way to farm accounts. Cap it harder than a real sign-up: 5 per hour per IP.
  const ipKey = `guest:${clientIp(request)}`;
  const wait = await retryAfter(env, ipKey, 5);
  if (wait) {
    await logAttempt(env, request, { kind: 'register', ok: false, reason: 'throttled' });
    return fail(429, 'Too many guest sessions from this network. Try again later.', { 'Retry-After': String(wait) });
  }
  await bump(env, ipKey, 3600);

  const parsed = request.headers.get('content-length') === '0' || !request.headers.get('content-type')
    ? { ok: true as const, data: {} }
    : await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const body = isRecord(parsed.data) ? parsed.data : {};

  const human = await requireHuman(env, request, body.turnstileToken);
  if (human) {
    await logAttempt(env, request, { kind: 'register', ok: false, reason: 'human_check' });
    await maybeAutoBan(env, request, 'register');
    return human;
  }

  const id = crypto.randomUUID();
  const email = `guest-${id}@guest.vaneapp.dev`;
  try {
    await env.DB
      .prepare('INSERT INTO users (id, email, password_hash, name, timezone) VALUES (?1, ?2, NULL, ?3, ?4)')
      .bind(id, email, 'Guest', 'UTC')
      .run();
  } catch (err) {
    console.error('guest user insert failed', err instanceof Error ? err.message : 'unknown');
    return fail(500, 'Could not start a guest session. Please try again.');
  }

  const granted = await grantGuest(env, id, (await getSettings(env)).guest_days);
  if (!granted) {
    // The 'guest' plan is missing or switched off in /admin → Plans: undo the row rather than leave a plan-less account.
    await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(id).run();
    return fail(403, 'Guest access is not available right now.');
  }

  await logAttempt(env, request, { kind: 'register', ok: true, email });
  await maybeAutoBan(env, request, 'register');

  const token = await createSession(env, request, id);
  const user: UserPublic = { id, email, name: 'Guest', timezone: 'UTC' };
  return json({ ok: true, user }, 201, { 'Set-Cookie': sessionCookie(request, token, SESSION_TTL_SECONDS) });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
