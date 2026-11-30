/** GET /api/billing/plan?id=pro → the plan the checkout page is about to sell (also one that is not on the landing page, like the AI Pass). */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, json, methodNotAllowed } from '../lib/http';
import { BALANCE_PLAN_ID, parseTopUpCents, topUpPlan } from '../lib/balance';
import { earlyBirdPercent } from '../lib/beta';
import { requireUser } from '../lib/auth';
import { billingEnabled, earlyBirdCents, getPlan, isBuyable, previewActive, publicInBeta } from '../lib/billing';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const q = new URL(request.url).searchParams;
  const id = q.get('id') ?? '';
  // ?id=balance&amount=25 → a top-up of $25 (not a catalog plan: the amount is the buyer's, checked here and again at checkout)
  const cents = id === BALANCE_PLAN_ID ? parseTopUpCents(q.get('amount')) : null;
  if (id === BALANCE_PLAN_ID && cents === null) return fail(400, 'Choose an amount in whole dollars, from $10 to $500.');
  const p = cents !== null ? topUpPlan(cents) : /^[a-z0-9-]{1,40}$/.test(id) ? await getPlan(env, id) : null;
  const beta = await publicInBeta(env);   // Beta mode: nothing is for sale, the buttons say "Public in Beta"
  const preview = !beta && !billingEnabled(env) && (await previewActive(env, request));
  if (!p || (!p.isActive && !preview)) return fail(404, 'This plan does not exist or is not on sale.');
  // A signed-in Beta tester sees (and pays) the Early Bird price: the plan's own price is shown struck through (not for a top-up)
  const auth = p.id === BALANCE_PLAN_ID ? null : await requireUser(request, env);
  const percent = auth?.ok ? await earlyBirdPercent(env, auth.userId) : 0;
  const off = (c: number | null): number | null => (c !== null && percent > 0 ? earlyBirdCents(c, percent) : c);
  return json({
    ok: true,
    beta,
    plan: {
      id: p.id, kind: p.kind, name: p.name, tagline: p.tagline, badge: p.badge, priceCents: off(p.priceCents), yearlyPriceCents: off(p.yearlyPriceCents),
      earlyBirdPercent: percent, comparePriceCents: percent > 0 ? p.priceCents : p.comparePriceCents, currency: p.currency, interval: p.interval, features: p.features, ctaLabel: p.ctaLabel, buyable: preview || (!beta && billingEnabled(env) && isBuyable(p)),
    },
  });
};
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
