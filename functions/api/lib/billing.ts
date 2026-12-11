/**
 * Checkout and payments: what a plan costs for an interval, the order, and switching the plan on once the money is in.
 * A payment can be seen by several things at once (the Monobank webhook, the checkout page asking, the cron, an admin), so
 * `fulfillOrder` claims the order with one conditional UPDATE and only the caller that wins activates the plan.
 */
import type { Env } from '../../../types';
import { getPlan, type Plan } from './catalog';
import { requireAdmin } from './admin';
import { emailConfigured, sendMail } from './mail';
import { BALANCE_PLAN_ID, creditTopUp, getBalanceMicro, MICRO_PER_USD } from './balance';
import { getSettings } from './settings';
import { monobankEnabled } from './monobank';
import { cryptoEnabled } from './solana';
import { cancelSubscription, paypalEnabled } from './paypal';
import { csobEnabled } from './csob';
import { csasEnabled } from './csas';

export type Interval = 'month' | 'year';
export type Method = 'csob' | 'csas' | 'monobank' | 'crypto' | 'paypal';

export const PAY_WINDOW_SECONDS = 3600;
export const LATE_PAYMENT_SECONDS = 24 * 3600;

type MethodEnv = Pick<Env, 'MONOBANK_TOKEN' | 'CRYPTO_WALLET' | 'PAYMENT_METHODS' | 'PAYPAL_CLIENT_ID' | 'PAYPAL_CLIENT_SECRET' | 'CSOB_MERCHANT_ID' | 'CSOB_PRIVATE_KEY' | 'CSOB_BANK_PUBLIC_KEY' | 'CSAS_MERCHANT_NUMBER' | 'CSAS_PRIVATE_KEY' | 'CSAS_BANK_PUBLIC_KEY'>;

export const billingMethods = (env: MethodEnv): { csob: boolean; csas: boolean; monobank: boolean; crypto: boolean; paypal: boolean } => {
  const shown = (env.PAYMENT_METHODS ?? '').toLowerCase().split(',').map((m) => m.trim());
  return { csob: csobEnabled(env), csas: csasEnabled(env), monobank: shown.includes('monobank') && monobankEnabled(env), crypto: shown.includes('crypto') && cryptoEnabled(env), paypal: paypalEnabled(env) };
};

export const billingEnabled = (env: MethodEnv): boolean => Object.values(billingMethods(env)).some(Boolean);

/** The admin's "Checkout preview" switch, and only for a browser signed into /admin: it shows the checkout without selling anything. */
export async function previewActive(env: Env, request: Request): Promise<boolean> {
  if (!(await getSettings(env)).checkout_preview) return false;
  return (await requireAdmin(request, env)).ok;
}

/** Beta mode (admin → Beta): every pay button says "Public in Beta" and the checkout creates no order, whatever is configured. */
export const publicInBeta = async (env: Env): Promise<boolean> => (await getSettings(env)).beta_mode;

/** A plan the checkout can sell right now. */
export const isBuyable = (p: Plan): boolean => p.isActive && !p.comingSoon && p.id !== 'free' && p.priceCents > 0;

/** A price with the Early Bird percentage taken off (a Beta tester's price); never below 1 cent for a price that is not free. */
export const earlyBirdCents = (cents: number, percent: number): number =>
  percent > 0 && cents > 0 ? Math.max(1, Math.round((cents * (100 - percent)) / 100)) : cents;

/** What `plan` costs for `interval`; `percent` is the buyer's Early Bird discount (a Beta tester, see lib/beta.ts), 0 for everybody else. */
export function quote(plan: Plan, interval: Interval, percent = 0): { ok: true; amountCents: number; interval: Interval } | { ok: false; error: string } {
  if (!isBuyable(plan)) return { ok: false, error: 'This plan is not on sale yet.' };
  if (plan.interval === 'once') return { ok: false, error: 'This plan cannot be bought online yet.' };
  if (interval === 'year') {
    if (plan.interval === 'year') return { ok: true, amountCents: earlyBirdCents(plan.priceCents, percent), interval: 'year' };
    if (!plan.yearlyPriceCents) return { ok: false, error: 'This plan has no yearly price.' };
    return { ok: true, amountCents: earlyBirdCents(plan.yearlyPriceCents, percent), interval: 'year' };
  }
  if (plan.interval === 'year') return { ok: true, amountCents: earlyBirdCents(plan.priceCents, percent), interval: 'year' };
  return { ok: true, amountCents: earlyBirdCents(plan.priceCents, percent), interval: 'month' };
}

