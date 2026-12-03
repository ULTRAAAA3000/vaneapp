/**
 * Promotion, the author's side: the invite link and its numbers, the application ("I told people about Vane, here is the proof") and
 * the reports people send about a public profile. The admin side is functions/api/admin/profile-requests.ts.
 * Nothing here is shown on a public page.
 */
import type { Env } from '../../../types';
import { publicHttpsUrl } from './netsafe';
import { textProblem } from './moderation';
import { ownedImageKey } from './profiles';

export const MAX_MESSAGE = 500;
export const MAX_REPLY = 300;
export const MAX_REPORT_DETAILS = 1000;
/** how many applications one person can send in 30 days, so a refused one can be sent again but nobody floods the admin */
export const APPLICATIONS_PER_30_DAYS = 5;

// ───────────────────────── the invite link ─────────────────────────

/** The value of utm_source on an author's invite link. Built from the account id, so it survives a change of handle. */
export const refCode = (userId: string): string => `ref-${userId.replace(/-/g, '').slice(0, 8).toLowerCase()}`;

export const refUrl = (site: string, userId: string): string => `${site}/?utm_source=${refCode(userId)}`;

export interface ReferralStats { code: string; clicks: number; signups: number }

/**
 * People who came through the link: `clicks` = different browsers that opened a page with it, `signups` = accounts whose FIRST visit came
 * through it. Browsers that send Do-Not-Track are not counted by the page tracker, so the numbers are a floor.
 */
export async function referralStats(env: Env, userId: string): Promise<ReferralStats> {
  const code = refCode(userId);
  const [clicks, signups] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(DISTINCT visitor_id) AS n FROM web_views WHERE utm_source = ?1').bind(code),
    env.DB.prepare('SELECT COUNT(*) AS n FROM user_attribution WHERE utm_source = ?1').bind(code),
  ]);
  return { code, clicks: (clicks.results[0] as { n: number } | undefined)?.n ?? 0, signups: (signups.results[0] as { n: number } | undefined)?.n ?? 0 };
}

// ───────────────────────── the application ─────────────────────────

export interface ApplicationRow {
  id: string;
  user_id: string;
  proof_url: string;
  screenshot_key: string | null;
  message: string;
  status: 'pending' | 'approved' | 'rejected';
  reply: string;
  created_at: number;
  decided_at: number | null;
}

export const latestApplication = (env: Env, userId: string): Promise<ApplicationRow | null> =>
  env.DB.prepare('SELECT * FROM promo_applications WHERE user_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1').bind(userId).first<ApplicationRow>();

/** null = the person can send one now, otherwise why not (shown as is). */
export async function applyBlocker(env: Env, userId: string): Promise<{ code: 'pending' | 'approved' | 'limit'; message: string } | null> {
  const last = await latestApplication(env, userId);
  if (last?.status === 'pending') return { code: 'pending', message: 'Your application is already being reviewed.' };
  if (last?.status === 'approved') return { code: 'approved', message: 'Your application was approved. Thank you!' };
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM promo_applications WHERE user_id = ?1 AND created_at > unixepoch() - 2592000').bind(userId).first<{ n: number }>();
  if ((recent?.n ?? 0) >= APPLICATIONS_PER_30_DAYS) return { code: 'limit', message: 'You have sent several applications this month. Please wait a few days.' };
  return null;
}

export interface ApplicationInput { proofUrl: string; screenshotKey: string | null; message: string }

/** The person's request, checked. Needs a link to the post or a screenshot (or both). */
export async function parseApplication(env: Env, userId: string, b: Record<string, unknown>): Promise<{ ok: true; value: ApplicationInput } | { ok: false; error: string }> {
  let proofUrl = '';
  if (typeof b.proofUrl === 'string' && b.proofUrl.trim() !== '') {
    const url = publicHttpsUrl(b.proofUrl.trim());
    if (!url) return { ok: false, error: 'The link to your post must be a public https address.' };
    proofUrl = url;
  }
  const shot = await ownedImageKey(env, userId, b.screenshotKey);
  if (!shot.ok) return { ok: false, error: 'Upload the screenshot first, then send the application.' };
  if (!proofUrl && !shot.key) return { ok: false, error: 'Add a link to your post or a screenshot.' };
  const message = typeof b.message === 'string' ? b.message.trim().slice(0, MAX_MESSAGE) : '';
  const bad = textProblem(env, message);
  if (bad) return { ok: false, error: bad };
  return { ok: true, value: { proofUrl, screenshotKey: shot.key, message } };
}

export async function createApplication(env: Env, userId: string, v: ApplicationInput): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO promo_applications (id, user_id, proof_url, screenshot_key, message) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, userId, v.proofUrl, v.screenshotKey, v.message).run();
  return id;
}

// ───────────────────────── reports ─────────────────────────

export const REPORT_REASONS: Record<string, string> = {
  spam: 'Spam or scam',
  offensive: 'Offensive or hateful content',
  impersonation: 'Pretends to be someone else',
  illegal: 'Illegal content',
  other: 'Something else',
};

export const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '';
