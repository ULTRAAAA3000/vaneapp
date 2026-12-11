/**
 * POST /api/billing/checkout  { planId, amountUsd? (only for planId 'balance': a whole-dollar top-up, $10 to $500, never by PayPal), interval?: 'month'|'year', method: 'csob'|'paypal'|'monobank'|'crypto', asset?: 'usdt'|'usdc',
 *                               billing: { name, email, country, company?, vatId? }, accept: true, waiver?: true }   (waiver: required for EU / EEA / UK / CH buyers)
 *   → { ok, order: { id, status, planName, amountCents, … , payUrl? | crypto: { address, asset, mint, amount, solanaPayUrl } } }
 *
 * Creates (or, for the same choices while the old one is still open, reuses) the order. Card: the buyer goes to `payUrl`
 * (Monobank's page). Crypto: the buyer sends the exact `amount` to `address`; the checkout page watches for it.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { guestIdOf, notAGuestFeature } from '../lib/guest';
import { earlyBirdPercent } from '../lib/beta';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, EMAIL_RE } from '../lib/http';
import { addonAllowed, creatorAllowed, freeOrPro, billingEnabled, billingMethods, getPlan, previewActive, publicInBeta, ORDER_COLUMNS, orderView, PAY_WINDOW_SECONDS, quote, type Interval, type Method, type OrderRow } from '../lib/billing';
import { BALANCE_PLAN_ID, parseTopUpCents, topUpPlan } from '../lib/balance';
import { createInvoice, monobankCcy } from '../lib/monobank';
import { CSOB_CURRENCIES, initPayment, processUrl, randomOrderNo } from '../lib/csob';
import { buildPaymentUrl, csasCurrencies, randomOrderNumber } from '../lib/csas';
import { billingPlanId, createSubscription, PAYPAL_CURRENCIES } from '../lib/paypal';
import { SOLANA_ASSETS, type CryptoAsset } from '../lib/solana';
import { bump, retryAfter } from '../lib/throttle';
import { cryptoDetails } from './order';

const WITHDRAWAL_COUNTRIES = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH'.split(' '));
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  if (await guestIdOf(env, request)) return notAGuestFeature('Buying a plan');   // a guest has no real address to send a receipt to: make the account first
  if (await publicInBeta(env)) return failCode(409, 'public_in_beta', 'Public in Beta: payments are not open yet.');   // admin → Beta
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Send a JSON object.');

  const method = b.method as Method;
  if (method !== 'csob' && method !== 'csas' && method !== 'monobank' && method !== 'crypto' && method !== 'paypal') return fail(400, 'Choose how to pay.');
  if (!billingEnabled(env) && (await previewActive(env, request))) return fail(503, 'Preview only: payment is not connected yet, so nothing can be bought. (PayPal is not configured, or the plan is not switched on.)');
  if (!billingMethods(env)[method]) return fail(503, 'This payment method is not available.');
  const asset = (b.asset === 'usdc' ? 'usdc' : 'usdt') as CryptoAsset;
  const interval: Interval = b.interval === 'year' ? 'year' : 'month';

  const bill = isRecord(b.billing) ? b.billing : {};
  const billing = { name: text(bill.name, 100), email: text(bill.email, 160).toLowerCase(), country: text(bill.country, 20).toUpperCase(), company: text(bill.company, 120), vatId: text(bill.vatId, 40) };
  if (billing.name.length < 2) return fail(400, 'Enter your name.');
  if (!EMAIL_RE.test(billing.email)) return fail(400, 'Enter a valid email for the receipt.');
  if (!/^[A-Z]{2}$/.test(billing.country)) return fail(400, 'Choose your country.');

  // Agreement to the Terms and the purchase terms shown at checkout; in the EU / EEA / UK / Switzerland also the request for an immediate start (loss of the 14-day withdrawal right)
  if (b.accept !== true) return fail(400, 'Please agree to the Terms and the purchase terms to continue.');
  const waiver = WITHDRAWAL_COUNTRIES.has(billing.country);
  if (waiver && b.waiver !== true) return fail(400, 'Please confirm that you want the plan to start immediately.');

  // A top-up is not a plan from the catalog: the amount comes from the buyer and is checked here ($10 to $500, whole dollars).
  let plan: Awaited<ReturnType<typeof getPlan>>;
  let q: ReturnType<typeof quote>;
  let earlyBird = 0;
  if (b.planId === BALANCE_PLAN_ID) {
    const cents = parseTopUpCents(b.amountUsd);
    if (cents === null) return fail(400, 'Choose an amount in whole dollars, from $10 to $500.');
    plan = topUpPlan(cents);
    q = { ok: true, amountCents: cents, interval: 'month' };
  } else {
    plan = typeof b.planId === 'string' ? await getPlan(env, b.planId) : null;
    if (!plan) return fail(404, 'Plan not found.');
    earlyBird = await earlyBirdPercent(env, auth.userId);   // a Beta tester pays less, for life (admin → Beta)
    q = quote(plan, interval, earlyBird);
  }
  if (!plan) return fail(404, 'Plan not found.');
  if (!q.ok) return fail(409, q.error);
  const ccy = monobankCcy(plan.currency);
  if (method === 'monobank' && ccy === null) return fail(409, 'Card payment is not available for this price currency.');
  if (method === 'csob' && !CSOB_CURRENCIES.has(plan.currency)) return fail(409, 'Card payment is not available for this price currency.');
  if (method === 'csas' && !csasCurrencies(env).has(plan.currency)) return fail(409, 'Card payment is not available for this price currency.');
  // PayPal here is a subscription that renews by itself; a top-up is a single payment, and a renewal would put the same money on the balance again.
  if (method === 'paypal' && plan.id === BALANCE_PLAN_ID) return fail(409, 'A balance top-up is a single payment. Pay by card or crypto.');
  if (method === 'paypal' && !PAYPAL_CURRENCIES.has(plan.currency)) return fail(409, 'PayPal is not available for this price currency.');
  if (method === 'crypto' && plan.currency !== 'USD') return fail(409, 'Crypto payment is available for plans priced in USD only. Pay by card.');
  const now = Math.floor(Date.now() / 1000);
  if (plan.id === 'api-addon' && !(await addonAllowed(env, auth.userId, now))) return fail(409, 'The API add-on goes on top of an active Pro plan. Get Pro first.');
  if (plan.id === 'lab' && !(await addonAllowed(env, auth.userId, now))) return fail(409, 'Pro Lab goes on top of an active Pro plan. Get Pro first, or take Pro + Lab in one payment.');
  if (plan.id === 'creator' && !(await creatorAllowed(env, auth.userId, now))) return fail(409, 'Creator goes on top of an active paid plan. Get Pro first, or take Pro + Creator in one payment.');
  if ((plan.id === 'pro-creator' || plan.id === 'pro-lab') && !(await freeOrPro(env, auth.userId, now))) return fail(409, 'You already have a plan that is bigger than Pro. Take the add-on on its own instead.');

  const key = `checkout:${auth.userId}`;
  const wait = await retryAfter(env, key, 12);
  if (wait) return fail(429, 'Too many checkouts. Try again later.', { 'Retry-After': String(wait) });
  await bump(env, key, 3600);

  const record = { ...billing, consent: { terms: true, ...(method === 'paypal' ? { autoRenewal: true } : { noAutoRenewal: true }), immediateStart: waiver ? true : null, at: now } };
  const mint = method === 'crypto' ? SOLANA_ASSETS[asset].mint : null;
  const open = await env.DB
    .prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE user_id = ?1 AND plan_id = ?2 AND interval = ?3 AND provider = ?4 AND status = 'pending' AND expires_at > ?5 AND amount_cents = ?6 AND currency = ?8 AND COALESCE(provider_ref, '') ${method === 'crypto' ? '= ?7' : "<> '' AND ?7 IS NULL"} ORDER BY created_at DESC LIMIT 1`)
    .bind(auth.userId, plan.id, q.interval, method, now, q.amountCents, mint, plan.currency)
    .first<OrderRow>();
  if (open) {
    await env.DB.prepare('UPDATE orders SET billing = ?2 WHERE id = ?1').bind(open.id, JSON.stringify(record)).run();
    return json({ ok: true, order: await view(env, open) });
  }

  const id = crypto.randomUUID();
  let payMicro: number | null = null;
  if (method === 'crypto') {
    for (let i = 0; i < 12 && payMicro === null; i++) {
      const candidate = q.amountCents * 10_000 + 1 + Math.floor(Math.random() * 9_999);
      const clash = await env.DB.prepare(`SELECT 1 FROM orders WHERE provider = 'crypto' AND provider_ref = ?1 AND pay_micro = ?2 AND status IN ('pending', 'expired') AND expires_at > ?3`).bind(mint, candidate, now - 86_400).first();
      if (!clash) payMicro = candidate;
    }
    if (payMicro === null) return fail(503, 'Could not reserve a payment amount. Please try again.');
  }
  await env.DB
    .prepare(
      `INSERT INTO orders (id, user_id, plan_id, plan_name, interval, amount_cents, currency, provider, provider_ref, pay_micro, status, billing, created_at, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?13, ?7, ?8, ?9, 'pending', ?10, ?11, ?12)`,
    )
    .bind(id, auth.userId, plan.id, plan.name, q.interval, q.amountCents, method, mint, payMicro, JSON.stringify(record), now, now + PAY_WINDOW_SECONDS, plan.currency)
    .run();
  if (earlyBird > 0) await env.DB.prepare('UPDATE orders SET note = ?2 WHERE id = ?1').bind(id, `Early Bird -${earlyBird}%`).run();

  if (method === 'monobank') {
    const origin = ((env.APP_URL ?? '').replace(/\/+$/, '') || new URL(request.url).origin);
    const made = await createInvoice(env, {
      orderId: id, amountCents: q.amountCents, ccy: ccy as number, title: plan.id === BALANCE_PLAN_ID ? `Vane balance top-up $${q.amountCents / 100}` : `Vane ${plan.name}${q.interval === 'year' ? ' (1 year)' : ' (1 month)'}`, email: billing.email, planId: plan.id,
      redirectUrl: `${origin}/checkout?order=${id}`, webHookUrl: `${origin}/api/billing/monobank`, validitySeconds: PAY_WINDOW_SECONDS,
    });
    if (!made.ok) {
      await env.DB.prepare(`UPDATE orders SET status = 'failed', note = 'invoice not created' WHERE id = ?1`).bind(id).run();
      return fail(502, made.error);
    }
    await env.DB.prepare('UPDATE orders SET provider_ref = ?2, pay_url = ?3 WHERE id = ?1').bind(id, made.invoice.invoiceId, made.invoice.pageUrl).run();
  }
  if (method === 'csob') {
    const origin = ((env.APP_URL ?? '').replace(/\/+$/, '') || new URL(request.url).origin);
    const made = await initPayment(env, {
      orderId: id, orderNo: randomOrderNo(), amountCents: q.amountCents, currency: plan.currency,
      itemName: `Vane ${plan.name}`, description: plan.id === BALANCE_PLAN_ID ? `Vane balance top-up $${q.amountCents / 100}` : `Vane ${plan.name}, one ${q.interval === 'year' ? 'year' : 'month'}`, returnUrl: `${origin}/api/billing/csob`,
    });
    if (!made.ok) {
      await env.DB.prepare(`UPDATE orders SET status = 'failed', note = 'payment not created' WHERE id = ?1`).bind(id).run();
      return fail(502, 'The bank did not accept the request. Please try again in a moment.');
    }
    await env.DB.prepare('UPDATE orders SET provider_ref = ?2 WHERE id = ?1').bind(id, made.payId).run();
  }
  if (method === 'csas') {
    const origin = ((env.APP_URL ?? '').replace(/\/+$/, '') || new URL(request.url).origin);
    const orderNumber = randomOrderNumber();
    const payUrl = await buildPaymentUrl(env, {
      orderNumber, amountCents: q.amountCents, currency: plan.currency,
      description: plan.id === BALANCE_PLAN_ID ? `Vane balance top-up $${q.amountCents / 100}` : `Vane ${plan.name}, one ${q.interval === 'year' ? 'year' : 'month'}`,
      merchantData: id, returnUrl: `${origin}/api/billing/csas`,
    });
    if (!payUrl) {
      await env.DB.prepare(`UPDATE orders SET status = 'failed', note = 'payment not created' WHERE id = ?1`).bind(id).run();
      return fail(502, 'The bank did not accept the request. Please try again in a moment.');
    }
    await env.DB.prepare('UPDATE orders SET provider_ref = ?2, pay_url = ?3 WHERE id = ?1').bind(id, orderNumber, payUrl).run();
  }
  if (method === 'paypal') {
    const origin = ((env.APP_URL ?? '').replace(/\/+$/, '') || new URL(request.url).origin);
    const planId = await billingPlanId(env, `Vane ${plan.name} (${q.interval === 'year' ? 'yearly' : 'monthly'})`, q.amountCents, plan.currency, q.interval);
    const made = planId ? await createSubscription(env, { planId, orderId: id, email: billing.email, returnUrl: `${origin}/checkout?order=${id}`, cancelUrl: `${origin}/checkout?plan=${plan.id}` }) : null;
    if (!made?.ok) {
      await env.DB.prepare(`UPDATE orders SET status = 'failed', note = 'subscription not created' WHERE id = ?1`).bind(id).run();
      return fail(502, 'PayPal did not accept the request. Please try again in a moment.');
    }
    await env.DB.prepare('UPDATE orders SET provider_ref = ?2, pay_url = ?3 WHERE id = ?1').bind(id, made.id, made.approveUrl).run();
  }
  const row = await env.DB.prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ?1`).bind(id).first<OrderRow>();
  return json({ ok: true, order: await view(env, row as OrderRow) }, 201);
};

async function view(env: Env, o: OrderRow): Promise<Record<string, unknown>> {
  const open = o.status === 'pending';
  const payUrl = o.provider === 'csob' ? (open && o.provider_ref ? await processUrl(env, o.provider_ref) : null) : o.provider === 'monobank' || o.provider === 'paypal' || o.provider === 'csas' ? o.pay_url : null;
  return { ...orderView(o), payUrl, crypto: cryptoDetails(env, o) };
}

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