export function addInterval(from: number, interval: Interval): number {
  const d = new Date(from * 1000);
  d.setUTCMonth(d.getUTCMonth() + (interval === 'year' ? 12 : 1));
  return Math.floor(d.getTime() / 1000);
}

export interface OrderRow {
  id: string; user_id: string; plan_id: string; plan_name: string; interval: Interval; amount_cents: number; currency: string;
  provider: Method; provider_ref: string | null; pay_url: string | null; pay_micro: number | null; tx_ref: string | null;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'canceled'; billing: string; note: string | null; created_at: number; expires_at: number; paid_at: number | null;
}
export const ORDER_COLUMNS = 'id, user_id, plan_id, plan_name, interval, amount_cents, currency, provider, provider_ref, pay_url, pay_micro, tx_ref, status, billing, note, created_at, expires_at, paid_at';

interface Row { status: string; current_period_end: number | null; plan?: string }

/** Where the new period starts: the end of the current one when it is still running (renewal), otherwise now. */
const startOf = (row: Row | null, now: number, samePlan: boolean): number =>
  row && samePlan && row.status === 'active' && row.current_period_end !== null && row.current_period_end > now ? row.current_period_end : now;

async function grantPost(env: Env, o: OrderRow, planId: string, now: number): Promise<void> {
  const row = await env.DB.prepare('SELECT plan, status, current_period_end FROM subscriptions WHERE user_id = ?1').bind(o.user_id).first<Row>();
  const end = addInterval(startOf(row, now, row?.plan === planId), o.interval);
  await env.DB
    .prepare(
      `INSERT INTO subscriptions (user_id, plan, api_addon, status, current_period_end, overage_enabled, provider, provider_ref, created_at, updated_at)
       VALUES (?1, ?2, 0, 'active', ?3, 0, ?4, ?5, ?6, ?6)
       ON CONFLICT(user_id) DO UPDATE SET api_addon = CASE WHEN subscriptions.plan = excluded.plan THEN subscriptions.api_addon ELSE 0 END,
         plan = excluded.plan, status = 'active', current_period_end = excluded.current_period_end,
         provider = excluded.provider, provider_ref = excluded.provider_ref, updated_at = excluded.updated_at`,
    )
    .bind(o.user_id, planId, end, o.provider, o.id, now)
    .run();
}

async function grantVideo(env: Env, o: OrderRow, now: number): Promise<void> {
  const row = await env.DB.prepare('SELECT status, current_period_end FROM video_subscriptions WHERE user_id = ?1').bind(o.user_id).first<Row>();
  const end = addInterval(startOf(row, now, true), o.interval);
  await env.DB
    .prepare(
      `INSERT INTO video_subscriptions (user_id, status, current_period_end, provider, provider_ref, created_at, updated_at) VALUES (?1, 'active', ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end, provider = excluded.provider, provider_ref = excluded.provider_ref, updated_at = excluded.updated_at`,
    )
    .bind(o.user_id, end, o.provider, o.id, now)
    .run();
}

async function grantAiPass(env: Env, o: OrderRow, now: number): Promise<void> {
  const row = await env.DB.prepare('SELECT status, current_period_end FROM ai_pass WHERE user_id = ?1').bind(o.user_id).first<Row>();
  const end = addInterval(startOf(row, now, true), o.interval);
  await env.DB
    .prepare(
      `INSERT INTO ai_pass (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, ?3, ?4, ?4)
       ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end, provider = excluded.provider, updated_at = excluded.updated_at`,
    )
    .bind(o.user_id, end, o.provider, now)
    .run();
}

