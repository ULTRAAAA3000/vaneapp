/**
 * GET /api/links?days=90  → { ok, total, links: [{ url, clicks, networks[], lastClickAt, createdAt }] }
 * The links you sent in posts with "count clicks" on, and how often each was opened (lib/linkclicks.ts).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { json, methodNotAllowed } from './lib/http';
import { requireUser } from './lib/auth';
import { listLinks } from './lib/linkclicks';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const days = Math.min(Math.max(Number(new URL(request.url).searchParams.get('days')) || 90, 1), 730);
  const r = await listLinks(env, auth.userId, Math.floor(Date.now() / 1000) - days * 86400);
  return json({ ok: true, days, ...r }, 200, { 'Cache-Control': 'no-store' });
};
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
