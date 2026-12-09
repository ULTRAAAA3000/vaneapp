/**
 * Reports on profile posts, admin side (/admin → Reports).
 *
 * GET /api/admin/post-reports   → { ok, open, posts: [one entry per reported post, with its reports], blocked: [authors who may not post] }
 * PUT /api/admin/post-reports
 *   { action: 'dismiss', postId }                     the post is fine: its open reports are closed
 *   { action: 'remove', postId, reason?, block? }     delete the post from the feed and the author's page; block: true also blocks the author
 *   { action: 'block' | 'unblock', userId, reason? }  switch posting to the Vane feed off or back on
 * The author is told in Activity about a removal, a block and an unblock; `reason` is shown to them. The rules are in lib/postmoderation.ts.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { clean } from '../lib/applications';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { dismissReports, listFeedBlocks, listPostReports, MAX_MOD_REASON, NEEDS_MIGRATION, removePost, setFeedBlock } from '../lib/postmoderation';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  try {
    const [posts, blocked] = await Promise.all([listPostReports(env), listFeedBlocks(env)]);
    return json({ ok: true, open: posts.filter((p) => p.status === 'open').length, posts, blocked });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  const reason = clean(b.reason, MAX_MOD_REASON);
  const id = (v: unknown): string | null => (typeof v === 'string' && UUID_RE.test(v) ? v : null);

  try {
    if (b.action === 'dismiss' || b.action === 'remove') {
      const postId = id(b.postId);
      if (!postId) return fail(400, 'postId is required.');
      if (b.action === 'dismiss') {
        if (!(await dismissReports(env, postId))) return fail(404, 'No open reports for this post.');
        await audit(env, request, 'post-report.dismiss', postId);
        return json({ ok: true });
      }
      const removed = await removePost(env, postId, reason);
      if (!removed) return fail(404, 'This post no longer exists.');
      if (b.block === true) await setFeedBlock(env, removed.authorId, true, reason);
      await audit(env, request, 'post.remove', postId, { author: removed.authorId, reason, block: b.block === true });
      return json({ ok: true });
    }
    if (b.action === 'block' || b.action === 'unblock') {
      const userId = id(b.userId);
      if (!userId) return fail(400, 'userId is required.');
      if (!(await setFeedBlock(env, userId, b.action === 'block', reason))) return fail(404, 'No such account.');
      await audit(env, request, `feed.${b.action}`, userId, { reason });
      return json({ ok: true });
    }
    return fail(400, "action must be 'dismiss', 'remove', 'block' or 'unblock'.");
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
