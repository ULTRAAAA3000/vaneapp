/**
 * GET  /api/admin/users?q=&page=1            → list (e-mail / name search, 25 per page); each user has signup_method: 'email' | 'google' | 'github' | null
 * GET  /api/admin/users?id=<uuid>            → everything about one user (signup_method, and linkedSignIns: the Google/GitHub sign-ins linked to the account)
 * POST /api/admin/users  { action, … }
 *        grant   { userId, planId, days?, addon?, overage?, note? }   give a plan by hand (same as `npm run plan:set`):
 *                                                   days empty = no end date (the Beta plan: the length set in /admin → Beta), addon = Pro + API add-on; never counted as revenue
 *        ai_credits { userId, credits, note? }        add (or, negative, take away) AI credits for one account; they are spent after the plan's own credits
 *        balance { userId, amountUsd, note? }       put money on the prepaid balance by hand (a gift, a refund paid outside the card), or take it away (negative); never below 0
 *        setup_addons {}                             create the Pro Lab and Creator tables and catalog rows (the same as db:migrate:lab and db:migrate:creator)
 *        creator_kit_off { userId }                  take a person's public media kit offline (the page answers 404 until they publish again)
 *        module_grant { userId, module, enabled }     give or take one closed preview (Inbox, Agents…) to one account
 *        creator { userId, enabled, days?, note? }   switch Creator (media kit, deals, weekly coach, on top of Pro) on or off for one account
 *        lab { userId, enabled, days?, note? }       switch Pro Lab (the solo workspace, on top of Pro) on or off for one account
 *        ai_pass { userId, enabled, days?, note? }   switch the AI Pass (monthly AI credits, any plan) on or off for one account
 *        access  { userId, product: 'studio'|'analytics', enabled, days?, note? }   switch Vane Studio or Vane Analytics Pro on or off alone, next to any plan
 *        earlybird { userId, enabled }               the Beta tester's Early Bird price (a percentage off at checkout, set in /admin → Beta) on or off for one account
 *        api_addon { userId, enabled }               the API add-on on top of an active Pro plan
 *        api_extra { userId, posts, days?, note? }   extra API posts for ONE account on top of its plan, every month (the Free Trial: once), with live API access
 *                                                   even where the plan has none; days empty = no end date; posts 0 = take it away again
 *        storage { userId, mb, note? }               the library allowance of one account in MB (mb empty = follow the plan again)
 *        reset_interests { userId }                 forget the topics the person picked after sign-up: the dashboard asks them again on their next visit
 *        revoke  { userId }                         end their plan now (they fall back to the Free Trial)
 *        login_code { userId, exempt }              exempt: true = no emailed sign-in code (and no 2FA, once it exists) for this account; false = the normal rule again
 *        disable { userId, reason? }                switch the account off and sign it out everywhere
 *        enable  { userId }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { BETA_PLAN_ID, earlyBirdOf, setEarlyBird } from '../lib/beta';
import { getPlan, listPlans } from '../lib/catalog';
import { getSettings } from '../lib/settings';
import { COWORK_PLAN } from '../lib/coworkaccess';
import { loginExempt, setLoginExempt } from '../lib/loginexempt';
import { limitsFor, specOf, type Subscription } from '../lib/plans';
import { activeApiExtra, loadApiExtraRow, MAX_API_EXTRA, NEEDS_API_EXTRA_MIGRATION, setApiExtra } from '../lib/apiextra';
import { loadSubscription, usageSummary } from '../lib/usage';
import { loadAiPass } from '../lib/aipass';
import { loadLabPass } from '../lib/labpass';
import { loadCreatorPass } from '../lib/creatorpass';
import { grantsOf, setGrant } from '../lib/moduleexceptions';
import { MODULES } from '../lib/modules';
import { KIT_CACHE } from '../lib/creator';
import { ADDON_SETUP } from '../lib/addonsetup';
import { getInterests, resetInterests, topicLabel } from '../lib/interests';
import { libraryUsage, userStorageMb } from '../lib/library';
import { adjustBalance, centsToMicro, getBalanceMicro } from '../lib/balance';
import { likeEscape } from '../lib/range';
import { isMissingTable } from '../lib/socials';
import { linkedSignIns, withSignup } from '../lib/signup';

const PAGE = 25;

const ACCESS_TABLE = { studio: 'video_subscriptions', analytics: 'analytics_subscriptions' } as const;
type Product = keyof typeof ACCESS_TABLE;

async function loadAccess(env: Env, userId: string, now: number): Promise<Record<Product, { active: boolean; endsAt: number | null; provider: string | null }>> {
  const out = { studio: { active: false, endsAt: null as number | null, provider: null as string | null }, analytics: { active: false, endsAt: null as number | null, provider: null as string | null } };
  for (const k of Object.keys(ACCESS_TABLE) as Product[]) {
    try {
      const row = await env.DB.prepare(`SELECT status, current_period_end, provider FROM ${ACCESS_TABLE[k]} WHERE user_id = ?1`).bind(userId).first<{ status: string; current_period_end: number | null; provider: string }>();
      if (row) out[k] = { active: row.status === 'active' && (row.current_period_end === null || row.current_period_end > now), endsAt: row.current_period_end, provider: row.provider };
    } catch {
      /* table not created yet: shown as off */
    }
  }
  return out;
}

