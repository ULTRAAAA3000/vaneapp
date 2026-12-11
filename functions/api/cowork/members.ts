/**
 * PATCH  /api/cowork/members { userId, role?: manager|editor|analyst|viewer, channelIds?: string[]|null, title?, duties?, displayName? } → the owner changes a role, which of their
 *                        channels the member may use (null = all), the title and duties; displayName is the person's own name for the team (themselves or the owner)
 * DELETE /api/cowork/members?userId=                         → the owner removes a member; a member may remove themselves (leave)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { DISPLAY_MAX, DUTIES_MAX, isInviteRole, removeMember, requireWorkspace, setChannels, setProfile, setRole, TITLE_MAX, type InviteRole } from '../lib/workspace';
import { ownerChannels } from '../lib/workspaceitems';

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.userId !== 'string' || b.userId.length > 64) return fail(400, 'Which member?');
  const ownerOnly = b.role !== undefined || b.channelIds !== undefined || b.title !== undefined || b.duties !== undefined;
  if (b.role === undefined && b.channelIds === undefined && b.displayName === undefined && b.title === undefined && b.duties === undefined) return fail(400, 'Nothing to change.');
  // Everybody may set their own name for the team; roles, titles, duties and channels are the owner's. (A paused workspace changes nothing.)
  if (ownerOnly || b.userId !== g.userId) {
    const owner = await requireWorkspace(request, env, 'manage');
    if (!owner.ok) return owner.response;
  }
  for (const [k, max] of [['displayName', DISPLAY_MAX], ['title', TITLE_MAX], ['duties', DUTIES_MAX]] as const) {
    if (b[k] !== undefined && (typeof b[k] !== 'string' || (b[k] as string).length > max * 2)) return fail(400, `${k} is text up to ${max} characters.`);
  }
  if (b.role !== undefined && !isInviteRole(b.role)) return fail(400, 'The role is manager, editor, analyst or viewer.');
  let ids: string[] | null | undefined;
  if (b.channelIds !== undefined) {
    if (b.channelIds === null) ids = null;
    else if (Array.isArray(b.channelIds) && b.channelIds.length <= 50 && b.channelIds.every((x): x is string => typeof x === 'string' && UUID_RE.test(x))) {
      const mine = new Set((await ownerChannels(env, g.workspace.ownerId)).map((c) => c.id));
      if (!b.channelIds.every((x) => mine.has(x))) return fail(400, 'Choose channels of the workspace owner.');
      ids = [...new Set(b.channelIds)];
    } else return fail(400, 'channelIds is a list of channel ids, or null for all.');
  }
  if (b.role !== undefined) { const r = await setRole(env, g.workspace.id, b.userId, b.role as InviteRole); if (!r.ok) return fail(r.status, r.error); }
  if (ids !== undefined) { const r = await setChannels(env, g.workspace.id, b.userId, ids); if (!r.ok) return fail(r.status, r.error); }
  if (b.displayName !== undefined || b.title !== undefined || b.duties !== undefined) {
    const r = await setProfile(env, g.workspace.id, b.userId, { displayName: b.displayName as string | undefined, title: b.title as string | undefined, duties: b.duties as string | undefined });
    if (!r.ok) return fail(r.status, r.error);
  }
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
