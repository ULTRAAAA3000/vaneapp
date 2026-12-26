import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { analyticsScope } from '../lib/workspaceanalytics';
import { isAnalyticsPro } from '../lib/analyticsdata';
import { fail, failCode, json, methodNotAllowed, UUID_RE } from '../lib/http';
import { VANE } from '../lib/analyticsquery';
import { STAGE_AGES } from '../lib/metrics';
import { nowSeconds } from '../lib/usage';

/** A post on the Vane profile has no snapshots: its growth is read back from the dates of its reactions (the author's own left out), for each stage that has passed. */
async function vaneStages(env: Env, postId: string, authorId: string, sentAt: number, now: number): Promise<{ stage: number; taken_at: number; views: null; likes: number; replies: number; reposts: number }[]> {
  const out: { stage: number; taken_at: number; views: null; likes: number; replies: number; reposts: number }[] = [];
  for (let i = 0; i < STAGE_AGES.length; i++) {
    const at = sentAt + STAGE_AGES[i];
    if (at > now) break;
    const n = async (table: string): Promise<number> => (await env.DB.prepare(`SELECT COUNT(*) n FROM ${table} WHERE post_id = ?1 AND user_id <> ?2 AND created_at <= ?3`).bind(postId, authorId, at).first<{ n: number }>())?.n ?? 0;
    out.push({ stage: i + 1, taken_at: at, views: null, likes: await n('profile_post_likes'), replies: await n('profile_post_comments'), reposts: await n('profile_post_reposts') });
  }
  return out;
}

/** A post published in the network's own app (lib/outside.ts): the numbers a day after publishing, when they were read then, and the latest ones. */
async function outsidePost(env: Env, id: string, userId: string): Promise<{ sent_at: number; channel_id: string; stages: unknown[] } | null> {
  const r = await env.DB.prepare('SELECT * FROM outside_posts WHERE id = ?1 AND user_id = ?2').bind(id, userId)
    .first<{ sent_at: number; channel_id: string; stage: number; taken_at: number; likes: number | null; replies: number | null; reposts: number | null; day_likes: number | null; day_replies: number | null; day_reposts: number | null }>()
    .catch(() => null);
  if (!r) return null;
  const day = r.stage > 2 && r.day_likes !== null ? [{ stage: 2, taken_at: r.sent_at + 86400, views: null, likes: r.day_likes, replies: r.day_replies, reposts: r.day_reposts }] : [];
  return { sent_at: r.sent_at, channel_id: r.channel_id, stages: [...day, { stage: r.stage, taken_at: r.taken_at, views: null, likes: r.likes, replies: r.replies, reposts: r.reposts }] };
}

/** How one post grew: the snapshots taken 1 hour, 24 hours, 7 days and 30 days after it went out (Pro). */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const sc = await analyticsScope(request, env);
  if (!sc.ok) return sc.response;
  const auth = { userId: sc.scope.userId };
  if (!(await isAnalyticsPro(env, auth.userId))) return failCode(402, 'pro_required', 'The growth of a post over time is part of Analytics Pro.');
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'Bad post id.');
  try {
    const own = await env.DB
      .prepare(`SELECT p.sent_at, c.type, p.channel_id FROM posts p JOIN channels c ON c.id = p.channel_id WHERE p.id = ?1 AND p.user_id = ?2 AND p.status = 'sent'`)
      .bind(id, auth.userId)
      .first<{ sent_at: number; type: string; channel_id: string }>();
    if (!own) {
      const o = await outsidePost(env, id, auth.userId);
      if (!o || (sc.scope.allowed && !sc.scope.allowed.includes(o.channel_id))) return fail(404, 'Post not found.');
      return json({ ok: true, sentAt: o.sent_at, stages: o.stages });
    }
    if (sc.scope.allowed && !sc.scope.allowed.includes(own.channel_id)) return fail(404, 'Post not found.');
    if (own.type === VANE) return json({ ok: true, sentAt: own.sent_at, stages: await vaneStages(env, id, auth.userId, own.sent_at, nowSeconds()) });
    const { results } = await env.DB
      .prepare('SELECT stage, taken_at, views, likes, replies, reposts FROM post_metrics WHERE post_id = ?1 ORDER BY stage')
      .bind(id)
      .all<{ stage: number; taken_at: number; views: number | null; likes: number | null; replies: number | null; reposts: number | null }>();
    return json({ ok: true, sentAt: own.sent_at, stages: results });
  } catch {
    return json({ ok: true, sentAt: null, stages: [] });
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
