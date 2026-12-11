/**
 * POST   /api/cowork/invites { email, role: editor|viewer } → { id, link, expiresAt, emailed }: the invite is e-mailed (when e-mail is set up) and the owner also gets the link
 *                                                             (402 no free seat, 409 already a member / already invited)
 * DELETE /api/cowork/invites?id=                             → revokes an invite
 * POST   /api/cowork/invites { accept: token }               → the invited account joins (403 other e-mail, 404 bad or expired, 409 already in a workspace)
 * The token is in the link's #fragment, so it never reaches a server log.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { coworkInviteMail, emailConfigured, sendMail } from '../lib/mail';
import { bump, retryAfter } from '../lib/throttle';
import { EMAIL_RE, fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { siteOf, productUrl } from '../lib/hosts';
import { teamOnly } from '../lib/coworkaccess';
import { isInviteRole, acceptInvite, createInvite, INVITES_PER_DAY, requireWorkspace, revokeInvite } from '../lib/workspace';

/** The invite opens the workspace on its own host (workspace.vaneapp.dev); local dev and previews keep their own origin. */
const workspaceOrigin = (request: Request): string => { const u = new URL(request.url); return siteOf(u.hostname) === 'other' ? u.origin : productUrl('workspace', '').replace(/\/$/, ''); };

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  if (typeof b.accept === 'string') {
    const auth = await requireUser(request, env);
    if (!auth.ok) return auth.response;
    const r = await acceptInvite(env, auth.userId, b.accept);
    return r.ok ? json({ ok: true, role: r.role }) : fail(r.status, r.error);
  }

  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) return failCode(400, 'email_invalid', 'Enter the e-mail of the person.');
  if (!isInviteRole(b.role)) return fail(400, 'The role is manager, editor, analyst or viewer.');
  const title = typeof b.title === 'string' ? b.title : '';
  // each workspace may send a limited number of invitation e-mails a day, whether or not they are revoked: it is not a way to mail strangers
  const key = `cowork:invite:${g.workspace.id}`;
  const wait = await retryAfter(env, key, INVITES_PER_DAY);
  if (wait) return failCode(429, 'invites_limit', `You sent many invitations today (${INVITES_PER_DAY} at most a day). Please try again tomorrow.`);
  const r = await createInvite(env, g.workspace, g.userId, email, b.role, title);
  if (!r.ok) return failCode(r.status, r.code, r.error);
  await bump(env, key, 86400);
  const link = `${workspaceOrigin(request)}/workspace#join/${r.token}`;
  // Best effort: without Resend the owner still gets the link on screen and sends it by hand.
  const emailed = emailConfigured(env) ? await sendMail(env, coworkInviteMail(email, g.workspace.name, b.role, link, 7)) : false;
  return json({ ok: true, id: r.id, link, expiresAt: r.expiresAt, emailed }, 201);
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'Which invite?');
  return (await revokeInvite(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST, DELETE');
