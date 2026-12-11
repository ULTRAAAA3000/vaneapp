/**
 * POST /api/auth/delete { confirm }   delete the signed-in account for good (lib/accountdelete.ts)
 *
 * `confirm` is the account's e-mail, typed by the person. Answers: 200 { ok: true } and the session cookie is cleared;
 * 400 wrong_email; 409 subscription_active (a paid plan is still running), workspace_has_members (they own a team workspace: send teamOk: true to confirm) or banned; 429 after 5 tries an hour. Required by Google Play for any
 * app where people can create an account.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { deleteAccount, deleteRefusal } from '../lib/accountdelete';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { clearedSessionCookie } from '../lib/session';
import { bump, retryAfter } from '../lib/throttle';

const MAX_TRIES = 5;

const MESSAGES = {
  not_found: [404, 'This account no longer exists.'],
  wrong_email: [400, 'That is not the e-mail of this account. Type it exactly as it is shown.'],
  subscription_active: [409, 'You have a paid plan that is still running. Cancel it (or wait until it ends) before deleting the account.'],
  workspace_has_members: [409, 'You own a team workspace that other people work in. Deleting your account deletes the workspace and everything the team made in it, for all of them. They get an e-mail. Confirm again if that is what you want.'],
  banned: [409, 'This account was suspended and cannot be deleted. Write to support if you think this is a mistake.'],
} as const;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.confirm !== 'string') return fail(400, 'Send { confirm } with the e-mail of the account.');

  const key = `delete-account:${auth.userId}`;
  const wait = await retryAfter(env, key, MAX_TRIES);
  if (wait) return failCode(429, 'rate_limited', 'Too many tries. Please wait a little.', {}, { 'Retry-After': String(wait) });
  await bump(env, key, 3600);

  const refusal = await deleteRefusal(env, auth.userId, b.confirm, b.teamOk === true);
  if (refusal) {
    const [status, message] = MESSAGES[refusal];
    return failCode(status, refusal, message);
  }
  await deleteAccount(env, auth.userId);
  return json({ ok: true }, 200, { 'Set-Cookie': clearedSessionCookie(request), 'Cache-Control': 'no-store' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
