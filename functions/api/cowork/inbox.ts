/**
 * The invitations that wait for the signed-in account (sent to its e-mail), so a person who already has a Vane account sees them
 * at the top of every product, without opening a link from an e-mail.
 * GET  /api/cowork/inbox                                  → { invites: [{ id, workspaceName, role, invitedBy, expiresAt }], inWorkspace }
 * POST /api/cowork/inbox { action: 'accept' | 'decline', inviteId }
 * Accepting needs no plan (the owner pays) and runs the same checks as the e-mailed link: e-mail match, one workspace per account, a free seat.
 * Not behind the closed-preview switch: an invite can only exist because an owner made it.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { acceptInviteById, declineInvite, inboxOf, workspaceOf } from '../lib/workspace';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const w = await workspaceOf(env, auth.userId);
  return json({ ok: true, invites: w ? [] : await inboxOf(env, auth.userId), inWorkspace: Boolean(w) }, 200, NO_STORE);
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 512);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.inviteId !== 'string' || !UUID_RE.test(b.inviteId)) return fail(400, 'Which invitation?');
  if (b.action === 'decline') return (await declineInvite(env, auth.userId, b.inviteId)) ? json({ ok: true }) : fail(404, 'Not found.');
  if (b.action !== 'accept') return fail(400, 'Unknown action.');
  const r = await acceptInviteById(env, auth.userId, b.inviteId);
  return r.ok ? json({ ok: true, role: r.role }) : fail(r.status, r.error);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
