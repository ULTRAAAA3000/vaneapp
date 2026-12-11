/**
 * Guest mode: try Vane with no sign-up. "Continue as a guest" (the login page) creates a real users/subscriptions row on the
 * 'guest' plan straight away, no email needed. Its numbers (posts, channels, AI credits, storage) are edited like any other
 * plan in /admin → Plans, row "guest". Which modules a guest account may NOT use is edited in /admin → Guests
 * (settings.guest_off), the same lock mechanism Beta uses (see lib/beta.ts), scoped to modules only.
 *
 * A guest's subscription has a current_period_end (settings.guest_days from sign-up); once it passes, resolveSubscription()
 * quietly serves the Free Trial limits instead, same as an expired paid plan.
 */
import type { Env } from '../../../types';
import { requireUser } from './auth';
import { grantBetaOnSignup } from './beta';
import { deleteAccount } from './accountdelete';
import { getPlan } from './catalog';
import { failCode } from './http';
import { MODULES } from './modules';
import type { Subscription } from './plans';
import { getSettings } from './settings';
import { loadSubscription } from './usage';

export const GUEST_PLAN_ID = 'guest';
const DAY = 86400;

export interface GuestFeature { key: string; id: string; name: string; group: string; about: string }

export function guestFeatures(): GuestFeature[] {
  return MODULES.map((m) => ({ key: `module:${m.id}`, id: m.id, name: m.name, group: m.group, about: m.about }));
}

/** The keys of `raw` (the stored comma-separated list) that are real modules, in MODULES order. Anything else is dropped. */
export function parseGuestLocked(raw: string): string[] {
  const asked = new Set(raw.split(',').map((x) => x.trim()));
  return guestFeatures().map((f) => f.key).filter((k) => asked.has(k));
}

export async function guestLockedKeys(env: Env): Promise<string[]> {
  return parseGuestLocked((await getSettings(env)).guest_off);
}

export const isGuestSub = (sub: Pick<Subscription, 'plan' | 'lapsed'>): boolean => sub.plan === GUEST_PLAN_ID && !sub.lapsed;

export const notAGuestFeature = (name: string): Response =>
  failCode(403, 'guest_locked', `${name} needs a full account. Create one (free) to unlock it.`, {});

/** The answer for a module's API when the signed-in person is a guest and the module is locked for guests; null = carry on. */
export async function guestModuleBlock(env: Env, request: Request, moduleId: string): Promise<Response | null> {
  const key = `module:${moduleId}`;
  if (!(await guestLockedKeys(env)).includes(key)) return null;
  const auth = await requireUser(request, env);
  if (!auth.ok) return null;   // not signed in: the route itself answers 401
  const sub = await loadSubscription(env, auth.userId);
  if (!isGuestSub(sub)) return null;
  return notAGuestFeature(guestFeatures().find((f) => f.id === moduleId)?.name ?? moduleId);
}

