/**
 * GET /api/admin/beta   → { settings: { enabled, days, earlyBird, discountPercent }, features: [{ key, kind, id, name, group, about, locked }], plan, accounts, holders }
 * PUT /api/admin/beta   { enabled?, days?, earlyBird?, discountPercent?, locked? }   Beta mode on/off, how many days a Beta plan lasts, whether new sign-ups become
 *                       Beta testers with the Early Bird price (and how many percent off), and the keys the Beta plan does NOT include
 *
 * The plan's own numbers (prices, posts, API posts, AI credits, channels, storage, overage) are edited in /admin → Plans, row "beta".
 * What this screen adds is the switch, the length and the lock list (see lib/beta.ts). Nothing is deleted by switching Beta mode off.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { BETA_PLAN_ID, betaFeatures, lockedKeys } from '../lib/beta';
import { getPlan } from '../lib/catalog';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { getSettings, invalidateSettings, saveSettings } from '../lib/settings';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  invalidateSettings();
  const s = await getSettings(env);
  const locked = new Set(await lockedKeys(env));
  const plan = await getPlan(env, BETA_PLAN_ID);
  const now = Math.floor(Date.now() / 1000);
  const count = await env.DB
    .prepare(`SELECT COUNT(*) n FROM subscriptions WHERE plan = ?1 AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?2)`)
    .bind(BETA_PLAN_ID, now)
    .first<{ n: number }>();
  const holders = await env.DB.prepare('SELECT COUNT(*) n FROM beta_testers WHERE revoked_at IS NULL').first<{ n: number }>().catch(() => null);   // no table yet: nobody
  return json({
    ok: true,
    settings: { enabled: s.beta_mode, days: s.beta_days, earlyBird: s.beta_earlybird, discountPercent: s.beta_discount_percent },
    holders: holders?.n ?? 0,
    features: betaFeatures().map((f) => ({ ...f, locked: locked.has(f.key) })),
    plan: plan ? { exists: true, name: plan.name, active: plan.isActive, limits: plan.limits } : { exists: false, name: 'Beta', active: false, limits: {} },
    accounts: count?.n ?? 0,
  });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Send a JSON object.');

  const patch: Record<string, unknown> = {};
  if (b.enabled !== undefined) {
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    patch.beta_mode = b.enabled;
  }
  if (b.days !== undefined) {
    if (typeof b.days !== 'number' || !Number.isInteger(b.days) || b.days < 1 || b.days > 3650) return fail(400, 'days must be a whole number from 1 to 3650.');
    patch.beta_days = b.days;
  }
  if (b.earlyBird !== undefined) {
    if (typeof b.earlyBird !== 'boolean') return fail(400, 'earlyBird must be true or false.');
    patch.beta_earlybird = b.earlyBird;
  }
  if (b.discountPercent !== undefined) {
    if (typeof b.discountPercent !== 'number' || !Number.isInteger(b.discountPercent) || b.discountPercent < 1 || b.discountPercent > 90) return fail(400, 'discountPercent must be a whole number from 1 to 90.');
    patch.beta_discount_percent = b.discountPercent;
  }
  if (b.locked !== undefined) {
    const valid = new Set(betaFeatures().map((f) => f.key));
    if (!Array.isArray(b.locked) || !b.locked.every((k) => typeof k === 'string' && valid.has(k))) return fail(400, 'locked must be a list of feature keys from this screen.');
    const asked = new Set(b.locked as string[]);
    patch.beta_off = betaFeatures().map((f) => f.key).filter((k) => asked.has(k)).join(',');
  }
  if (!Object.keys(patch).length) return fail(400, 'Nothing to change.');
  if (patch.beta_mode === true) {
    const plan = await getPlan(env, BETA_PLAN_ID);
    if (!plan || plan.kind !== 'plan' || !plan.isActive) return fail(409, 'The Beta plan is missing or switched off. Create it in Plans first (re-run schema.sql: it seeds the row "beta").');
  }

  const err = await saveSettings(env, patch);
  if (err) return fail(500, err);
  invalidateSettings();
  await audit(env, request, 'beta.update', BETA_PLAN_ID, patch);
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
