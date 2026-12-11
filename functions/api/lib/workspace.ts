/**
 * Cowork workspaces (closed preview, documentation/COWORK_IMPLEMENTATION.md): the owner's account shared with a team.
 * One workspace per owner, an account belongs to one workspace. Roles: owner, editor, viewer. Seats: 5 included (the owner and 4 more),
 * extra seats up to 10 in all; pending invites take a seat so the limit cannot be passed by inviting first.
 * An invite is a link with a random token; only the SHA-256 of the token is stored, and only the account with the invited e-mail can accept.
 */
import type { Env } from '../../../types';
import { hashApiKey } from './apikeys';
import { fail, failCode } from './http';
import { isFrozen } from './coworkaccess';
import { requireUser } from './auth';

export type Role = 'owner' | 'editor' | 'viewer';
export type InviteRole = 'editor' | 'viewer';
export const SEATS_INCLUDED = 5;
export const SEATS_MAX = 10;
export const INVITE_DAYS = 7;
export const NAME_MAX = 60;
export const INVITES_PER_DAY = 20;   // invitation e-mails one workspace may send a day

/** What each role may do. The server checks this, the page only mirrors it. */
export type Action = 'view' | 'edit' | 'review' | 'approve' | 'manage';
const ALLOWED: Record<Role, Action[]> = {
  owner: ['view', 'edit', 'review', 'approve', 'manage'],
  editor: ['view', 'edit', 'review'],     // an editor sends a post to review, but cannot approve or schedule it
  viewer: ['view'],
};
export const can = (role: Role, action: Action): boolean => ALLOWED[role].includes(action);

export interface Workspace { id: string; ownerId: string; name: string; extraSeats: number; createdAt: number }
export interface Member { userId: string; email: string; name: string | null; role: Role; addedAt: number; channelIds: string[] | null }
export interface Invite { id: string; email: string; role: InviteRole; expiresAt: number; createdAt: number }

export const seatLimit = (extraSeats: number): number => Math.min(SEATS_MAX, SEATS_INCLUDED + Math.max(0, extraSeats));

const now = (): number => Math.floor(Date.now() / 1000);
const toWorkspace = (r: { id: string; owner_id: string; name: string; extra_seats: number; created_at: number }): Workspace =>
  ({ id: r.id, ownerId: r.owner_id, name: r.name, extraSeats: r.extra_seats, createdAt: r.created_at });

/** The workspace this account belongs to (as owner or member), with its role, or null. */
export async function workspaceOf(env: Env, userId: string): Promise<{ workspace: Workspace; role: Role } | null> {
  const r = await env.DB
    .prepare('SELECT w.id, w.owner_id, w.name, w.extra_seats, w.created_at, m.role FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ?1')
    .bind(userId)
    .first<{ id: string; owner_id: string; name: string; extra_seats: number; created_at: number; role: Role }>();
  return r ? { workspace: toWorkspace(r), role: r.role } : null;
}

export type Created = { ok: true; workspace: Workspace } | { ok: false; status: 409; error: string };

export async function createWorkspace(env: Env, ownerId: string, name: string): Promise<Created> {
  if (await workspaceOf(env, ownerId)) return { ok: false, status: 409, error: 'You already belong to a workspace.' };
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO workspaces (id, owner_id, name) VALUES (?1, ?2, ?3)').bind(id, ownerId, name),
    env.DB.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?1, ?2, 'owner')").bind(id, ownerId),
  ]);
  const w = await env.DB.prepare('SELECT id, owner_id, name, extra_seats, created_at FROM workspaces WHERE id = ?1').bind(id).first<Parameters<typeof toWorkspace>[0]>();
  return { ok: true, workspace: toWorkspace(w!) };
}

