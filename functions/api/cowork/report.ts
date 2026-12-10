/**
 * GET  /api/cowork/report?days=7|30 → { report }   what the team did: counts, the most active, the average time to a decision (owner)
 * POST /api/cowork/report { days? }  → { sent: { email, telegram } }   sends it to the owner now, by the channels they chose
 * The same report goes out by itself on Monday morning (lib/workspacenotify.ts → runCoworkReports), unless the week was quiet.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed, readJson, isRecord } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { buildReport, sendReport } from '../lib/workspacenotify';

const daysOf = (v: unknown): number => (Number(v) === 30 ? 30 : 7);

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  return json({ ok: true, report: await buildReport(env, g.workspace.id, daysOf(new URL(request.url).searchParams.get('days')), Math.floor(Date.now() / 1000)) });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 256);
  const days = parsed.ok && isRecord(parsed.data) ? daysOf(parsed.data.days) : 7;
  return json({ ok: true, sent: await sendReport(env, g.workspace.id, g.userId, g.workspace.name, days, Math.floor(Date.now() / 1000)) });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
