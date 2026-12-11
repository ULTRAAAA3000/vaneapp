/**
 * Analytics for people in a workspace. The numbers belong to the OWNER's channels; a team member sees them read-only:
 *  - the owner sees everything,
 *  - an editor sees only the channels they are allowed to work with (all, when they have no restriction),
 *  - a viewer sees nothing unless the owner switched "viewers may open Analytics" on (then the same channel rule applies).
 * Pro features follow the owner's plan. Asking for it is explicit (?workspace=1), so a person's own Analytics never changes.
 */
import type { Env } from '../../../types';
import { requireUser } from './auth';
import { fail } from './http';
import { workspaceOf } from './workspace';

export interface Scope { userId: string; allowed: string[] | null; team: boolean }

export async function analyticsViewersOn(env: Env, workspaceId: string): Promise<boolean> {
  try {
    const r = await env.DB.prepare('SELECT analytics_viewers AS v FROM workspace_settings WHERE workspace_id = ?1').bind(workspaceId).first<{ v: number }>();
    return r?.v === 1;
  } catch { return false; }   // table not created yet
}
export async function setAnalyticsViewers(env: Env, workspaceId: string, on: boolean): Promise<void> {
  await env.DB.prepare('INSERT INTO workspace_settings (workspace_id, analytics_viewers) VALUES (?1, ?2) ON CONFLICT(workspace_id) DO UPDATE SET analytics_viewers = excluded.analytics_viewers').bind(workspaceId, on ? 1 : 0).run();
}
/** May this member open Analytics from the workspace? */
export async function mayOpenAnalytics(env: Env, workspaceId: string, role: string): Promise<boolean> {
  return role === 'owner' || role === 'manager' || role === 'editor' || role === 'analyst' || (await analyticsViewersOn(env, workspaceId));
}

/** The same rule for code that already knows the member: the owner's numbers, narrowed to the member's channels. */
export async function memberScope(env: Env, workspaceId: string, ownerId: string, userId: string, role: string): Promise<Scope> {
  if (role === 'owner') return { userId: ownerId, allowed: null, team: false };
  const m = await env.DB.prepare('SELECT channel_ids FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).first<{ channel_ids: string | null }>();
  let allowed: string[] | null = null;
  if (m?.channel_ids) { try { const a = JSON.parse(m.channel_ids) as unknown; if (Array.isArray(a)) allowed = a.filter((x): x is string => typeof x === 'string'); } catch { allowed = []; } }
  return { userId: ownerId, allowed, team: true };
}

/** Whose numbers to read, and which channels of theirs. Without ?workspace=1 it is simply the signed-in person. */
export async function analyticsScope(request: Request, env: Env): Promise<{ ok: true; scope: Scope } | { ok: false; response: Response }> {
  const auth = await requireUser(request, env);
  if (!auth.ok) return { ok: false, response: auth.response };
  if (new URL(request.url).searchParams.get('workspace') !== '1') return { ok: true, scope: { userId: auth.userId, allowed: null, team: false } };
  const w = await workspaceOf(env, auth.userId);
  if (!w) return { ok: false, response: fail(404, 'You have no workspace.') };
  if (w.role === 'owner') return { ok: true, scope: { userId: auth.userId, allowed: null, team: false } };
  if (!(await mayOpenAnalytics(env, w.workspace.id, w.role))) return { ok: false, response: fail(403, 'The owner has not opened Analytics for your role.') };
  const m = await env.DB.prepare('SELECT channel_ids FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(w.workspace.id, auth.userId).first<{ channel_ids: string | null }>();
  let allowed: string[] | null = null;
  if (m?.channel_ids) { try { const a = JSON.parse(m.channel_ids) as unknown; if (Array.isArray(a)) allowed = a.filter((x): x is string => typeof x === 'string'); } catch { allowed = []; } }
  return { ok: true, scope: { userId: w.workspace.ownerId, allowed, team: true } };
}
export const inScope = <T extends { id: string }>(list: T[], s: Scope): T[] => (s.allowed ? list.filter((c) => s.allowed!.includes(c.id)) : list);