async function grantLab(env: Env, o: OrderRow, now: number): Promise<void> {
  const row = await env.DB.prepare('SELECT status, current_period_end FROM lab_pass WHERE user_id = ?1').bind(o.user_id).first<Row>();
  const end = addInterval(startOf(row, now, true), o.interval);
  await env.DB
    .prepare(
      `INSERT INTO lab_pass (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, ?3, ?4, ?4)
       ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end, provider = excluded.provider, updated_at = excluded.updated_at`,
    )
    .bind(o.user_id, end, o.provider, now)
    .run();
}

async function grantCreator(env: Env, o: OrderRow, now: number): Promise<void> {
  const row = await env.DB.prepare('SELECT status, current_period_end FROM creator_pass WHERE user_id = ?1').bind(o.user_id).first<Row>();
  const end = addInterval(startOf(row, now, true), o.interval);
  await env.DB
    .prepare(
      `INSERT INTO creator_pass (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, ?3, ?4, ?4)
       ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end, provider = excluded.provider, updated_at = excluded.updated_at`,
    )
    .bind(o.user_id, end, o.provider, now)
    .run();
}

async function grantAnalytics(env: Env, o: OrderRow, now: number): Promise<void> {
  const row = await env.DB.prepare('SELECT status, current_period_end FROM analytics_subscriptions WHERE user_id = ?1').bind(o.user_id).first<Row>();
  const end = addInterval(startOf(row, now, true), o.interval);
  await env.DB
    .prepare(
      `INSERT INTO analytics_subscriptions (user_id, status, current_period_end, provider, created_at, updated_at) VALUES (?1, 'active', ?2, ?3, ?4, ?4)
       ON CONFLICT(user_id) DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end, provider = excluded.provider, updated_at = excluded.updated_at`,
    )
    .bind(o.user_id, end, o.provider, now)
    .run();
}

/** What a paid order switches on. 'video' = Vane Studio, 'ai-pass' = AI Pass, 'api-addon' = Pro's API add-on, 'lab' = Pro Lab, 'pro-lab' = Pro + Pro Lab in one payment, 'suite' = Pro + Studio + Analytics Pro + AI Pass (its API posts come from the plan's own limits), anything else = that plan. */
export async function activate(env: Env, o: OrderRow, now: number): Promise<void> {
  // A top-up switches no plan on: it puts money on the balance, once per order (see creditTopUp).
  if (o.plan_id === BALANCE_PLAN_ID) { await creditTopUp(env, o.user_id, o.id, o.amount_cents, now); return; }
  if (o.plan_id === 'video') return grantVideo(env, o, now);
  if (o.plan_id === 'ai-pass') return grantAiPass(env, o, now);
  if (o.plan_id === 'creator') return grantCreator(env, o, now);   // Creator on top of a Pro that is already there
  if (o.plan_id === 'lab') return grantLab(env, o, now);   // Pro Lab on top of a Pro that is already there
  if (o.plan_id === 'analytics') return grantAnalytics(env, o, now);
  if (o.plan_id === 'api-addon') {
    await env.DB.prepare(`UPDATE subscriptions SET api_addon = 1, updated_at = ?2 WHERE user_id = ?1`).bind(o.user_id, now).run();
    return;
  }
  const credit = o.plan_id === 'cowork' ? await upgradeCredit(env, o, now) : null;   // read BEFORE the old plan is replaced
  const before = await env.DB.prepare('SELECT plan FROM subscriptions WHERE user_id = ?1').bind(o.user_id).first<{ plan: string }>();
  // 'pro-lab' / 'pro-creator' are Pro plus a pass in one payment; somebody on Cowork or Suite keeps that plan (checkout refuses it, this is the second lock)
  const bundle = o.plan_id === 'pro-lab' || o.plan_id === 'pro-creator';
  if (!(bundle && (before?.plan === 'cowork' || before?.plan === 'suite'))) await grantPost(env, o, o.plan_id === 'suite' ? 'suite' : bundle ? 'pro' : o.plan_id, now);
  await retirePaypal(env, o, before?.plan ?? null);
  if (credit) {
    await env.DB.prepare('UPDATE subscriptions SET current_period_end = current_period_end + ?2 WHERE user_id = ?1').bind(o.user_id, credit.days * 86400).run();
    await env.DB.prepare("UPDATE orders SET note = COALESCE(note || ' · ', '') || ?2 WHERE id = ?1").bind(o.id, `upgrade credit: +${credit.days} days for the rest of ${credit.from}`).run();
  }
  if (o.plan_id === 'pro-lab') await grantLab(env, o, now);
  if (o.plan_id === 'pro-creator') await grantCreator(env, o, now);
  if (o.plan_id === 'suite') {
    await grantVideo(env, o, now);
    await grantAnalytics(env, o, now);
    await grantAiPass(env, o, now);
  }
}

