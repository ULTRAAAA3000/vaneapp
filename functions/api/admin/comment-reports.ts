/**
 * Reports on comments, admin side (/admin → Reports → Comments).
 *
 * GET /api/admin/comment-reports   → { ok, open, comments: [one entry per reported comment, with its reports], blocked: [accounts that may not comment] }
 * PUT /api/admin/comment-reports
 *   { action: 'dismiss', commentId }                    the comment is fine: its open reports are closed
 *   { action: 'remove', commentId, reason? }            delete this comment (its replies go with it)
 *   { action: 'removeAll', userId, reason? }            delete every comment and reply of this author
 *   { action: 'block' | 'unblock', userId, reason? }    switch commenting off or back on for the account
 * The author is told in Activity about each; `reason` is shown to them. The rules are in lib/commentmoderation.ts.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { clean } from '../lib/applications';
import { dismissCommentReports, listCommentBlocks, listCommentReports, MAX_MOD_REASON, NEEDS_MIGRATION, removeAllComments, removeOneComment, setCommentBlock } from '../lib/commentmoderation';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  try {
    const [comments, blocked] = await Promise.all([listCommentReports(env), listCommentBlocks(env)]);
    return json({ ok: true, open: comments.filter((c) => c.status === 'open').length, comments, blocked });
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
      const commentId = id(b.commentId);
      if (!commentId) return fail(400, 'commentId is required.');
      if (b.action === 'dismiss') {
        if (!(await dismissCommentReports(env, commentId))) return fail(404, 'No open reports for this comment.');
        await audit(env, request, 'comment-report.dismiss', commentId);
        return json({ ok: true });
      }
      const removed = await removeOneComment(env, commentId, reason);
      if (!removed) return fail(404, 'This comment no longer exists.');
      await audit(env, request, 'comment.remove', commentId, { author: removed.authorId, reason });
      return json({ ok: true });
    }
    const userId = id(b.userId);
    if (b.action === 'removeAll' || b.action === 'block' || b.action === 'unblock') {
      if (!userId) return fail(400, 'userId is required.');
      if (b.action === 'removeAll') {
        const n = await removeAllComments(env, userId, reason);
        if (n === null) return fail(404, 'This account has no comments.');
        await audit(env, request, 'comment.remove-all', userId, { count: n, reason });
        return json({ ok: true, removed: n });
      }
      if (!(await setCommentBlock(env, userId, b.action === 'block', reason))) return fail(404, 'No such account.');
      await audit(env, request, `comments.${b.action}`, userId, { reason });
      return json({ ok: true });
    }
    return fail(400, "action must be 'dismiss', 'remove', 'removeAll', 'block' or 'unblock'.");
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
