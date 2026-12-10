/**
 * GET /api/cowork/process?days=7|30|90 → { stats }   how the approval works: time per step, share of returns, bottleneck, authors, the next two weeks (owner)
 * Built from the workspace journal only (lib/approvalstats.ts). Needs the Cowork plan like the rest of the workspace.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { buildProcessStats } from '../lib/approvalstats';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const d = Number(new URL(request.url).searchParams.get('days'));
  const days = d === 7 || d === 90 ? d : 30;
  const u = await env.DB.prepare('SELECT timezone FROM users WHERE id = ?1').bind(g.workspace.ownerId).first<{ timezone: string | null }>();
  return json({ ok: true, stats: await buildProcessStats(env, g.workspace.id, days, Math.floor(Date.now() / 1000), u?.timezone || 'UTC') });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