/**
 * A new plan replaces the old one, so the PayPal subscription of the OLD plan must stop charging: otherwise its next renewal would bill the
 * buyer for a plan they left. Best effort (a failure is only logged, never fails the activation); the admin sees it in the order note.
 */
async function retirePaypal(env: Env, o: OrderRow, previous: string | null): Promise<void> {
  try {
    if (!previous || previous === 'free' || previous === o.plan_id || !paypalEnabled(env)) return;
    const { results } = await env.DB
      .prepare("SELECT DISTINCT provider_ref FROM orders WHERE user_id = ?1 AND provider = 'paypal' AND plan_id = ?2 AND status = 'paid' AND provider_ref IS NOT NULL AND provider_ref != COALESCE(?3, '')")
      .bind(o.user_id, previous, o.provider === 'paypal' ? o.provider_ref : null).all<{ provider_ref: string }>();
    for (const r of results) {
      const stopped = await cancelSubscription(env, r.provider_ref, 'Replaced by another plan');
      await env.DB.prepare("UPDATE orders SET note = COALESCE(note || ' · ', '') || ?2 WHERE id = ?1").bind(o.id, stopped ? `PayPal subscription of ${previous} cancelled` : `PayPal subscription of ${previous} could NOT be cancelled: cancel it in PayPal (${r.provider_ref})`).run();
    }
  } catch (err) {
    console.error('could not retire the old PayPal subscription:', err instanceof Error ? err.message : 'unknown');
  }
}

/** The days a paid period is worth when its owner moves to Cowork, never more than one period of the new order. */
export const UPGRADE_CAP_DAYS = { month: 31, year: 365 };

/**
 * Moving from another paid plan to Cowork: the rest of the period already paid for is not lost, it becomes extra days of Cowork.
 * Value = what the last paid order of the old plan cost × the share of its period that is left; days = value ÷ the new price per day.
 * Once, at the moment Cowork is switched on over a different plan that is still running. Nothing for Free, Beta or a plan given by hand,
 * nor for the Suite bundle (its video, analytics and AI pass keep running to the end of their period, so crediting it would count them twice)
 * (no paid order to value), nothing when renewing Cowork itself.
 */
export async function upgradeCredit(env: Env, o: OrderRow, now: number): Promise<{ days: number; from: string } | null> {
  const sub = await env.DB.prepare('SELECT plan, status, current_period_end FROM subscriptions WHERE user_id = ?1').bind(o.user_id).first<Row>();
  if (!sub || !sub.plan || sub.plan === 'cowork' || sub.plan === 'free' || sub.plan === 'suite' || sub.status !== 'active' || sub.current_period_end === null || sub.current_period_end <= now) return null;
  const last = await env.DB.prepare("SELECT amount_cents, interval FROM orders WHERE user_id = ?1 AND plan_id = ?2 AND status = 'paid' AND id != ?3 ORDER BY paid_at DESC LIMIT 1").bind(o.user_id, sub.plan, o.id).first<{ amount_cents: number; interval: Interval }>();
  if (!last || last.amount_cents <= 0 || o.amount_cents <= 0) return null;
  const period = (last.interval === 'year' ? 365 : 30) * 86400;
  const share = Math.min(1, (sub.current_period_end - now) / period);
  const perDay = o.amount_cents / (o.interval === 'year' ? 365 : 30);
  const days = Math.min(Math.floor((last.amount_cents * share) / perDay), UPGRADE_CAP_DAYS[o.interval]);
  return days > 0 ? { days, from: sub.plan } : null;
}

