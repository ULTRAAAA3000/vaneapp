/**
 * Public API: simple analytics. The numbers behind Vane's Analytics page, cut down to what a small dashboard needs.
 *
 *   GET /api/v1/analytics?days=7..30   (30 by default; the free analytics window is 30 days, longer needs Analytics Pro)
 *     &group=<id>   only the channels of one channel group (GET /api/v1/groups); without it, all channels
 *     → { ok, days, totals, prev, daily, top, recent, channels }
 *       totals / prev  posts, views, likes, replies, reposts for this window and the one right before it (to show "+12%")
 *       daily          one row per day with posts
 *       top            the three best posts by reactions
 *       recent         the latest ten posts with their numbers
 *
 * Read-only and not metered. A test key reads real numbers (nothing is changed).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { agentLogged } from '../lib/agentlog';
import { FREE_DAYS, isAnalyticsPro, PRO_DAYS } from '../lib/analyticsdata';
import { listChannels, NO_VANE, pickChannels, queryDaily, queryPosts, queryTotals, type Filter } from '../lib/analyticsquery';
import { requireApiKey } from '../lib/apikeys';
import { groupChannels } from '../lib/groups';
import { fail, json, methodNotAllowed } from '../lib/http';
import { nowSeconds } from '../lib/usage';

const dayOf = (t: number): string => new Date(t * 1000).toISOString().slice(0, 10);
const EMPTY = { posts: 0, views: 0, likes: 0, replies: 0, reposts: 0, ...NO_VANE };

export const onRequestGet: PagesFunction<Env> = agentLogged('analytics.read', async ({ request, env }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  const now = nowSeconds();
  const maxDays = (await isAnalyticsPro(env, auth.userId, now)) ? PRO_DAYS : FREE_DAYS;
  const query = new URL(request.url).searchParams;
  const groupId = query.get('group');
  const only = await groupChannels(env, auth.userId, groupId);
  if (groupId && !only) return fail(404, 'No such group.');
  const asked = Number(query.get('days'));
  const days = Number.isInteger(asked) && asked >= 7 ? Math.min(asked, maxDays, 90) : Math.min(30, maxDays);
  const since = now - days * 86400;
  try {
    const all = await listChannels(env, auth.userId, dayOf(since));
    const channels = only ? all.filter((c) => only.includes(c.id)) : all;
    const f: Filter = { userId: auth.userId, since, channels: pickChannels('all', channels), q: '' };
    const [totals, prev, daily, top, recent] = await Promise.all([
      queryTotals(env, f),
      queryTotals(env, { ...f, since: since - days * 86400, until: since }),
      queryDaily(env, f),
      queryPosts(env, f, 'reactions', 3, 0),
      queryPosts(env, f, 'new', 10, 0),
    ]);
    return json({
      ok: true, days, totals, prev, daily,
      top: top.items.filter((x) => (x.likes ?? 0) + (x.replies ?? 0) + (x.reposts ?? 0) > 0),
      recent: recent.items,
      channels: channels.map((c) => ({ id: c.id, platform: c.type, name: c.name, posts: c.posts })),
    });
  } catch {
    // A database that has not had its analytics update yet: an empty answer, as the dashboard gives.
    return json({ ok: true, days, totals: EMPTY, prev: EMPTY, daily: [], top: [], recent: [], channels: [] });
  }
});

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
