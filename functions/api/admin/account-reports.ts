/**
 * Reports on accounts, admin side (/admin → Reports, under the reported posts).
 *
 * GET /api/admin/account-reports   → { ok, open, accounts: [one entry per reported account, with its reports], banned: [bans in force] }
 * PUT /api/admin/account-reports { action, userId, reason?, days?, hide? }
 *   'dismiss'   close the open reports
 *   'warn'      reason is required; the author reads it in Activity
 *   'ban'       reason is required; days: 1..3650, or null for a permanent ban; hide: true also takes the public page off
 *   'unban'     lift the ban
 *   'hide'      take the public page off
 * The rules are in lib/accountmoderation.ts.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import {
  accountExists, banAccount, dismissAccountReports, hideAccount, isBanDays, listAccountReports, listBans, NEEDS_MIGRATION, unbanAccount, warnAccount,
} from '../lib/accountmoderation';
import { audit, requireAdmin } from '../lib/admin';
import { clean } from '../lib/applications';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { MAX_MOD_REASON } from '../lib/postmoderation';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  try {
    const [accounts, banned] = await Promise.all([listAccountReports(env), listBans(env)]);
    return json({ ok: true, open: accounts.filter((a) => a.status === 'open').length, accounts, banned });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is required.');
  const userId = b.userId;
  const reason = clean(b.reason, MAX_MOD_REASON);

  try {
    if (!(await accountExists(env, userId))) return fail(404, 'No such account.');
    if (b.action === 'dismiss') {
      if (!(await dismissAccountReports(env, userId))) return fail(404, 'No open reports for this account.');
    } else if (b.action === 'warn') {
      if (!reason) return fail(400, 'Write what the warning is for.');
      await warnAccount(env, userId, reason);
    } else if (b.action === 'ban') {
      if (!reason) return fail(400, 'Write why the account is banned.');
      if (!isBanDays(b.days)) return fail(400, 'days must be a whole number from 1 to 3650, or null for a permanent ban.');
      await banAccount(env, userId, b.days, reason, b.hide === true);
    } else if (b.action === 'unban') {
      if (!(await unbanAccount(env, userId))) return fail(404, 'This account is not banned.');
    } else if (b.action === 'hide') {
      await hideAccount(env, userId);
    } else {
      return fail(400, "action must be 'dismiss', 'warn', 'ban', 'unban' or 'hide'.");
    }
    await audit(env, request, `account.${b.action}`, userId, { reason, days: b.days, hide: b.hide === true });
    return json({ ok: true });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