/** The API add-on only makes sense on top of an active Pro plan. */
/** No active Cowork or Suite: a Pro + pass bundle would replace it with Pro. */
export async function freeOrPro(env: Env, userId: string, now: number): Promise<boolean> {
  const row = await env.DB.prepare('SELECT plan, status, current_period_end FROM subscriptions WHERE user_id = ?1').bind(userId).first<Row>();
  const live = !!row && row.status === 'active' && (row.current_period_end === null || row.current_period_end > now);
  return !(live && (row?.plan === 'cowork' || row?.plan === 'suite'));
}

/** Creator also goes on top of Cowork and Suite (an active paid plan that is not Free). */
export async function creatorAllowed(env: Env, userId: string, now: number): Promise<boolean> {
  const row = await env.DB.prepare('SELECT plan, status, current_period_end FROM subscriptions WHERE user_id = ?1').bind(userId).first<Row>();
  return !!row && ['pro', 'cowork', 'suite'].includes(row.plan ?? '') && row.status === 'active' && (row.current_period_end === null || row.current_period_end > now);
}

export async function addonAllowed(env: Env, userId: string, now: number): Promise<boolean> {
  const row = await env.DB.prepare('SELECT plan, status, current_period_end FROM subscriptions WHERE user_id = ?1').bind(userId).first<Row>();
  return !!row && row.plan === 'pro' && row.status === 'active' && (row.current_period_end === null || row.current_period_end > now);
}

/**
 * Marks the order paid and switches the plan on, exactly once however many things report the payment.
 * Returns 'paid' for the call that did it, 'already' when it was paid before, 'missing' when there is no such order.
 * If switching the plan on fails the order goes back to pending (so the next report retries it) and the error is thrown.
 */
