/**
 * GET  /api/profile/promo — the promotion block of the /profile page: your invite link with its numbers, and your latest application.
 * POST /api/profile/promo { proofUrl?, screenshotKey?, message? } — send an application: the proof that you told people about Vane
 *                         (a link to the post and / or an uploaded screenshot). One at a time; the admin approves or turns it down.
 * Needs a saved profile (a handle). Nothing here reveals whether the admin pinned the profile.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { applyBlocker, createApplication, latestApplication, parseApplication, referralStats, refUrl, type ApplicationRow } from '../lib/applications';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { ROOT_DOMAIN, siteOf } from '../lib/hosts';
import { getOwnProfile } from '../lib/profiles';
import { isMissingTable } from '../lib/socials';

const MIGRATE = 'The promotion tables are missing. Run: npm run db:migrate:authors';

const origin = (request: Request): string => {
  const url = new URL(request.url);
  return siteOf(url.hostname) === 'other' ? url.origin : `https://${ROOT_DOMAIN}`;
};

function view(row: ApplicationRow | null) {
  if (!row) return null;
  return {
    status: row.status,
    proofUrl: row.proof_url,
    screenshotKey: row.screenshot_key,
    message: row.message,
    reply: row.status === 'rejected' ? row.reply : '',
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const profile = await getOwnProfile(env, auth.userId);
  if (!profile) return json({ ok: true, hasProfile: false });
  try {
    const referral = await referralStats(env, auth.userId);
    const blocker = await applyBlocker(env, auth.userId);
    return json({
      ok: true,
      hasProfile: true,
      referral: { url: refUrl(origin(request), auth.userId), clicks: referral.clicks, signups: referral.signups },
      application: view(await latestApplication(env, auth.userId)),
      canApply: blocker === null,
    });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, MIGRATE);
    throw err;
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  if (!(await getOwnProfile(env, auth.userId))) return failCode(409, 'no_profile', 'Set up your profile first, then send the application.');
  try {
    const blocked = await applyBlocker(env, auth.userId);
    if (blocked) return failCode(409, blocked.code, blocked.message);
    const v = await parseApplication(env, auth.userId, b);
    if (!v.ok) return fail(400, v.error);
    await createApplication(env, auth.userId, v.value);
    return json({ ok: true, application: view(await latestApplication(env, auth.userId)), canApply: false }, 201);
  } catch (err) {
    if (isMissingTable(err)) return fail(503, MIGRATE);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
