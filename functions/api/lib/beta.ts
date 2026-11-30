/**
 * Beta mode: a free plan for the test period, run from /admin → Beta.
 *
 *   The plan      the catalog row `beta` (schema.sql seeds it with Pro's numbers). Its prices, features and EVERY limit (channels, posts a
 *                 month, API posts, AI credits, storage, overage) are edited like any other plan in /admin → Plans. It is never on the
 *                 public price list and never for sale (price 0).
 *   The switch    settings.beta_mode. On: every pay button says "Public in Beta" and the checkout refuses, and each new account gets the
 *                 Beta plan for settings.beta_days (see grantBetaOnSignup, called by both sign-up paths). Off: nothing is taken away,
 *                 Beta accounts keep their plan until it ends.
 *   The length    current_period_end of the subscription. When it passes, resolveSubscription() serves the Free Trial limits again.
 *   Early Bird    a Beta tester (beta_testers row) pays settings.beta_discount_percent less at checkout, for life. The status is given at sign-up
 *                 while Beta mode and settings.beta_earlybird are on, and the admin can switch it off or on for one account in /admin → Users.
 *                 Switching the setting off only stops NEW sign-ups from getting it; accounts that have it keep it.
 *   The locks     settings.beta_off: what a Beta account may NOT use, one key per feature (module:<id>, integration:<id>, network:<id>).
 *                 They bind only accounts on the active Beta plan, never anybody else. Enforced in functions/_middleware.ts (modules
 *                 behind a session), lib/apikeys.ts (integrations and modules behind an API key) and the channel routes (networks).
 */
import type { Env } from '../../../types';
import { failCode } from './http';
import { getPlan } from './catalog';
import { INTEGRATION_IDS, INTEGRATION_NAMES } from './integrations';
import { MODULES } from './modules';
import { NETWORKS } from './networks';
import type { Subscription } from './plans';
import { getSettings } from './settings';
import { loadSubscription } from './usage';
import { requireUser } from './auth';

export const BETA_PLAN_ID = 'beta';
const DAY = 86400;

export type BetaKind = 'module' | 'integration' | 'network';
export interface BetaFeature { key: string; kind: BetaKind; id: string; name: string; group: string; about: string }

/** Everything the admin can lock for the Beta plan, in the order the admin shows it. */
export function betaFeatures(): BetaFeature[] {
  return [
    ...MODULES.map((m): BetaFeature => ({ key: `module:${m.id}`, kind: 'module', id: m.id, name: m.name, group: m.group, about: m.about })),
    ...INTEGRATION_IDS.map((id): BetaFeature => ({
      key: `integration:${id}`, kind: 'integration', id, name: INTEGRATION_NAMES[id], group: 'Integrations',
      about: id === 'api' ? 'Requests that come straight from scripts, curl and anything not listed here.' : `Requests that come from ${INTEGRATION_NAMES[id]}.`,
    })),
    ...NETWORKS.filter((n) => n.implemented).map((n): BetaFeature => ({
      key: `network:${n.id}`, kind: 'network', id: n.id, name: n.name, group: n.product === 'studio' ? 'Studio networks' : 'Networks',
      about: 'Connecting a new channel and posting to it.',
    })),
  ];
}

/** The keys of `raw` (the stored comma-separated list) that are real features, in the admin's order. Anything else is dropped. */
export function parseLocked(raw: string): string[] {
  const asked = new Set(raw.split(',').map((x) => x.trim()));
  return betaFeatures().map((f) => f.key).filter((k) => asked.has(k));
}

export async function lockedKeys(env: Env): Promise<string[]> {
  return parseLocked((await getSettings(env)).beta_off);
}

/** Is this subscription the Beta plan, running right now? (A Beta plan that ended has already fallen back to the Free Trial.) */
export const isBetaSub = (sub: Pick<Subscription, 'plan' | 'lapsed'>): boolean => sub.plan === BETA_PLAN_ID && !sub.lapsed;

/** Whole days left, counted up (the last day still says 1); null for a Beta plan with no end date. */
export const daysLeft = (endsAt: number | null, now: number): number | null => (endsAt === null ? null : Math.max(0, Math.ceil((endsAt - now) / DAY)));

export interface BetaInfo { active: boolean; endsAt: number | null; daysLeft: number | null; locked: string[] }

/** What the signed-in person's pages need: whether they are on Beta, until when, and what is locked for them. */
export async function betaInfoFor(env: Env, userId: string, now = Math.floor(Date.now() / 1000)): Promise<BetaInfo> {
  const sub = await loadSubscription(env, userId, now);
  if (!isBetaSub(sub)) return { active: false, endsAt: null, daysLeft: null, locked: [] };
  return { active: true, endsAt: sub.currentPeriodEnd, daysLeft: daysLeft(sub.currentPeriodEnd, now), locked: await lockedKeys(env) };
}

/** Is `key` locked for this account? Costs nothing (no database read) while the admin has not locked that key for anybody. */
export async function isLockedFor(env: Env, userId: string, key: string, sub?: Subscription): Promise<boolean> {
  if (!(await lockedKeys(env)).includes(key)) return false;
  return isBetaSub(sub ?? (await loadSubscription(env, userId)));
}

