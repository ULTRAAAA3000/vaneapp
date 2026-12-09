/**
 * GET /api/auth/ban — after a GitHub / Google sign-in was refused (/login?error=banned): the ban to show, for the account named by the
 * short-lived cookie the callback set (lib/banpass.ts). → { ok, ban: { reason, until } | null }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { clearedBanCookie, readBanCookie } from '../lib/banpass';
import { activeBan } from '../lib/bans';
import { json, methodNotAllowed } from '../lib/http';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const userId = await readBanCookie(env, request);
  const ban = userId ? await activeBan(env, userId) : null;
  return json({ ok: true, ban }, 200, { 'Cache-Control': 'no-store', 'Set-Cookie': clearedBanCookie(request) });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
