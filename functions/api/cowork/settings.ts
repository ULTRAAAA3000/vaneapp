/**
 * Workspace settings.
 * GET   /api/cowork/settings                          → { analyticsViewers }      (everybody)
 * PATCH /api/cowork/settings { analyticsViewers }     → owner only: may Viewers open Analytics (read-only)?
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { analyticsViewersOn, setAnalyticsViewers } from '../lib/workspaceanalytics';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  return json({ ok: true, analyticsViewers: await analyticsViewersOn(env, g.workspace.id) }, 200, { 'Cache-Control': 'no-store' });
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.data) || typeof parsed.data.analyticsViewers !== 'boolean') return fail(400, 'Say yes or no.');
  try { await setAnalyticsViewers(env, g.workspace.id, parsed.data.analyticsViewers); } catch { return fail(503, 'Settings are not set up yet: run npm run db:migrate:workspace-settings once.'); }
  return json({ ok: true, analyticsViewers: parsed.data.analyticsViewers });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PATCH');
