/**
 * GET /api/admin/guests   → { settings: { days }, features: [{ key, kind: 'module', id, name, group, about, locked }], plan, accounts }
 * PUT /api/admin/guests   { days?, locked? }   How many days a guest account lasts before it quietly falls back to the Free Trial,
 *                         and which modules (lib/modules.ts) a guest account may NOT touch at all.
 *
 * The plan's own numbers (posts, channels, AI credits, storage) are edited in /admin → Plans, row "guest". This screen only
 * controls the length and the module lock list (see lib/guest.ts) — the same mechanism Beta uses, scoped to modules only.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { getPlan } from '../lib/catalog';
import { guestFeatures, GUEST_PLAN_ID, guestLockedKeys } from '../lib/guest';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { getSettings, invalidateSettings, saveSettings } from '../lib/settings';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  invalidateSettings();
  const s = await getSettings(env);
  const locked = new Set(await guestLockedKeys(env));
  const plan = await getPlan(env, GUEST_PLAN_ID);
  const now = Math.floor(Date.now() / 1000);
  const count = await env.DB
    .prepare(`SELECT COUNT(*) n FROM subscriptions WHERE plan = ?1 AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?2)`)
    .bind(GUEST_PLAN_ID, now)
    .first<{ n: number }>();
  return json({
    ok: true,
    settings: { days: s.guest_days },
    features: guestFeatures().map((f) => ({ ...f, kind: 'module', locked: locked.has(f.key) })),
    plan: plan ? { exists: true, name: plan.name, active: plan.isActive, limits: plan.limits } : { exists: false, name: 'Guest', active: false, limits: {} },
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
  if (b.days !== undefined) {
    if (typeof b.days !== 'number' || !Number.isInteger(b.days) || b.days < 1 || b.days > 365) return fail(400, 'days must be a whole number from 1 to 365.');
    patch.guest_days = b.days;
  }
  if (b.locked !== undefined) {
    const valid = new Set(guestFeatures().map((f) => f.key));
    if (!Array.isArray(b.locked) || !b.locked.every((k) => typeof k === 'string' && valid.has(k))) return fail(400, 'locked must be a list of feature keys from this screen.');
    const asked = new Set(b.locked as string[]);
    patch.guest_off = guestFeatures().map((f) => f.key).filter((k) => asked.has(k)).join(',');
  }
  if (!Object.keys(patch).length) return fail(400, 'Nothing to change.');

  const err = await saveSettings(env, patch);
  if (err) return fail(500, err);
  invalidateSettings();
  await audit(env, request, 'guests.update', GUEST_PLAN_ID, patch);
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
