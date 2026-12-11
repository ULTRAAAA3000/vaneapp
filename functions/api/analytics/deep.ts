import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { analyticsScope, inScope } from '../lib/workspaceanalytics';
import { FREE_DAYS, isAnalyticsPro, PRO_DAYS } from '../lib/analyticsdata';
import { listChannels, pickChannels, type Filter } from '../lib/analyticsquery';
import { deepDive } from '../lib/analyticsdeep';
import { json, methodNotAllowed } from '../lib/http';
import { nowSeconds } from '../lib/usage';

/** GET /api/analytics/deep?days=&channels= — Analytics → Deep dive (lib/analyticsdeep.ts). Records and the calendar for everybody, the rest with Pro. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const sc = await analyticsScope(request, env);
  if (!sc.ok) return sc.response;
  const userId = sc.scope.userId;
  const now = nowSeconds();
  const pro = await isAnalyticsPro(env, userId, now);
  const url = new URL(request.url);
  const asked = Number(url.searchParams.get('days'));
  const max = pro ? PRO_DAYS : FREE_DAYS;
  const days = Number.isInteger(asked) && asked >= 7 ? Math.min(asked, max) : Math.min(90, max);
  const since = now - days * 86400;
  try {
    const channels = inScope(await listChannels(env, userId, '0000'), sc.scope);
    const selected = pickChannels(url.searchParams.get('channels'), channels);
    const f: Filter = { userId, since, channels: selected, q: '' };
    const tz = (await env.DB.prepare('SELECT timezone FROM users WHERE id = ?1').bind(userId).first<{ timezone: string }>())?.timezone ?? 'UTC';
    return json({ ok: true, pro, days, selected, timeZone: tz, ...(await deepDive(env, f, pro, tz)) });
  } catch (err) {
    console.error('deep dive failed:', err instanceof Error ? err.message : 'unknown');
    return json({ ok: true, pro, days, selected: [], timeZone: 'UTC', records: null, calendar: [] });
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
