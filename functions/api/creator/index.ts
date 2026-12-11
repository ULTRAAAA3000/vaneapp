/**
 * Creator: the overview.   GET /api/creator   → { pass, stats, kit, deals, due, channels }
 * Everything is the signed-in person's own; the route answers 403 `no_creator` without an active Creator pass.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed } from '../lib/http';
import { requireCreator } from '../lib/creatorpass';
import { getKit, listDeals, loadStats, summarize } from '../lib/creator';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const [stats, kit, deals] = await Promise.all([
    loadStats(env, g.userId, 30),
    getKit(env, g.userId).catch(() => null),
    listDeals(env, g.userId).catch(() => []),
  ]);
  const at = Math.floor(Date.now() / 1000);
  const due = deals
    .filter((d) => !['paid', 'lost', 'lead'].includes(d.stage))
    .flatMap((d) => d.deliverables.filter((x) => !x.done).map((x) => ({ dealId: d.id, brand: d.brand, text: x.text, dueAt: d.dueAt })))
    .filter((x) => x.dueAt !== null && x.dueAt < at + 14 * 86400)
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))
    .slice(0, 6);
  const [plans, user] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM creator_weeks WHERE user_id = ?1').bind(g.userId).first<{ n: number }>().catch(() => null),
    env.DB.prepare('SELECT name, email FROM users WHERE id = ?1').bind(g.userId).first<{ name: string | null; email: string }>(),
  ]);
  const { results: chans } = await env.DB.prepare('SELECT id, type, name FROM channels WHERE user_id = ?1 AND is_active = 1 ORDER BY created_at').bind(g.userId).all<{ id: string; type: string; name: string }>();
  return json({ ok: true, pass: { endsAt: g.endsAt }, planned: (plans?.n ?? 0) > 0, name: kit?.title || user?.name || user?.email.split('@')[0] || '', stats, kit: kit ? { slug: kit.slug, published: kit.published, title: kit.title } : null, deals: { ...summarize(deals, at), total: deals.length }, due, channels: chans }, 200, { 'Cache-Control': 'no-store' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
