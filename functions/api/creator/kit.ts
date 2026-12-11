/**
 * The media kit.
 * GET /api/creator/kit   → { kit | null, stats, candidates, suggest }   candidates = the person's best sent posts (to pick highlights from)
 * PUT /api/creator/kit   { slug, title, tagline, bio, niche, email, accent, rates[], show{}, topPosts[], published }  → saves, { kit }
 * The public page is /kit/<slug> (lib/creatorpages.ts); it exists only while `published` is on and the pass is active.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { requireCreator } from '../lib/creatorpass';
import { getKit, loadStats, saveKit } from '../lib/creator';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const [kit, stats, user] = await Promise.all([
    getKit(env, g.userId).catch(() => null),
    loadStats(env, g.userId, 90),
    env.DB.prepare('SELECT email, name FROM users WHERE id = ?1').bind(g.userId).first<{ email: string; name: string | null }>(),
  ]);
  const suggest = (user?.name || user?.email.split('@')[0] || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  const year = kit ? await loadStats(env, g.userId, 365) : stats;
  return json({ ok: true, kit, stats: { followers: stats.followers, reach: stats.reach, engagement: stats.engagement, posts: stats.posts, channels: stats.channels }, candidates: year.top, suggest, name: user?.name ?? '' }, 200, NO_STORE);
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 16_384);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.data)) return fail(400, 'Invalid request.');
  const r = await saveKit(env, g.userId, parsed.data);
  if (!r.ok) return failCode(r.status, r.status === 409 ? 'slug_taken' : 'kit_invalid', r.error);
  return json({ ok: true, kit: r.value });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