/** Channel limits as stored; damaged text counts as an empty list (no channel), never as no limit. */
const parseIds = (t: string | null): string[] | null => { if (!t) return null; try { const a = JSON.parse(t) as unknown; return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };
export async function listMembers(env: Env, workspaceId: string): Promise<Member[]> {
  const { results } = await env.DB
    .prepare("SELECT m.user_id, u.email, u.name, m.role, m.added_at, m.channel_ids FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?1 ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.added_at, u.email")
    .bind(workspaceId)
    .all<{ user_id: string; email: string; name: string | null; role: Role; added_at: number; channel_ids: string | null }>();
  return results.map((r) => ({ userId: r.user_id, email: r.email, name: r.name, role: r.role, addedAt: r.added_at, channelIds: parseIds(r.channel_ids) }));
}

export async function listInvites(env: Env, workspaceId: string): Promise<Invite[]> {
  const { results } = await env.DB
    .prepare('SELECT id, email, role, expires_at, created_at FROM workspace_invites WHERE workspace_id = ?1 AND expires_at > ?2 ORDER BY created_at DESC')
    .bind(workspaceId, now())
    .all<{ id: string; email: string; role: InviteRole; expires_at: number; created_at: number }>();
  return results.map((r) => ({ id: r.id, email: r.email, role: r.role, expiresAt: r.expires_at, createdAt: r.created_at }));
}

/** Seats taken: members plus live invites. */
async function seatsTaken(env: Env, workspaceId: string): Promise<number> {
  const m = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = ?1').bind(workspaceId).first<{ n: number }>();
  const i = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_invites WHERE workspace_id = ?1 AND expires_at > ?2').bind(workspaceId, now()).first<{ n: number }>();
  return (m?.n ?? 0) + (i?.n ?? 0);
}

const tokenOf = (): string => Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, '0')).join('');

export type Invited = { ok: true; id: string; token: string; expiresAt: number } | { ok: false; status: 402 | 409; code: 'seats' | 'member' | 'invited'; error: string };

/** The token comes back once, in the invite link; it is not stored. */
export async function createInvite(env: Env, ws: Workspace, by: string, email: string, role: InviteRole): Promise<Invited> {
  const mail = email.trim().toLowerCase();
  if ((await seatsTaken(env, ws.id)) >= seatLimit(ws.extraSeats)) return { ok: false, status: 402, code: 'seats', error: `All ${seatLimit(ws.extraSeats)} seats are taken. Remove someone or revoke an invite first.` };
  // Only "already in THIS workspace" is said: the owner sees their own member list anyway. Whether the e-mail has an account, or sits in another
  // workspace, is not revealed here (an invite to such an account is sent all the same and simply cannot be accepted).
  const user = await env.DB.prepare('SELECT id FROM users WHERE lower(email) = ?1').bind(mail).first<{ id: string }>();
  if (user) {
    const w = await workspaceOf(env, user.id);
    if (w && w.workspace.id === ws.id) return { ok: false, status: 409, code: 'member', error: 'This person is already in the workspace.' };
  }
  const dup = await env.DB.prepare('SELECT 1 AS x FROM workspace_invites WHERE workspace_id = ?1 AND email = ?2 AND expires_at > ?3').bind(ws.id, mail, now()).first();
  if (dup) return { ok: false, status: 409, code: 'invited', error: 'This e-mail already has an invite. Revoke it to send a new one.' };
  const id = crypto.randomUUID(), token = tokenOf(), expiresAt = now() + INVITE_DAYS * 86400;
  await env.DB.prepare('DELETE FROM workspace_invites WHERE workspace_id = ?1 AND email = ?2').bind(ws.id, mail).run();   // an expired one
  // One statement that counts and inserts, so two invites sent at the same moment cannot both take the last seat.
  const added = await env.DB
    .prepare(`INSERT INTO workspace_invites (id, workspace_id, email, role, token_hash, expires_at, created_by)
              SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
               WHERE (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ?2) + (SELECT COUNT(*) FROM workspace_invites WHERE workspace_id = ?2 AND expires_at > ?8) < ?9`)
    .bind(id, ws.id, mail, role, await hashApiKey(token), expiresAt, by, now(), seatLimit(ws.extraSeats)).run();
  if (!added.meta.changes) return { ok: false, status: 402, code: 'seats', error: `All ${seatLimit(ws.extraSeats)} seats are taken. Remove someone or revoke an invite first.` };
  return { ok: true, id, token, expiresAt };
}

