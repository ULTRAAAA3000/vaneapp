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
