/**
 * Moderation of accounts (/admin → Reports). People report a public profile on /report (profile_reports); the admin can:
 *
 *   - dismiss     the account is fine: its open reports are closed;
 *   - warn        the author reads the warning and what it is for in Activity (account_warnings);
 *   - ban         for a number of days or permanently, with a reason. Every session ends at once, and until the ban is over the account
 *                 cannot sign in (the sign-in page shows a window with the term and the reason), use its API keys or publish (lib/bans.ts).
 *                 `hide: true` also takes the public page and its posts off the site (the same switch as Admin → Profiles; unbanning
 *                 does not bring the page back by itself);
 *   - unban       lift the ban early;
 *   - hide        only take the public page off.
 */
import type { Env } from '../../../types';
import { REPORT_REASONS } from './applications';
import { setPromo } from './profilepromo';

export const NEEDS_MIGRATION = 'Account moderation is not set up yet. Run: npm run db:migrate:account-moderation';
export const MAX_BAN_DAYS = 3650;

/** null = permanent; a whole number of days from 1 to MAX_BAN_DAYS. Anything else is refused, so nobody is banned for ever by a typo. */
export const isBanDays = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_BAN_DAYS);

const closeReports = (env: Env, userId: string, status: 'dismissed' | 'actioned') =>
  env.DB.prepare(`UPDATE profile_reports SET status = ?2, handled_at = unixepoch() WHERE profile_user_id = ?1 AND status = 'open'`).bind(userId, status);

export const accountExists = async (env: Env, userId: string): Promise<boolean> =>
  !!(await env.DB.prepare('SELECT 1 AS x FROM users WHERE id = ?1').bind(userId).first());

export async function dismissAccountReports(env: Env, userId: string): Promise<boolean> {
  return ((await closeReports(env, userId, 'dismissed').run()).meta?.changes ?? 0) > 0;
}

export async function warnAccount(env: Env, userId: string, reason: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO account_warnings (id, user_id, reason) VALUES (?1, ?2, ?3)').bind(crypto.randomUUID(), userId, reason),
    closeReports(env, userId, 'actioned'),
  ]);
}

export async function banAccount(env: Env, userId: string, days: number | null, reason: string, hide: boolean): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB
      .prepare(
        `INSERT INTO account_bans (user_id, reason, until_at, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(user_id) DO UPDATE SET reason = ?2, until_at = ?3, created_at = ?4`,
      )
      .bind(userId, reason, days === null ? null : now + days * 86400, now),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(userId),   // signed in right now? Not any more.
    closeReports(env, userId, 'actioned'),
  ]);
  if (hide) await hideAccount(env, userId);
}

export async function unbanAccount(env: Env, userId: string): Promise<boolean> {
  return ((await env.DB.prepare('DELETE FROM account_bans WHERE user_id = ?1').bind(userId).run()).meta?.changes ?? 0) > 0;
}

export async function hideAccount(env: Env, userId: string): Promise<void> {
  await setPromo(env, userId, { hidden: true });
  await closeReports(env, userId, 'actioned').run();
}

// ───────────────────────── the admin's list ─────────────────────────

interface ReportRow {
  user_id: string; reason: string; details: string; status: string; created_at: number; handle: string | null; name: string | null; email: string;
  warnings: number; ban_reason: string | null; ban_until: number | null; hidden: number;
}

export interface ReportedAccount {
  userId: string;
  handle: string | null;
  name: string;
  email: string;
  /** 'open' while at least one report waits for a decision */
  status: 'open' | 'dismissed' | 'actioned';
  warnings: number;
  ban: { reason: string; until: number | null } | null;
  hidden: boolean;
  reports: { reason: string; details: string; createdAt: number }[];
}

const IN_FORCE = '(b.until_at IS NULL OR b.until_at > unixepoch())';

/** Reported accounts, one entry per account, the ones that wait for a decision first. */
export async function listAccountReports(env: Env): Promise<ReportedAccount[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT r.profile_user_id AS user_id, r.reason, r.details, r.status, r.created_at, p.handle, p.name, u.email,
              (SELECT COUNT(*) FROM account_warnings w WHERE w.user_id = r.profile_user_id) AS warnings,
              b.reason AS ban_reason, b.until_at AS ban_until, COALESCE(m.hidden, 0) AS hidden
         FROM profile_reports r
         JOIN users u ON u.id = r.profile_user_id
         LEFT JOIN profiles p ON p.user_id = r.profile_user_id
         LEFT JOIN profile_promos m ON m.user_id = r.profile_user_id
         LEFT JOIN account_bans b ON b.user_id = r.profile_user_id AND ${IN_FORCE}
        ORDER BY (r.status = 'open') DESC, r.created_at DESC
        LIMIT 300`,
    )
    .all<ReportRow>();
  const byUser = new Map<string, ReportedAccount>();
  for (const r of results) {
    let e = byUser.get(r.user_id);
    if (!e) {
      e = {
        userId: r.user_id, handle: r.handle, name: r.name || r.handle || r.email, email: r.email, status: r.status as ReportedAccount['status'],
        warnings: r.warnings, ban: r.ban_reason === null ? null : { reason: r.ban_reason, until: r.ban_until }, hidden: r.hidden === 1, reports: [],
      };
      byUser.set(r.user_id, e);
    }
    e.reports.push({ reason: REPORT_REASONS[r.reason] ?? r.reason, details: r.details, createdAt: r.created_at });
  }
  return [...byUser.values()];
}

export async function listBans(env: Env): Promise<{ userId: string; handle: string | null; email: string; reason: string; until: number | null; createdAt: number }[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT b.user_id, b.reason, b.until_at, b.created_at, p.handle, u.email FROM account_bans b JOIN users u ON u.id = b.user_id
         LEFT JOIN profiles p ON p.user_id = b.user_id WHERE ${IN_FORCE} ORDER BY b.created_at DESC LIMIT 200`,
    )
    .all<{ user_id: string; reason: string; until_at: number | null; created_at: number; handle: string | null; email: string }>();
  return results.map((r) => ({ userId: r.user_id, handle: r.handle, email: r.email, reason: r.reason, until: r.until_at, createdAt: r.created_at }));
}
