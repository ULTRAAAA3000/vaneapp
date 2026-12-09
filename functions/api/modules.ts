/**
 * GET /api/modules → { off: [module ids that are off], beta: [the ones off only because the signed-in account is on the Beta plan] }
 * Anonymous visitors get the shared answer (cached 15 s). A signed-in Beta account also gets the modules locked for Beta in /admin → Beta,
 * so the pages show the same "Soon" label and window for them; that answer is the person's own and is not cached.
 * A signed-in account on the exceptions list (/admin → Modules → Exceptions) is told that nothing is off for it, so it can use and try a module
 * that is switched off for everybody else; that answer is its own too and is not cached. Beta locks are separate and still apply to it.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { betaInfoFor } from './lib/beta';
import { json, methodNotAllowed } from './lib/http';
import { disabledModules } from './lib/modules';
import { isModuleExempt } from './lib/moduleexceptions';
import { readSessionToken, userIdFromSession } from './lib/session';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const all = await disabledModules(env);
  const token = readSessionToken(request);
  const userId = token ? await userIdFromSession(env, token).catch(() => null) : null;
  const exempt = all.length > 0 && userId !== null && (await isModuleExempt(env, userId));   // nothing is switched off for this account
  const off = exempt ? [] : all;
  const beta = userId ? await betaInfoFor(env, userId).catch(() => null) : null;
  if (beta?.active) {
    const locked = beta.locked.filter((k) => k.startsWith('module:')).map((k) => k.slice('module:'.length));
    return json({ ok: true, off: [...new Set([...off, ...locked])], beta: locked }, 200, { 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
  }
  return json({ ok: true, off, beta: [] }, 200, { 'Cache-Control': exempt ? 'private, no-store' : 'public, max-age=15', Vary: 'Cookie' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
