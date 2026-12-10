/**
 * PATCH  /api/cowork/members { userId, role?: editor|viewer, channelIds?: string[]|null } → the owner changes a role and/or which of their channels the member may use (null = all)
 * DELETE /api/cowork/members?userId=                         → the owner removes a member; a member may remove themselves (leave)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { removeMember, requireWorkspace, setChannels, setRole } from '../lib/workspace';
import { ownerChannels } from '../lib/workspaceitems';

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.userId !== 'string' || b.userId.length > 64) return fail(400, 'Which member?');
  if (b.role === undefined && b.channelIds === undefined) return fail(400, 'Nothing to change.');
  if (b.role !== undefined && b.role !== 'editor' && b.role !== 'viewer') return fail(400, 'The role is editor or viewer.');
  let ids: string[] | null | undefined;
  if (b.channelIds !== undefined) {
    if (b.channelIds === null) ids = null;
    else if (Array.isArray(b.channelIds) && b.channelIds.length <= 50 && b.channelIds.every((x): x is string => typeof x === 'string' && UUID_RE.test(x))) {
      const mine = new Set((await ownerChannels(env, g.workspace.ownerId)).map((c) => c.id));
      if (!b.channelIds.every((x) => mine.has(x))) return fail(400, 'Choose channels of the workspace owner.');
      ids = [...new Set(b.channelIds)];
    } else return fail(400, 'channelIds is a list of channel ids, or null for all.');
  }
  if (b.role !== undefined) { const r = await setRole(env, g.workspace.id, b.userId, b.role); if (!r.ok) return fail(r.status, r.error); }
  if (ids !== undefined) { const r = await setChannels(env, g.workspace.id, b.userId, ids); if (!r.ok) return fail(r.status, r.error); }
  return json({ ok: true });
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
