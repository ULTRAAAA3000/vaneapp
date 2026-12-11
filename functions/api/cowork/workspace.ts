/**
 * GET  /api/cowork/workspace → { workspace: null, canCreate } or { workspace, frozen, plan (owner), role, meId, seats: { used, limit }, members, invites (owner only) }
 * POST /api/cowork/workspace { name } → creates the workspace of the account (402 without the Cowork plan, 409 if it already belongs to one)
 * Closed preview: /api/cowork is answered only for the accounts on the exceptions list until the admin opens the module.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { mayOpenAnalytics } from '../lib/workspaceanalytics';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { canOwn, hasCoworkPlan, isFrozen, isSolo } from '../lib/coworkaccess';
import { loadLabPass } from '../lib/labpass';
import { loadSubscription } from '../lib/usage';
import { can, createWorkspace, listInvites, listMembers, NAME_MAX, seatLimit, workspaceOf } from '../lib/workspace';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const w = await workspaceOf(env, auth.userId);
  if (!w) return json({ ok: true, workspace: null, canCreate: await canOwn(env, auth.userId), soloOnly: await isSolo(env, auth.userId) });
  const members = await listMembers(env, w.workspace.id);
  const all = await listInvites(env, w.workspace.id);   // everybody sees how many seats are taken; only a manager sees who was invited
  const invites = can(w.role, 'manage') ? all : [];
  const { id, name, extraSeats } = w.workspace;
  const owner = w.role === 'owner';
  const sub = owner ? await loadSubscription(env, auth.userId) : null;
  const lab = owner ? await loadLabPass(env, auth.userId) : null;
  const plan = owner ? { active: (await hasCoworkPlan(env, auth.userId)) || Boolean(lab?.active), endsAt: (await hasCoworkPlan(env, auth.userId)) ? sub?.currentPeriodEnd ?? null : lab?.endsAt ?? sub?.currentPeriodEnd ?? null } : null;
  return json({ ok: true, workspace: { id, name }, frozen: await isFrozen(env, w.workspace.ownerId), solo: await isSolo(env, w.workspace.ownerId), plan, role: w.role, meId: auth.userId, analytics: await mayOpenAnalytics(env, w.workspace.id, w.role), seats: { used: members.length + all.length, limit: seatLimit(extraSeats) }, members: can(w.role, 'manage') ? members : members.map((m) => (m.userId === auth.userId ? m : { ...m, channelIds: null })), invites });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  const name = isRecord(b) && typeof b.name === 'string' ? b.name.trim() : '';
  if (!name) return failCode(400, 'name_required', 'Give the workspace a name.');
  if (name.length > NAME_MAX) return failCode(400, 'name_too_long', `The name can be at most ${NAME_MAX} characters.`);
  if (!(await canOwn(env, auth.userId))) return failCode(402, 'plan_required', 'The workspace needs the Cowork plan (for a team) or Pro Lab. Get it at /pricing, then create your workspace.');
  const r = await createWorkspace(env, auth.userId, name);
  return r.ok ? json({ ok: true, id: r.workspace.id }, 201) : fail(r.status, r.error);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
