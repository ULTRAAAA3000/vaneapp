/**
 * The plan of the workspace: campaigns (named stretches of the calendar) and goals (a number to reach).
 * GET    /api/cowork/plan                                      → { campaigns, goals }       (everybody)
 * POST   /api/cowork/plan { kind: 'campaign', name, starts, ends, color?, note? }   → { id }  (owner, editor)
 * POST   /api/cowork/plan { kind: 'goal', title, target, current?, unit?, due?, campaignId? }  → { id }
 * PATCH  /api/cowork/plan { kind, id, …fields }
 * DELETE /api/cowork/plan?kind=campaign|goal&id=
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, readJson, UUID_RE } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { mayRemove, NOT_YOURS } from '../lib/workspacerights';
import { deletePlanRow, loadPlan, saveCampaign, saveGoal } from '../lib/workspaceplan';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  return json({ ok: true, ...(await loadPlan(env, g.workspace.id)) }, 200, { 'Cache-Control': 'no-store' });
};

async function write(request: Request, env: Env, update: boolean): Promise<Response> {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || (b.kind !== 'campaign' && b.kind !== 'goal')) return fail(400, 'A campaign or a goal?');
  let id: string | undefined;
  if (update) { if (typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which one?'); id = b.id; }
  const r = b.kind === 'campaign' ? await saveCampaign(env, g.workspace.id, g.userId, b, id) : await saveGoal(env, g.workspace.id, g.userId, b, id);
  if (!r.ok) return fail(r.error === 'Not found.' ? 404 : 400, r.error);
  return json({ ok: true, id: r.id }, update ? 200 : 201);
}
export const onRequestPost: PagesFunction<Env> = ({ request, env }) => write(request, env, false);
export const onRequestPatch: PagesFunction<Env> = ({ request, env }) => write(request, env, true);

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const u = new URL(request.url), kind = u.searchParams.get('kind'), id = u.searchParams.get('id');
  if ((kind !== 'campaign' && kind !== 'goal') || !id || !UUID_RE.test(id)) return fail(400, 'Which one?');
  if (!(await mayRemove(env, kind === 'campaign' ? 'workspace_campaigns' : 'workspace_goals', g.workspace.id, id, g.userId, g.role))) return fail(403, NOT_YOURS);
  return (await deletePlanRow(env, g.workspace.id, kind, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};