export const notInBeta = (name: string, key: string): Response =>
  failCode(403, 'not_in_beta', `${name} is not included in the Beta plan.`, { feature: key });

/** The refusal for `key` when it is locked for this Beta account; null = carry on. */
export async function betaBlock(env: Env, userId: string, key: string, sub?: Subscription): Promise<Response | null> {
  if (!(await isLockedFor(env, userId, key, sub))) return null;
  return notInBeta(betaFeatures().find((f) => f.key === key)?.name ?? key, key);
}

/** The answer for a module's API when the signed-in person is on Beta and the module is locked for it; null = carry on. */
export async function betaModuleBlock(env: Env, request: Request, moduleId: string): Promise<Response | null> {
  const key = `module:${moduleId}`;
  if (!(await lockedKeys(env)).includes(key)) return null;
  const auth = await requireUser(request, env);
  return auth.ok ? betaBlock(env, auth.userId, key) : null;   // not signed in: the route itself answers 401
}

/** The answer for connecting or posting to a network when it is locked for this Beta account; null = carry on. */
export const betaNetworkBlock = (env: Env, userId: string, networkId: string): Promise<Response | null> => betaBlock(env, userId, `network:${networkId}`);

/**
 * Gives `userId` the Beta plan for `days` (no row is overwritten: an account that already has a plan keeps it).
 * false = nothing was given (the Beta plan is missing or switched off in /admin → Plans, or the account already had a subscription).
 */
export async function grantBeta(env: Env, userId: string, days: number, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const plan = await getPlan(env, BETA_PLAN_ID);
  if (!plan || plan.kind !== 'plan' || !plan.isActive) return false;
  const r = await env.DB
    .prepare(
      `INSERT INTO subscriptions (user_id, plan, api_addon, status, current_period_end, overage_enabled, provider, created_at, updated_at)
       VALUES (?1, ?2, 0, 'active', ?3, 0, 'manual', ?4, ?4) ON CONFLICT(user_id) DO NOTHING`,
    )
    .bind(userId, BETA_PLAN_ID, now + days * DAY, now)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

export interface EarlyBird { active: boolean; since: number | null; source: string | null }

/** Does this account hold the Early Bird status? A database that has not been given the beta_testers table yet simply has nobody who does. */
export async function earlyBirdOf(env: Env, userId: string): Promise<EarlyBird> {
  try {
    const row = await env.DB.prepare('SELECT granted_at, source, revoked_at FROM beta_testers WHERE user_id = ?1').bind(userId).first<{ granted_at: number; source: string; revoked_at: number | null }>();
    return row ? { active: row.revoked_at === null, since: row.granted_at, source: row.source } : { active: false, since: null, source: null };
  } catch {
    return { active: false, since: null, source: null };
  }
}

/** The percentage off at checkout for this account: the admin's Early Bird percentage for a Beta tester, 0 for everybody else. */
export async function earlyBirdPercent(env: Env, userId: string): Promise<number> {
  return (await earlyBirdOf(env, userId)).active ? (await getSettings(env)).beta_discount_percent : 0;
}

/** Gives (or takes away, enabled = false) the Early Bird status of one account. A revoked account stays on record, so it is not given back by itself. */
export async function setEarlyBird(env: Env, userId: string, enabled: boolean, source: 'signup' | 'admin', now = Math.floor(Date.now() / 1000)): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO beta_testers (user_id, granted_at, source, revoked_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(user_id) DO UPDATE SET revoked_at = excluded.revoked_at, source = excluded.source, granted_at = CASE WHEN excluded.revoked_at IS NULL THEN excluded.granted_at ELSE beta_testers.granted_at END`,
    )
    .bind(userId, now, source, enabled ? null : now)
    .run();
}

/** What the sign-up form offers while Beta mode is on: the free days and the Early Bird percentage (0 = no discount); null = no offer. */
export async function betaOffer(env: Env): Promise<{ days: number; percent: number } | null> {
  const s = await getSettings(env);
  if (!s.beta_mode) return null;
  const plan = await getPlan(env, BETA_PLAN_ID);
  const days = plan && plan.kind === 'plan' && plan.isActive ? s.beta_days : 0;
  const percent = s.beta_earlybird ? s.beta_discount_percent : 0;
  return days || percent ? { days, percent } : null;
}

/**
 * Called right after a new account is created: with Beta mode on, the account starts on the Beta plan and, if the Early Bird setting is on,
 * becomes a Beta tester. Never throws: sign-up must not fail over it. true = the Beta plan was given.
 */
export async function grantBetaOnSignup(env: Env, userId: string): Promise<boolean> {
  let s;
  try {
    s = await getSettings(env);
  } catch {
    return false;
  }
  if (!s.beta_mode) return false;
  let given = false;
  try {
    given = await grantBeta(env, userId, s.beta_days);
  } catch (err) {
    console.error('beta grant failed', err instanceof Error ? err.message : 'unknown');
  }
  if (s.beta_earlybird) {
    try {
      await setEarlyBird(env, userId, true, 'signup');
    } catch (err) {
      console.error('beta early bird failed', err instanceof Error ? err.message : 'unknown');
    }
  }
  return given;
}