async function grantAccess(env: Env, table: string, userId: string, until: number | null, now: number): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO ${table} (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, 'manual', ?3, ?3)
       ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end, provider = 'manual', updated_at = excluded.updated_at`,
    )
    .bind(userId, until, now)
    .run();
}

/** What the admin sees about the extra API posts of one account: what is set, whether it counts now, and the plan's own number beside it. */
async function apiExtraView(env: Env, userId: string, sub: Subscription, now: number) {
  const row = await loadApiExtraRow(env, userId);
  const own = limitsFor({ ...sub, apiExtra: 0 });   // the plan's own number (the Free Trial has one total for dashboard and API)
  return { posts: row?.posts ?? 0, untilAt: row?.untilAt ?? null, note: row?.note ?? null, active: activeApiExtra(row, now) > 0, expired: !!row && activeApiExtra(row, now) === 0, planPosts: own.shared ?? own.api, shared: own.shared !== null };
}

/** What the person picked on the question after sign-up (asked = false: they have not seen it yet, or the admin reset it). */
async function interestsOf(env: Env, id: string) {
  const i = await getInterests(env, id);
  return { asked: i.asked, skipped: i.skipped, topics: i.topics.map((t) => ({ id: t, label: topicLabel(t) })) };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const now = Math.floor(Date.now() / 1000);

  const id = url.searchParams.get('id');
  if (id) {
    if (!UUID_RE.test(id)) return fail(400, 'Invalid user id.');
    const user = await withSignup((signup) => env.DB
      .prepare(`SELECT u.id, u.email, u.name, u.timezone, u.created_at, COALESCE(f.disabled,0) disabled, f.reason disabled_reason, ${signup} AS signup_method
                  FROM users u LEFT JOIN user_flags f ON f.user_id = u.id WHERE u.id = ?1`)
      .bind(id)
      .first<Record<string, unknown>>());
    if (!user) return fail(404, 'User not found.');
    const email = String(user.email);
    const d = await env.DB.batch([
      env.DB.prepare(`SELECT plan, api_addon, status, current_period_end, overage_enabled, provider, provider_ref, created_at, updated_at FROM subscriptions WHERE user_id = ?1`).bind(id),
      env.DB.prepare(`SELECT id, type, name, is_active, created_at FROM channels WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 50`).bind(id),
      env.DB.prepare(`SELECT status, COUNT(*) n FROM posts WHERE user_id = ?1 GROUP BY status`).bind(id),
      env.DB.prepare(`SELECT created_at, user_agent, expires_at FROM sessions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 10`).bind(id),
      env.DB.prepare(`SELECT ref_host, utm_source, landing_path, country, created_at FROM user_attribution WHERE user_id = ?1`).bind(id),
      env.DB.prepare(`SELECT COALESCE(SUM(dur),0) total, COUNT(*) visits, COALESCE(SUM(pages),0) views
                        FROM (SELECT MAX(last_at) - MIN(started_at) dur, COUNT(*) pages FROM web_views WHERE user_id = ?1 GROUP BY sid)`).bind(id),
      env.DB.prepare(`SELECT path, COUNT(*) views, ROUND(AVG(last_at - started_at)) avg_time FROM web_views WHERE user_id = ?1 GROUP BY path ORDER BY views DESC LIMIT 8`).bind(id),
      env.DB.prepare(`SELECT ts, kind, ok, reason, ip, country, city, as_org FROM auth_attempts WHERE email = ?1 ORDER BY ts DESC LIMIT 15`).bind(email),
    ]);
    const sub = await loadSubscription(env, id);
    const spec = specOf(sub.plan);
    return json({
      ok: true,
      user,
      linkedSignIns: await linkedSignIns(env, id),
      loginExempt: await loginExempt(env, id),
      plan: { id: sub.plan, name: spec.label, apiAddon: sub.apiAddon, overageEnabled: sub.overageEnabled, status: sub.status, lapsed: sub.lapsed, endsAt: sub.currentPeriodEnd, provider: (d[0].results[0] as { provider?: string } | undefined)?.provider ?? null },
      aiPass: await loadAiPass(env, id, now),
      lab: await loadLabPass(env, id, now),
      creator: await loadCreatorPass(env, id, now),
      previews: { granted: await grantsOf(env, id), list: MODULES.filter((m) => m.preview).map((m) => ({ id: m.id, name: m.name })) },
      creatorKit: await env.DB.prepare('SELECT slug, published FROM creator_kits WHERE user_id = ?1').bind(id).first<{ slug: string; published: number }>().catch(() => null),
      apiExtra: await apiExtraView(env, id, sub, now),
      earlyBird: { ...(await earlyBirdOf(env, id)), percent: (await getSettings(env)).beta_discount_percent },
      storage: { ...(await libraryUsage(env, id)), ownMb: await userStorageMb(env, id), planMb: typeof spec.storageMb === 'number' ? spec.storageMb : null },
      access: await loadAccess(env, id, now),
      interests: await interestsOf(env, id),
      subscription: d[0].results[0] ?? null, usage: await usageSummary(env, id, sub), channels: d[1].results,
      posts: Object.fromEntries((d[2].results as { status: string; n: number }[]).map((x) => [x.status, x.n])),
      sessions: d[3].results, attribution: d[4].results[0] ?? null, timeOnSite: d[5].results[0], pages: d[6].results, attempts: d[7].results,
    });
  }

  const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const page = Math.max(1, Math.min(10_000, Number(url.searchParams.get('page')) || 1));
  const like = `%${likeEscape(search)}%`;
  const where = `(?1 = '' OR u.email LIKE ?2 ESCAPE '\\' OR u.name LIKE ?2 ESCAPE '\\')`;
  const [list, count] = await withSignup((signup) => env.DB.batch([
    env.DB
      .prepare(
        `SELECT u.id, u.email, u.name, u.created_at, ${signup} AS signup_method, COALESCE(f.disabled,0) disabled,
                (SELECT COUNT(*) FROM channels c WHERE c.user_id = u.id AND c.type != 'vane') channels,
                (SELECT COUNT(DISTINCT group_id) FROM posts p WHERE p.user_id = u.id AND p.status NOT IN ('draft','cancelled')) posts,
                (SELECT MAX(created_at) FROM sessions s WHERE s.user_id = u.id) last_login,
                COALESCE((SELECT SUM(dur) FROM (SELECT MAX(last_at) - MIN(started_at) dur FROM web_views w WHERE w.user_id = u.id GROUP BY sid)), 0) time_on_site,
                CASE WHEN sb.plan IS NULL OR sb.plan = 'free' OR sb.status <> 'active' OR (sb.current_period_end IS NOT NULL AND sb.current_period_end <= ?3)
                     THEN 'free' ELSE sb.plan END plan_id,
                COALESCE(sb.api_addon, 0) api_addon
           FROM users u LEFT JOIN user_flags f ON f.user_id = u.id LEFT JOIN subscriptions sb ON sb.user_id = u.id
          WHERE ${where} ORDER BY u.created_at DESC LIMIT ?4 OFFSET ?5`,
      )
      .bind(search, like, now, PAGE, (page - 1) * PAGE),
    env.DB.prepare(`SELECT COUNT(*) n FROM users u WHERE ${where}`).bind(search, like),
  ]));
  const names = new Map((await listPlans(env)).map((p) => [p.id, p.name]));
  const users = (list.results as { plan_id: string; api_addon: number }[]).map((u) => ({
    ...u,
    plan: (names.get(u.plan_id) ?? u.plan_id) + (u.plan_id === 'pro' && u.api_addon ? ' + API' : ''),
  }));
  return json({ ok: true, page, pageSize: PAGE, total: (count.results[0] as { n: number }).n, users });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.action !== 'string') return fail(400, 'action is required.');
  const now = Math.floor(Date.now() / 1000);

  if (b.action === 'grant') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.planId !== 'string') return fail(400, 'planId is required.');
    const given = b.days === undefined || b.days === null || b.days === '' ? null : Number(b.days);
    if (given !== null && (!Number.isInteger(given) || given < 1 || given > 3650)) return fail(400, 'days must be 1-3650, or empty for no end date.');
    const days = given === null && b.planId === BETA_PLAN_ID ? (await getSettings(env)).beta_days : given;   // a Beta plan always has an end: empty days = the length set in /admin → Beta
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : null;
    const addon = b.addon === true;
    const overage = b.overage === true;
    const user = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?1').bind(b.userId).first<{ id: string; email: string }>();
    if (!user) return fail(404, 'User not found.');
    if (b.planId === 'free') return fail(400, 'Use "End plan" to move a user back to the Free Trial.');
    const plan = await getPlan(env, b.planId);
    if (!plan) return fail(404, 'Plan not found.');
    if (plan.kind !== 'plan' || (!plan.isActive && plan.id !== COWORK_PLAN)) return fail(400, 'This plan cannot be given to users (it is an add-on or switched off).');
    if (addon && plan.id !== 'pro') return fail(400, 'The API add-on only goes with the Pro plan.');

    const current = await env.DB.prepare('SELECT plan, status, provider, current_period_end FROM subscriptions WHERE user_id = ?1').bind(user.id)
      .first<{ plan: string; status: string; provider: string; current_period_end: number | null }>();
    if (current && current.provider !== 'manual' && current.plan !== 'free' && current.status === 'active' && (current.current_period_end === null || current.current_period_end > now)) {
      return fail(409, `This user pays for ${current.plan} through ${current.provider}. End that plan first if you really want to replace it.`);
    }
    try {
      await env.DB
        .prepare(
          `INSERT INTO subscriptions (user_id, plan, api_addon, status, current_period_end, overage_enabled, provider, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'active', ?4, ?5, 'manual', ?6, ?6)
           ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, api_addon = excluded.api_addon, status = 'active',
             current_period_end = excluded.current_period_end, overage_enabled = excluded.overage_enabled, provider = 'manual', provider_ref = NULL, updated_at = excluded.updated_at`,
        )
        .bind(user.id, plan.id, addon ? 1 : 0, days === null ? null : now + days * 86400, overage ? 1 : 0, now)
        .run();
    } catch (err) {
      if (/CHECK constraint/i.test(err instanceof Error ? err.message : '')) {
        return fail(409, 'This database only accepts the built-in plans (free / api / pro). Run scripts/migrations/001-subscriptions-any-plan.sql once to allow custom plans.');
      }
      throw err;
    }
    // The Suite bundle is Post + Studio + Analytics Pro + AI Pass: the gift switches all of them on for the same time.
    if (plan.id === 'suite') {
      const until = days === null ? null : now + days * 86400;
      await grantAccess(env, 'video_subscriptions', user.id, until, now);
      await grantAccess(env, 'analytics_subscriptions', user.id, until, now);
      await grantAccess(env, 'ai_pass', user.id, until, now);
    }
    await audit(env, request, 'user.grant_plan', user.email, { plan: plan.id, addon, overage, days, note });
    return json({ ok: true }, 201);
  }

  if (b.action === 'storage') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const mb = b.mb === undefined || b.mb === null || b.mb === '' ? null : Number(b.mb);
    if (mb !== null && (!Number.isInteger(mb) || mb < 0 || mb > 1_000_000)) return fail(400, 'mb must be a whole number from 0 to 1,000,000, or empty to follow the plan.');
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : null;
    const user = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?1').bind(b.userId).first<{ id: string; email: string }>();
    if (!user) return fail(404, 'User not found.');
    try {
      if (mb === null) await env.DB.prepare('DELETE FROM user_storage_limits WHERE user_id = ?1').bind(user.id).run();
      else await env.DB.prepare('INSERT INTO user_storage_limits (user_id, storage_mb, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET storage_mb = excluded.storage_mb, updated_at = excluded.updated_at').bind(user.id, mb, now).run();
    } catch (err) {
      if (isMissingTable(err)) return fail(503, 'Run scripts/migrations/016-user-storage-limit.sql in the D1 Console first.');
      throw err;
    }
    await audit(env, request, 'user.storage', user.email, { mb, note });
    return json({ ok: true, ownMb: mb, usage: await libraryUsage(env, user.id) });
  }

  if (b.action === 'ai_credits') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const delta = Number(b.credits);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100_000) return fail(400, 'credits must be a whole number other than 0 (up to 100000); negative takes credits away.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : null;
    try {
      await env.DB
        .prepare(
          `INSERT INTO user_ai_bonus (user_id, credits, updated_at) VALUES (?1, MAX(?2, 0), ?3)
           ON CONFLICT(user_id) DO UPDATE SET credits = MAX(credits + ?2, 0), updated_at = ?3`,
        )
        .bind(b.userId, delta, now)
        .run();
    } catch (err) {
      if (/no such table/i.test(err instanceof Error ? err.message : '')) return fail(409, 'The database does not have the AI credits table yet. Run the whole schema.sql in the D1 Console (it is safe to run again), then try once more.');
      throw err;
    }
    const row = await env.DB.prepare('SELECT credits FROM user_ai_bonus WHERE user_id = ?1').bind(b.userId).first<{ credits: number }>();
    await audit(env, request, 'user.ai_credits', user.email, { delta, balance: row?.credits ?? 0, note });
    return json({ ok: true, balance: row?.credits ?? 0 });
  }

  // The prepaid balance by hand: a gift, a refund paid outside the card, a correction. Never below zero. Every change is in the ledger and in Activity.
  if (b.action === 'balance') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const usd = Number(b.amountUsd);
    if (!Number.isFinite(usd) || usd === 0 || Math.abs(usd) > 1000 || Math.abs(Math.round(usd * 100) - usd * 100) > 1e-6) {
      return fail(400, 'amountUsd must be a non-zero amount in dollars and cents, at most 1000 either way; negative takes money away.');
    }
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
    let done: boolean;
    try {
      done = await adjustBalance(env, b.userId, centsToMicro(Math.round(usd * 100)), note, now);
    } catch (err) {
      if (/no such table/i.test(err instanceof Error ? err.message : '')) return fail(409, 'The database does not have the balance tables yet. Run npm run db:migrate:balance (or the whole schema.sql in the D1 Console).');
      throw err;
    }
    if (!done) return fail(409, 'The balance is smaller than that: it cannot go below zero.');
    const left = await getBalanceMicro(env, b.userId);
    await audit(env, request, 'user.balance', user.email, { amountUsd: usd, balanceUsd: left / 1_000_000, note });
    return json({ ok: true, balanceUsd: left / 1_000_000 });
  }

  if (b.action === 'lab') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    const days = b.days === undefined || b.days === null || b.days === '' ? null : Number(b.days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return fail(400, 'days must be 1-3650, or empty for no end date.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    try {
      if (b.enabled) {
        await env.DB
          .prepare(
            `INSERT INTO lab_pass (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, 'manual', ?3, ?3)
             ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = ?2, provider = 'manual', updated_at = ?3`,
          )
          .bind(b.userId, days === null ? null : now + days * 86400, now)
          .run();
      } else {
        await env.DB.prepare(`UPDATE lab_pass SET status = 'canceled', updated_at = ?2 WHERE user_id = ?1`).bind(b.userId, now).run();
      }
    } catch (err) {
      if (/no such table/i.test(err instanceof Error ? err.message : '')) return fail(409, 'The database does not have the Pro Lab table yet. Press “Install Lab and Creator” in this card (or run npm run db:migrate:lab), then try once more.');
      throw err;
    }
    await audit(env, request, b.enabled ? 'user.lab_on' : 'user.lab_off', user.email, { days, note: typeof b.note === 'string' ? b.note.trim().slice(0, 200) : null });
    return json({ ok: true });
  }

  if (b.action === 'setup_addons') {
    for (const sql of ADDON_SETUP) await env.DB.prepare(sql).run();
    await audit(env, request, 'admin.setup_addons', 'system');
    return json({ ok: true, statements: ADDON_SETUP.length });
  }

  if (b.action === 'creator_kit_off') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    try { await env.DB.prepare('UPDATE creator_kits SET published = 0, updated_at = unixepoch() WHERE user_id = ?1').bind(b.userId).run(); } catch { return fail(409, 'The database does not have the Creator tables yet.'); }
    KIT_CACHE.clear();
    await audit(env, request, 'user.creator_kit_off', user.email);
    return json({ ok: true });
  }

  if (b.action === 'module_grant') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    if (!MODULES.some((m) => m.preview && m.id === b.module)) return fail(400, 'module must be a closed preview.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    await setGrant(env, b.userId, b.module as string, b.enabled);
    await audit(env, request, b.enabled ? 'user.preview_on' : 'user.preview_off', user.email, { module: b.module });
    return json({ ok: true });
  }

  if (b.action === 'creator') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    const days = b.days === undefined || b.days === null || b.days === '' ? null : Number(b.days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return fail(400, 'days must be 1-3650, or empty for no end date.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    try {
      if (b.enabled) {
        await env.DB
          .prepare(
            `INSERT INTO creator_pass (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, 'manual', ?3, ?3)
             ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = ?2, provider = 'manual', updated_at = ?3`,
          )
          .bind(b.userId, days === null ? null : now + days * 86400, now)
          .run();
      } else {
        await env.DB.prepare(`UPDATE creator_pass SET status = 'canceled', updated_at = ?2 WHERE user_id = ?1`).bind(b.userId, now).run();
      }
    } catch (err) {
      if (/no such table/i.test(err instanceof Error ? err.message : '')) return fail(409, 'The database does not have the Creator table yet. Press “Install Lab and Creator” in this card (or run npm run db:migrate:creator), then try once more.');
      throw err;
    }
    await audit(env, request, b.enabled ? 'user.creator_on' : 'user.creator_off', user.email, { days, note: typeof b.note === 'string' ? b.note.trim().slice(0, 200) : null });
    return json({ ok: true });
  }

  if (b.action === 'ai_pass') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    const days = b.days === undefined || b.days === null || b.days === '' ? null : Number(b.days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return fail(400, 'days must be 1-3650, or empty for no end date.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    try {
      if (b.enabled) {
        await env.DB
          .prepare(
            `INSERT INTO ai_pass (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, 'manual', ?3, ?3)
             ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = ?2, provider = 'manual', updated_at = ?3`,
          )
          .bind(b.userId, days === null ? null : now + days * 86400, now)
          .run();
      } else {
        await env.DB.prepare(`UPDATE ai_pass SET status = 'canceled', updated_at = ?2 WHERE user_id = ?1`).bind(b.userId, now).run();
      }
    } catch (err) {
      if (/no such table/i.test(err instanceof Error ? err.message : '')) return fail(409, 'The database does not have the AI Pass tables yet. Run the whole schema.sql in the D1 Console (it is safe to run again), then try once more.');
      throw err;
    }
    await audit(env, request, b.enabled ? 'user.ai_pass_on' : 'user.ai_pass_off', user.email, { days, note: typeof b.note === 'string' ? b.note.trim().slice(0, 200) : null });
    return json({ ok: true });
  }

  if (b.action === 'access') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (b.product !== 'studio' && b.product !== 'analytics') return fail(400, 'product must be studio or analytics.');
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    const days = b.days === undefined || b.days === null || b.days === '' ? null : Number(b.days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return fail(400, 'days must be 1-3650, or empty for no end date.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    const table = ACCESS_TABLE[b.product];
    try {
      if (b.enabled) await grantAccess(env, table, b.userId, days === null ? null : now + days * 86400, now);
      else await env.DB.prepare(`UPDATE ${table} SET status = 'canceled', updated_at = ?2 WHERE user_id = ?1`).bind(b.userId, now).run();
    } catch (err) {
      if (/no such table/i.test(err instanceof Error ? err.message : '')) return fail(409, 'The database does not have this table yet. Run the whole schema.sql in the D1 Console (it is safe to run again), then try once more.');
      throw err;
    }
    await audit(env, request, b.enabled ? `user.${b.product}_on` : `user.${b.product}_off`, user.email, { days, note: typeof b.note === 'string' ? b.note.trim().slice(0, 200) : null });
    return json({ ok: true });
  }

  if (b.action === 'earlybird') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    try {
      await setEarlyBird(env, b.userId, b.enabled, 'admin', now);
    } catch (err) {
      if (isMissingTable(err)) return fail(409, 'This database has no beta_testers table yet. Run schema.sql once (npm run db:remote).');
      throw err;
    }
    await audit(env, request, b.enabled ? 'user.earlybird_on' : 'user.earlybird_off', user.email);
    return json({ ok: true });
  }

  if (b.action === 'api_extra') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const posts = b.posts === undefined || b.posts === null || b.posts === '' ? 0 : Number(b.posts);
    if (!Number.isInteger(posts) || posts < 0 || posts > MAX_API_EXTRA) return fail(400, `posts must be a whole number from 0 to ${MAX_API_EXTRA.toLocaleString('en-US')} (0 takes the extra away).`);
    const days = b.days === undefined || b.days === null || b.days === '' ? null : Number(b.days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return fail(400, 'days must be a whole number from 1 to 3650, or empty for no end date.');
    const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 200) : null;
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    try {
      await setApiExtra(env, b.userId, posts, days, note, now);
    } catch (err) {
      if (isMissingTable(err)) return fail(503, NEEDS_API_EXTRA_MIGRATION);
      throw err;
    }
    await audit(env, request, posts > 0 ? 'user.api_extra' : 'user.api_extra_off', user.email, { posts, days, note });
    const sub = await loadSubscription(env, b.userId, now);
    return json({ ok: true, apiExtra: await apiExtraView(env, b.userId, sub, now), usage: await usageSummary(env, b.userId, sub, now) });
  }

  if (b.action === 'api_addon') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    const res = await env.DB.prepare(`UPDATE subscriptions SET api_addon = ?2, updated_at = ?3 WHERE user_id = ?1 AND plan = 'pro' AND status = 'active'`).bind(b.userId, b.enabled ? 1 : 0, now).run();
    if (!res.meta.changes) return fail(409, 'The API add-on goes on top of an active Pro plan. Give Pro first.');
    await audit(env, request, b.enabled ? 'user.api_addon_on' : 'user.api_addon_off', user.email);
    return json({ ok: true });
  }

  if (b.action === 'revoke') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    const was = await env.DB.prepare(`SELECT plan FROM subscriptions WHERE user_id = ?1 AND status = 'active'`).bind(b.userId).first<{ plan: string }>();
    const res = await env.DB
      .prepare(`UPDATE subscriptions SET status = 'canceled', current_period_end = ?2, updated_at = ?2 WHERE user_id = ?1 AND plan <> 'free' AND status = 'active'`)
      .bind(b.userId, now)
      .run();
    if (!res.meta.changes) return fail(404, 'This user has no active paid plan.');
    // Ending Suite ends the Studio, Analytics and AI Pass parts too (it was one purchase).
    if (was?.plan === 'suite') {
      await env.DB.prepare(`UPDATE video_subscriptions SET status = 'canceled', current_period_end = ?2, updated_at = ?2 WHERE user_id = ?1 AND status = 'active'`).bind(b.userId, now).run();
      await env.DB.prepare(`UPDATE analytics_subscriptions SET status = 'canceled', current_period_end = ?2, updated_at = ?2 WHERE user_id = ?1 AND status = 'active'`).bind(b.userId, now).run();
      await env.DB.prepare(`UPDATE ai_pass SET status = 'canceled', current_period_end = ?2, updated_at = ?2 WHERE user_id = ?1 AND status = 'active'`).bind(b.userId, now).run();
    }
    // A Lab or Creator pass that came with the plan in one payment ends with it; one an admin gave by hand stays.
    for (const t of ['lab_pass', 'creator_pass']) {
      await env.DB.prepare(`UPDATE ${t} SET status = 'canceled', current_period_end = ?2, updated_at = ?2 WHERE user_id = ?1 AND status = 'active' AND provider <> 'manual'`).bind(b.userId, now).run().catch(() => undefined);
    }
    await audit(env, request, 'user.revoke_plan', user.email);
    return json({ ok: true });
  }

  if (b.action === 'reset_interests') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    let before;
    try {
      before = await resetInterests(env, b.userId);
    } catch (err) {
      if (isMissingTable(err)) return fail(503, 'The interests table is missing. Run: npm run db:migrate:authors');
      throw err;
    }
    // Nothing to forget (not asked yet): the answer says so and Activity stays quiet.
    if (before.asked) await audit(env, request, 'user.reset_interests', user.email, { topics: before.topics, skipped: before.skipped });
    return json({ ok: true, changed: before.asked });
  }

  if (b.action === 'login_code') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    if (typeof b.exempt !== 'boolean') return fail(400, 'exempt must be true or false.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    try {
      await setLoginExempt(env, b.userId, b.exempt);
    } catch (err) {
      if (/no such table/i.test(err instanceof Error ? err.message : '')) return fail(503, 'The table is missing. Run: npm run db:migrate:login-exempt');
      throw err;
    }
    await audit(env, request, b.exempt ? 'user.login_code_off' : 'user.login_code_on', user.email, {});
    return json({ ok: true });
  }

  if (b.action === 'disable' || b.action === 'enable') {
    if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is invalid.');
    const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(b.userId).first<{ email: string }>();
    if (!user) return fail(404, 'User not found.');
    const off = b.action === 'disable';
    const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 200) : null;
    const stmts = [
      env.DB
        .prepare(`INSERT INTO user_flags (user_id, disabled, reason, updated_at) VALUES (?1, ?2, ?3, ?4)
                  ON CONFLICT(user_id) DO UPDATE SET disabled = excluded.disabled, reason = excluded.reason, updated_at = excluded.updated_at`)
        .bind(b.userId, off ? 1 : 0, off ? reason || null : null, now),
    ];
    if (off) stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(b.userId));
    await env.DB.batch(stmts);
    await audit(env, request, off ? 'user.disable' : 'user.enable', user.email, { reason });
    return json({ ok: true });
  }
  return fail(400, 'Unknown action.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
