/**
 * What is working for the team, and what to do about it. The numbers are the owner's (read-only, narrowed to the member's channels).
 * GET    /api/cowork/insights            → { playbook, findings | null, pro, canSee }   playbook: everybody; findings: owner and editors, when the owner has Analytics Pro
 * POST   /api/cowork/insights { action: 'task', insightId, assigneeId?, due? }   → { id }  a task in the workspace (owner, editor)
 * POST   /api/cowork/insights { action: 'keep', insightId }                       → saves it in the team playbook (owner, editor)
 * DELETE /api/cowork/insights?id=         → takes an entry out of the playbook (owner, editor)
 * The task and the playbook line are made from the finding the server recomputes, not from text the browser sends. Nothing is posted.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { allowedChannels, requireWorkspace } from '../lib/workspace';
import { mayOpenAnalytics, memberScope } from '../lib/workspaceanalytics';
import { mayRemove, NOT_YOURS } from '../lib/workspacerights';
import { currentFindings, dropPlaybook, keepInPlaybook, listPlaybook, taskFromInsight } from '../lib/workspaceplaybook';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  // The playbook lines are made from the owner's numbers: they are shown to people who may open Analytics, and not to a member limited to some channels
  // (a line may rest on posts of channels they cannot see).
  const open = await mayOpenAnalytics(env, g.workspace.id, g.role), limited = (await allowedChannels(env, g.workspace.id, g.userId, g.role)) !== null;
  const hidden = !open || limited;
  const playbook = hidden ? [] : await listPlaybook(env, g.workspace.id);
  if (g.role === 'viewer') return json({ ok: true, playbook, playbookHidden: hidden, findings: null, canSee: false, pro: null }, 200, NO_STORE);
  const f = await currentFindings(env, await memberScope(env, g.workspace.id, g.workspace.ownerId, g.userId, g.role));
  return json({ ok: true, playbook, playbookHidden: hidden, canSee: true, pro: f.ok || f.reason !== 'pro_required', findings: f.ok ? f.findings : null }, 200, NO_STORE);
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || (b.action !== 'task' && b.action !== 'keep') || typeof b.insightId !== 'string') return fail(400, 'What should be done with which finding?');
  const f = await currentFindings(env, await memberScope(env, g.workspace.id, g.workspace.ownerId, g.userId, g.role));
  if (!f.ok) return f.reason === 'pro_required' ? failCode(402, 'pro_required', 'Findings need Analytics Pro on the owner’s account.') : fail(404, 'No findings yet.');
  const insight = f.findings.insights.find((i) => i.id === b.insightId);
  if (!insight) return fail(404, 'That finding is not there any more. The numbers have moved; reload the list.');
  if (b.action === 'keep') return (await keepInPlaybook(env, g.workspace.id, g.userId, insight)) === 'ok' ? json({ ok: true }, 201) : fail(400, 'The playbook keeps up to 60 entries. Remove one first.');
  const r = await taskFromInsight(env, g.workspace.id, g.userId, insight, { assigneeId: b.assigneeId, due: b.due });
  return r.ok ? json({ ok: true, id: r.id }, 201) : fail(400, r.error);
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UUID_RE.test(id)) return fail(400, 'Which entry?');
  if (!(await mayRemove(env, 'workspace_playbook', g.workspace.id, id, g.userId, g.role))) return fail(403, NOT_YOURS);
  return (await dropPlaybook(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, DELETE');
