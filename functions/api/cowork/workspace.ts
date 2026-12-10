/**
 * GET  /api/cowork/workspace → { workspace: null } or { workspace, role, meId, seats: { used, limit }, members, invites (owner only) }
 * POST /api/cowork/workspace { name } → creates the workspace of the account (409 if it already belongs to one)
 * Closed preview: /api/cowork is answered only for the accounts on the exceptions list until the admin opens the module.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { can, createWorkspace, listInvites, listMembers, NAME_MAX, seatLimit, workspaceOf } from '../lib/workspace';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const w = await workspaceOf(env, auth.userId);
  if (!w) return json({ ok: true, workspace: null });
  const members = await listMembers(env, w.workspace.id);
  const invites = can(w.role, 'manage') ? await listInvites(env, w.workspace.id) : [];
  const { id, name, extraSeats } = w.workspace;
  return json({ ok: true, workspace: { id, name }, role: w.role, meId: auth.userId, seats: { used: members.length + invites.length, limit: seatLimit(extraSeats) }, members, invites });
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
  const r = await createWorkspace(env, auth.userId, name);
  return r.ok ? json({ ok: true, id: r.workspace.id }, 201) : fail(r.status, r.error);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