export async function fulfillOrder(env: Env, orderId: string, txRef: string | null = null, note: string | null = null): Promise<'paid' | 'already' | 'missing'> {
  const now = Math.floor(Date.now() / 1000);
  const claim = await env.DB
    .prepare(`UPDATE orders SET status = 'paid', paid_at = ?2, tx_ref = COALESCE(?3, tx_ref), note = COALESCE(?4, note) WHERE id = ?1 AND (status IN ('pending', 'expired') OR (status = 'failed' AND provider = 'monobank'))`)
    .bind(orderId, now, txRef, note)
    .run();
  const order = await env.DB.prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ?1`).bind(orderId).first<OrderRow>();
  if (!order) return 'missing';
  if (!(claim.meta?.changes ?? 0)) return 'already';
  try {
    await activate(env, order, now);
  } catch (err) {
    await env.DB.prepare(`UPDATE orders SET status = 'pending', paid_at = NULL WHERE id = ?1`).bind(orderId).run().catch(() => undefined);
    throw err;
  }
  await sendReceipt(env, order, now).catch(() => undefined);
  return 'paid';
}

const escHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** When access really ends after this order (a renewal starts from the old end, so it is not simply now + one period). */
async function periodEnd(env: Env, o: OrderRow, now: number): Promise<number> {
  const table = o.plan_id === 'video' ? 'video_subscriptions' : o.plan_id === 'ai-pass' ? 'ai_pass' : o.plan_id === 'lab' ? 'lab_pass' : o.plan_id === 'creator' ? 'creator_pass' : o.plan_id === 'analytics' ? 'analytics_subscriptions' : 'subscriptions';
  try {
    const row = await env.DB.prepare(`SELECT current_period_end FROM ${table} WHERE user_id = ?1`).bind(o.user_id).first<{ current_period_end: number | null }>();
    if (row?.current_period_end) return row.current_period_end;
  } catch { /* fall back below */ }
  return addInterval(now, o.interval);
}

/** The receipt e-mail (only when Resend is set up). Never blocks or fails an activation. */
export async function sendReceipt(env: Env, o: OrderRow, now: number): Promise<void> {
  if (!emailConfigured(env)) return;
  let to = '';
  let name = '';
  try { const b = JSON.parse(o.billing) as { email?: string; name?: string }; to = b.email ?? ''; name = b.name ?? ''; } catch { return; }
  if (!to) return;
  const amount = `${(o.amount_cents / 100).toFixed(2)} ${o.currency}`;
  if (o.plan_id === BALANCE_PLAN_ID) {
    const how = o.provider === 'crypto' ? 'Crypto (Solana)' : 'Card';
    const balance = `$${((await getBalanceMicro(env, o.user_id)) / MICRO_PER_USD).toFixed(2)}`;
    const rows = [`Added to your balance: ${amount}`, `Balance now: ${balance}`, `Paid with: ${how}`, `Order: ${o.id}`];
    await sendMail(env, {
      to,
      optional: true,
      subject: 'Your Vane receipt: balance top-up',
      text: `${name ? `Hi ${name},\n\n` : ''}Thank you, your payment was received and ${amount} was added to your Vane balance.\n\n${rows.join('\n')}\n\nThe balance pays for extra posts and AI credits beyond your plan, only if you switch paying for extra use on. It is not a subscription: nothing renews or is charged again.\n`,
      html: `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111"><h2 style="margin:0 0 12px">Payment received</h2><p style="margin:0 0 16px">${name ? `Hi ${escHtml(name)}, t` : 'T'}hank you. <b>${escHtml(amount)}</b> was added to your Vane balance.</p><table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map((l) => { const i = l.indexOf(':'); return `<tr><td style="padding:6px 0;color:#666">${escHtml(l.slice(0, i))}</td><td style="padding:6px 0;text-align:right">${escHtml(l.slice(i + 1).trim())}</td></tr>`; }).join('')}</table><p style="margin:20px 0 0;font-size:12px;color:#777">The balance pays for extra posts and AI credits beyond your plan, only if you switch paying for extra use on. It is not a subscription: nothing renews or is charged again.</p></div>`,
    });
    return;
  }
  const until = new Date((await periodEnd(env, o, now)) * 1000).toISOString().slice(0, 10);
  const how = o.provider === 'crypto' ? 'Crypto (Solana)' : o.provider === 'paypal' ? 'PayPal' : 'Card';
  const renews = o.provider === 'paypal';
  const lines = [`Plan: ${o.plan_name} (${o.interval === 'year' ? '1 year' : '1 month'})`, `Amount: ${amount}`, `Paid with: ${how}`, `Active until about: ${until}`, `Order: ${o.id}`];
  await sendMail(env, {
    to,
    optional: true,
    subject: `Your Vane receipt: ${o.plan_name}`,
    text: `${name ? `Hi ${name},\n\n` : ''}Thank you, your payment was received and ${o.plan_name} is active.\n\n${lines.join('\n')}\n\n${renews ? 'This plan renews automatically every ' + (o.interval === 'year' ? 'year' : 'month') + ' until you cancel. Cancel any time in your PayPal account under Settings, Payments, Manage automatic payments, or write to us.' : 'The plan is not renewed automatically: pay again from vaneapp.dev/pricing when the period ends.'}\n`,
    html: `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111"><h2 style="margin:0 0 12px">Payment received</h2><p style="margin:0 0 16px">${name ? `Hi ${escHtml(name)}, t` : 'T'}hank you. <b>${escHtml(o.plan_name)}</b> is active on your account.</p><table style="width:100%;border-collapse:collapse;font-size:14px">${lines.map((l) => { const i = l.indexOf(':'); return `<tr><td style="padding:6px 0;color:#666">${escHtml(l.slice(0, i))}</td><td style="padding:6px 0;text-align:right">${escHtml(l.slice(i + 1).trim())}</td></tr>`; }).join('')}</table><p style="margin:20px 0 0;font-size:12px;color:#777">${renews ? 'This plan renews automatically every ' + (o.interval === 'year' ? 'year' : 'month') + ' until you cancel. Cancel any time in your PayPal account under Settings, Payments, Manage automatic payments, or write to us.' : 'The plan is not renewed automatically. Pay again from vaneapp.dev/pricing when the period ends.'}</p></div>`,
  });
}

export const orderView = (o: OrderRow): Record<string, unknown> => ({
  id: o.id, planId: o.plan_id, planName: o.plan_name, interval: o.interval, amountCents: o.amount_cents, currency: o.currency,
  method: o.provider, status: o.status, createdAt: o.created_at, expiresAt: o.expires_at, paidAt: o.paid_at,
});

export { getPlan };