export async function revokeInvite(env: Env, workspaceId: string, inviteId: string): Promise<boolean> {
  const r = await env.DB.prepare('DELETE FROM workspace_invites WHERE id = ?1 AND workspace_id = ?2').bind(inviteId, workspaceId).run();
  return r.meta.changes > 0;
}

export type Accepted = { ok: true; workspaceId: string; role: InviteRole } | { ok: false; status: 404 | 403 | 409; error: string };

export async function acceptInvite(env: Env, userId: string, token: string): Promise<Accepted> {
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false, status: 404, error: 'This invite link does not work.' };
  const inv = await env.DB
    .prepare('SELECT id, workspace_id, email, role, expires_at FROM workspace_invites WHERE token_hash = ?1')
    .bind(await hashApiKey(token))
    .first<{ id: string; workspace_id: string; email: string; role: InviteRole; expires_at: number }>();
  return join(env, userId, inv);
}

type InviteRow = { id: string; workspace_id: string; email: string; role: InviteRole; expires_at: number } | null;

/** The invite sits in the account's own inbox (sent to its e-mail): the same checks as the link, without the token. */
export async function acceptInviteById(env: Env, userId: string, inviteId: string): Promise<Accepted> {
  const inv = await env.DB.prepare('SELECT id, workspace_id, email, role, expires_at FROM workspace_invites WHERE id = ?1').bind(inviteId).first<NonNullable<InviteRow>>();
  return join(env, userId, inv);
}

async function join(env: Env, userId: string, inv: InviteRow): Promise<Accepted> {
  if (!inv || inv.expires_at <= now()) return { ok: false, status: 404, error: 'This invite link does not work or has expired.' };
  const me = await env.DB.prepare('SELECT lower(email) AS email FROM users WHERE id = ?1').bind(userId).first<{ email: string }>();
  if (!me || me.email !== inv.email) return { ok: false, status: 403, error: 'This invite was sent to another e-mail. Sign in with that account.' };
  if (await workspaceOf(env, userId)) return { ok: false, status: 409, error: 'You already belong to a workspace.' };
  // The seat is checked again at the moment of joining, in the same statement that adds the member: the limit holds however the invites were made.
  const w = await env.DB.prepare('SELECT extra_seats FROM workspaces WHERE id = ?1').bind(inv.workspace_id).first<{ extra_seats: number }>();
  if (!w) return { ok: false, status: 404, error: 'This invite link does not work.' };
  let joined;
  try {
    joined = await env.DB
      .prepare('INSERT INTO workspace_members (workspace_id, user_id, role) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ?1) < ?4')
      .bind(inv.workspace_id, userId, inv.role, seatLimit(w.extra_seats)).run();
  } catch {
    return { ok: false, status: 409, error: 'You already belong to a workspace.' };   // the unique index: joined somewhere in the meantime
  }
  if (!joined.meta.changes) return { ok: false, status: 409, error: 'This workspace has no free seat right now. Ask its owner.' };
  await env.DB.prepare('DELETE FROM workspace_invites WHERE id = ?1').bind(inv.id).run();
  return { ok: true, workspaceId: inv.workspace_id, role: inv.role };
}

export interface InboxInvite { id: string; workspaceName: string; role: InviteRole; invitedBy: string; expiresAt: number }

/** Invites waiting for this account (sent to its e-mail), newest first. Never the token, never anybody else's. */
export async function inboxOf(env: Env, userId: string): Promise<InboxInvite[]> {
  const { results } = await env.DB
    .prepare(`SELECT i.id, w.name, i.role, u.name AS by_name, u.email AS by_email, i.expires_at
                FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id JOIN users u ON u.id = i.created_by
               WHERE i.email = (SELECT lower(email) FROM users WHERE id = ?1) AND i.expires_at > ?2 ORDER BY i.created_at DESC LIMIT 10`)
    .bind(userId, now()).all<{ id: string; name: string; role: InviteRole; by_name: string | null; by_email: string; expires_at: number }>();
  return results.map((r) => ({ id: r.id, workspaceName: r.name, role: r.role, invitedBy: r.by_name || r.by_email, expiresAt: r.expires_at }));
}

