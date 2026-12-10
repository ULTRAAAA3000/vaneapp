/**
 * PATCH  /api/cowork/members { userId, role: editor|viewer } → the owner changes a role
 * DELETE /api/cowork/members?userId=                         → the owner removes a member; a member may remove themselves (leave)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { removeMember, requireWorkspace, setRole } from '../lib/workspace';

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.userId !== 'string' || b.userId.length > 64) return fail(400, 'Which member?');
  if (b.role !== 'editor' && b.role !== 'viewer') return fail(400, 'The role is editor or viewer.');
  const r = await setRole(env, g.workspace.id, b.userId, b.role);
  return r.ok ? json({ ok: true }) : fail(r.status, r.error);
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const userId = new URL(request.url).searchParams.get('userId') ?? '';
  if (!userId || userId.length > 64) return fail(400, 'Which member?');
  if (userId !== g.userId && g.role !== 'owner') return fail(403, 'Only the owner can remove other members.');
  const r = await removeMember(env, g.workspace.id, userId);
  return r.ok ? json({ ok: true }) : fail(r.status, r.error);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('PATCH, DELETE');