/** Gives `userId` the Guest plan for `days`. false = the Guest plan is missing/switched off, or the account already has a subscription. */
export async function grantGuest(env: Env, userId: string, days: number, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const plan = await getPlan(env, GUEST_PLAN_ID);
  if (!plan || plan.kind !== 'plan' || !plan.isActive) return false;
  const r = await env.DB
    .prepare(
      `INSERT INTO subscriptions (user_id, plan, api_addon, status, current_period_end, overage_enabled, provider, created_at, updated_at)
       VALUES (?1, ?2, 0, 'active', ?3, 0, 'manual', ?4, ?4) ON CONFLICT(user_id) DO NOTHING`,
    )
    .bind(userId, GUEST_PLAN_ID, now + days * DAY, now)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

// ── a guest is told apart by its synthesised address: no flag column, so nothing to migrate
export const GUEST_EMAIL_SUFFIX = '@guest.vaneapp.dev';
export const isGuestEmail = (email: string): boolean => email.toLowerCase().endsWith(GUEST_EMAIL_SUFFIX);

export interface GuestInfo {
  /** unix seconds the guest plan ends (null: no end) */
  endsAt: number | null;
  daysLeft: number | null;
  /** the guest plan is over: the account serves the Free Trial limits, and is deleted two weeks later */
  lapsed: boolean;
  /** module ids a guest may not use (admin → Guests) */
  locked: string[];
}

/** What the dashboard shows a guest; null for everybody else. */
export async function guestInfoFor(env: Env, userId: string, email: string, now = Math.floor(Date.now() / 1000)): Promise<GuestInfo | null> {
  if (!isGuestEmail(email)) return null;
  const row = await env.DB.prepare('SELECT plan, current_period_end FROM subscriptions WHERE user_id = ?1').bind(userId).first<{ plan: string; current_period_end: number | null }>();
  const onPlan = row?.plan === GUEST_PLAN_ID;
  const endsAt = onPlan ? row.current_period_end : null;
  const lapsed = !onPlan || (endsAt !== null && endsAt <= now);
  const locked = lapsed ? [] : (await guestLockedKeys(env)).map((k) => k.replace(/^module:/, ''));
  return { endsAt, daysLeft: endsAt === null || lapsed ? null : Math.max(1, Math.ceil((endsAt - now) / DAY)), lapsed, locked };
}

/** The guest account of this request (a session whose user has a synthesised address), or null. */
export async function guestIdOf(env: Env, request: Request): Promise<string | null> {
  const auth = await requireUser(request, env);
  if (!auth.ok) return null;
  const u = await env.DB.prepare('SELECT email, password_hash FROM users WHERE id = ?1').bind(auth.userId).first<{ email: string; password_hash: string | null }>();
  return u && u.password_hash === null && isGuestEmail(u.email) ? auth.userId : null;
}

export type ClaimResult = { ok: true } | { ok: false; reason: 'taken' | 'gone' };

/**
 * A guest becomes a real account: the same row (so the channels, posts and drafts stay) gets a real address and password, and the guest
 * plan is taken off, so the account starts like any new one (Free Trial, or Beta while Beta mode is on). Only a row that is still a guest
 * (no password, synthesised address) can be claimed.
 */
export async function claimGuest(env: Env, id: string, u: { email: string; passwordHash: string; name: string | null; timezone: string }): Promise<ClaimResult> {
  try {
    const r = await env.DB
      .prepare("UPDATE users SET email = ?2, password_hash = ?3, name = ?4, timezone = ?5 WHERE id = ?1 AND password_hash IS NULL AND email LIKE '%' || ?6")
      .bind(id, u.email, u.passwordHash, u.name, u.timezone, GUEST_EMAIL_SUFFIX)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) return { ok: false, reason: 'gone' };
  } catch (err) {
    if (err instanceof Error && /UNIQUE/i.test(err.message)) return { ok: false, reason: 'taken' };
    throw err;
  }
  await env.DB.prepare("DELETE FROM subscriptions WHERE user_id = ?1 AND plan = ?2").bind(id, GUEST_PLAN_ID).run();
  await grantBetaOnSignup(env, id).catch(() => false);
  return { ok: true };
}

/** Guest accounts whose plan ended more than `graceDays` ago are deleted with everything they made (best effort, `limit` a run). Returns how many. */
export async function purgeGuests(env: Env, now = Math.floor(Date.now() / 1000), graceDays = 14, limit = 20): Promise<number> {
  const cutoff = now - graceDays * DAY;
  let rows: { id: string }[];
  try {
    rows = (await env.DB
      .prepare(
        `SELECT u.id FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id
          WHERE u.password_hash IS NULL AND u.email LIKE '%' || ?1
            AND (s.user_id IS NULL OR (s.provider = 'manual' AND s.current_period_end IS NOT NULL))
            AND COALESCE(s.current_period_end, u.created_at) <= ?2
          LIMIT ?3`,
      )
      .bind(GUEST_EMAIL_SUFFIX, cutoff, limit)
      .all<{ id: string }>()).results;
  } catch { return 0; }
  let n = 0;
  for (const r of rows) { try { await deleteAccount(env, r.id); n++; } catch { /* next run */ } }
  return n;
}
