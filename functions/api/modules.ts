/**
 * GET /api/modules → { off: [module ids that are off], beta: [the ones off only because the signed-in account is on the Beta plan], guest?: [the ones off because it is a guest account],
 *                      previews: [closed previews the admin has opened: open for everybody, shown with a "Beta" label] }
 * Anonymous visitors get the shared answer (cached 15 s). A signed-in Beta account also gets the modules locked for Beta in /admin → Beta,
 * so the pages show the same "Soon" label and window for them; that answer is the person's own and is not cached.
 * A signed-in account on the exceptions list (/admin → Modules → Exceptions) is told that nothing is off for it, so it can use and try a module
 * that is switched off for everybody else; that answer is its own too and is not cached. Members and owners of a Cowork workspace are told
 * Cowork is not off for them, so closing it in the admin does not lock out the teams that use it. Beta locks are separate and still apply to it.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { betaInfoFor } from './lib/beta';
import { guestInfoFor } from './lib/guest';
import { json, methodNotAllowed } from './lib/http';
import { disabledModules, openPreviews } from './lib/modules';
import { modulesOffFor } from './lib/moduleexceptions';
import { readSessionToken, userIdFromSession } from './lib/session';

async function guestLockedFor(env: Env, userId: string): Promise<string[]> {
  try {
    const u = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(userId).first<{ email: string }>();
    return u ? (await guestInfoFor(env, userId, u.email))?.locked ?? [] : [];
  } catch { return []; }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const all = await disabledModules(env);
  const previews = await openPreviews(env);
  const token = readSessionToken(request);
  const userId = token ? await userIdFromSession(env, token).catch(() => null) : null;
  const off = await modulesOffFor(env, userId, all);   // the exceptions list switches everything on; Cowork also for its members and owners
  const exempt = off.length !== all.length;
  const beta = userId ? await betaInfoFor(env, userId).catch(() => null) : null;
  if (beta?.active) {
    const locked = beta.locked.filter((k) => k.startsWith('module:')).map((k) => k.slice('module:'.length));
    return json({ ok: true, off: [...new Set([...off, ...locked])], beta: locked, previews }, 200, { 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
  }
  const guest = userId ? await guestLockedFor(env, userId) : [];   // a guest account: what /admin → Guests locks for it
  if (guest.length) return json({ ok: true, off: [...new Set([...off, ...guest])], beta: [], guest, previews }, 200, { 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
  return json({ ok: true, off, beta: [], previews }, 200, { 'Cache-Control': exempt ? 'private, no-store' : 'public, max-age=15', Vary: 'Cookie' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