export async function declineInvite(env: Env, userId: string, inviteId: string): Promise<boolean> {
  return (await env.DB.prepare('DELETE FROM workspace_invites WHERE id = ?1 AND email = (SELECT lower(email) FROM users WHERE id = ?2)').bind(inviteId, userId).run()).meta.changes > 0;
}

export type Changed = { ok: true } | { ok: false; status: 404 | 409; error: string };

export async function setRole(env: Env, workspaceId: string, userId: string, role: InviteRole): Promise<Changed> {
  const m = await env.DB.prepare('SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).first<{ role: Role }>();
  if (!m) return { ok: false, status: 404, error: 'Not a member.' };
  if (m.role === 'owner') return { ok: false, status: 409, error: 'The owner’s role cannot be changed.' };
  await env.DB.prepare('UPDATE workspace_members SET role = ?3 WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId, role).run();
  return { ok: true };
}

/** Which of the owner's channels a member may use: null = all of them (the owner always can). The owner is never restricted. */
export async function setChannels(env: Env, workspaceId: string, userId: string, channelIds: string[] | null): Promise<Changed> {
  const m = await env.DB.prepare('SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).first<{ role: Role }>();
  if (!m) return { ok: false, status: 404, error: 'Not a member.' };
  if (m.role === 'owner') return { ok: false, status: 409, error: 'The owner can use every channel.' };
  await env.DB.prepare('UPDATE workspace_members SET channel_ids = ?3 WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId, channelIds === null ? null : JSON.stringify(channelIds)).run();
  return { ok: true };
}

/** The channels this account may use in the workspace: null = every channel of the owner. */
export async function allowedChannels(env: Env, workspaceId: string, userId: string, role: Role): Promise<string[] | null> {
  if (role === 'owner') return null;
  const m = await env.DB.prepare('SELECT channel_ids FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).first<{ channel_ids: string | null }>();
  if (!m?.channel_ids) return null;
  try { const a = JSON.parse(m.channel_ids) as unknown; return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }   // damaged data means "no channel", never "every channel"
}

/** The owner removes anybody but themselves; any other member may leave. */
export async function removeMember(env: Env, workspaceId: string, userId: string): Promise<Changed> {
  const m = await env.DB.prepare('SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).first<{ role: Role }>();
  if (!m) return { ok: false, status: 404, error: 'Not a member.' };
  if (m.role === 'owner') return { ok: false, status: 409, error: 'The owner cannot be removed.' };
  await env.DB.prepare('DELETE FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(workspaceId, userId).run();
  return { ok: true };
}

export type Gate = { ok: true; userId: string; workspace: Workspace; role: Role } | { ok: false; response: Response };

/** Signs the request in, finds its workspace and checks that the role may do the action. 404 when the account has no workspace. */
export async function requireWorkspace(request: Request, env: Env, action: Action): Promise<Gate> {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth;
  const w = await workspaceOf(env, auth.userId);
  if (!w) return { ok: false, response: fail(404, 'You have no workspace yet.') };
  if (!can(w.role, action)) return { ok: false, response: fail(403, 'Your role in this workspace does not allow that.') };
  if (action !== 'view' && (await isFrozen(env, w.workspace.ownerId))) return { ok: false, response: failCode(402, 'workspace_frozen', w.role === 'owner' ? 'Your Cowork plan has ended. Renew it to continue; everything is kept.' : 'This workspace is paused: its owner’s Cowork plan has ended. You can still read and comment on what is there.') };
  return { ok: true, userId: auth.userId, workspace: w.workspace, role: w.role };
}
