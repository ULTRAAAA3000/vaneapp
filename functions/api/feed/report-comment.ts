/**
 * POST /api/feed/report-comment  { commentId, reason, details? }   (sign-in required)   → 200 { ok: true }
 *
 * Reports a comment or reply; the admin sees it in /admin → Reports → Comments. One report per person per comment (a second one answers "ok" and
 * stores nothing), and not your own comment. The reasons are the ones of post reports. The rules are in lib/commentmoderation.ts.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { clean } from '../lib/applications';
import { requireUser } from '../lib/auth';
import { NEEDS_MIGRATION, reportComment } from '../lib/commentmoderation';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { MAX_REPORT_DETAILS, POST_REPORT_REASONS } from '../lib/postmoderation';
import { isMissingTable } from '../lib/socials';
import { bump, retryAfter } from '../lib/throttle';

const PER_HOUR = 20;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.commentId !== 'string' || !UUID_RE.test(b.commentId)) return fail(400, 'Send { commentId, reason }.');
  const reason = typeof b.reason === 'string' && Object.prototype.hasOwnProperty.call(POST_REPORT_REASONS, b.reason) ? b.reason : '';
  if (!reason) return fail(400, 'Choose what is wrong with the comment.');

  const key = `commentreport:${auth.userId}`;
  if (await retryAfter(env, key, PER_HOUR)) return failCode(429, 'slow_down', 'Too many reports in a short time. Please try again later.');
  await bump(env, key, 3600);

  try {
    const r = await reportComment(env, auth.userId, b.commentId, reason, clean(b.details, MAX_REPORT_DETAILS));
    return r.ok ? json({ ok: true }) : fail(r.status, r.error);
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
