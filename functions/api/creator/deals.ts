/**
 * Brand deals.
 * GET    /api/creator/deals                          → { deals, summary }
 * POST   /api/creator/deals { brand, title?, contact?, stage?, value?, currency?, dueAt?, notes?, deliverables? }   → { id }
 * PATCH  /api/creator/deals { id, …any of the fields above, share? }                    → { deal }
 * POST   /api/creator/deals { action: 'new_link', id }     → { token }   (the old link of the brand stops working)
 * DELETE /api/creator/deals?id=
 * The page of the brand is /deal/<token> (lib/creatorpages.ts): only while `share` is on; it never shows money, notes or contact.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { requireCreator } from '../lib/creatorpass';
import { createDeal, DEALS_MAX, deleteDeal, getDeal, listDeals, newDealToken, readDeal, summarize, updateDeal } from '../lib/creator';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const deals = await listDeals(env, g.userId);
  return json({ ok: true, deals, summary: summarize(deals) }, 200, NO_STORE);
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 16_384);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Invalid request.');
  if (b.action === 'new_link') {
    if (typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which deal?');
    const t = await newDealToken(env, g.userId, b.id);
    return t ? json({ ok: true, token: t }) : fail(404, 'Not found.');
  }
  const f = readDeal(b, false);
  if (typeof f === 'string') return failCode(400, 'deal_invalid', f);
  const id = await createDeal(env, g.userId, f);
  return id ? json({ ok: true, id }, 201) : failCode(409, 'deals_limit', `You can keep up to ${DEALS_MAX} deals. Delete some old ones first.`);
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 16_384);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which deal?');
  const f = readDeal(b, true);
  if (typeof f === 'string') return failCode(400, 'deal_invalid', f);
  if (!(await updateDeal(env, g.userId, b.id, f))) return fail(404, 'Not found.');
  return json({ ok: true, deal: await getDeal(env, g.userId, b.id) });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'Which deal?');
  return (await deleteDeal(env, g.userId, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH, DELETE');
