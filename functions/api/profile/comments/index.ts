/**
 * GET  /api/profile/comments?postId=<uuid>&limit=20&before=<next>   — a post's comments, newest first, each with `replyCount` and its
 *                                                                     first replies in `replies`. No sign-in needed.
 * GET  /api/profile/comments?postId=<uuid>&parentId=<uuid>&limit=20&after=<next>
 *                                                                   — the replies of one comment, oldest first.
 * POST /api/profile/comments   { postId, body, parentId? }           — add a comment, or a reply to the comment `parentId` (sign-in required).
 * An account that moderation switched off commenting for gets 403 comments_blocked (lib/commentmoderation.ts).
 * The same profanity filter as posts (lib/moderation.ts) applies; only a post that is public right now takes a comment.
 * Answer (GET):  { ok, comments: [...], next }
 * Answer (POST): { ok, comment, count }   (count = every comment and reply of the post)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { requireUser } from '../../lib/auth';
import { commentsBlocked, COMMENTS_BLOCKED_MESSAGE } from '../../lib/commentmoderation';
import { addComment, commentBelongsTo, featureMissing, listComments, listReplies, MAX_COMMENT_LENGTH } from '../../lib/comments';
import { blockedFromPost, blockedHandles } from '../../lib/feedaccess';
import { siteOrigin, toCommentDto } from '../../lib/feedapi';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../../lib/http';
import { textProblem } from '../../lib/moderation';
import { postIsPublic } from '../../lib/profileposts';
import { bump, retryAfter } from '../../lib/throttle';

const MAX_PER_WINDOW = 60;     // new comments
const WINDOW_SECONDS = 600;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const postId = url.searchParams.get('postId') ?? '';
  if (!UUID_RE.test(postId)) return fail(400, 'postId is required.');
  const limitRaw = Number(url.searchParams.get('limit'));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;
  const parentId = url.searchParams.get('parentId');
  if (parentId !== null && !UUID_RE.test(parentId)) return fail(400, 'parentId must be a comment id.');

  const auth = await requireUser(request, env);
  const viewer = auth.ok ? auth.userId : null;
  const site = siteOrigin(request);
  try {
    // The comments of a post are as public as the post: a hidden, deleted or unpublished post has none to read, and nor has a person its author blocked.
    if (!(await postIsPublic(env, postId)) || (await blockedFromPost(env, viewer, postId))) return fail(404, 'This post is not available.');
    if (parentId && !(await commentBelongsTo(env, parentId, postId))) return fail(404, 'That comment is gone.');
    const page = parentId
      ? await listReplies(env, parentId, { limit, after: url.searchParams.get('after') })
      : await listComments(env, postId, { limit, before: url.searchParams.get('before') });
    const muted = await blockedHandles(env, viewer);   // what the people you blocked wrote is not shown to you
    const shown = muted.size ? page.comments.filter((c) => !c.handle || !muted.has(c.handle)) : page.comments;
    return json({ ok: true, comments: shown.map((c) => toCommentDto(c, site, viewer)), next: page.next }, 200, { 'Cache-Control': 'no-store' });
  } catch (err) {
    if (featureMissing(err)) return json({ ok: true, comments: [], next: null }, 200, { 'Cache-Control': 'no-store' });
    throw err;
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  if (await commentsBlocked(env, auth.userId)) return failCode(403, 'comments_blocked', COMMENTS_BLOCKED_MESSAGE);
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.postId !== 'string' || !UUID_RE.test(b.postId) || typeof b.body !== 'string') return fail(400, 'Send { postId, body }.');
  if (b.parentId !== undefined && b.parentId !== null && (typeof b.parentId !== 'string' || !UUID_RE.test(b.parentId))) return fail(400, 'parentId must be a comment id.');
  const parentId = typeof b.parentId === 'string' ? b.parentId : null;
  const body = b.body.trim();
  if (!body) return fail(400, 'A comment cannot be empty.');
  if ([...body].length > MAX_COMMENT_LENGTH) return fail(400, `A comment can be up to ${MAX_COMMENT_LENGTH} characters.`);
  const dirty = textProblem(env, body);
  if (dirty) return failCode(422, 'profanity', dirty);

  const key = `comment:${auth.userId}`;
  const wait = await retryAfter(env, key, MAX_PER_WINDOW);
  if (wait) return failCode(429, 'slow_down', `Too many comments in a short time. Try again in ${Math.ceil(wait / 60)} min.`);
  await bump(env, key, WINDOW_SECONDS);

  try {
    const r = await addComment(env, auth.userId, b.postId, body, parentId);
    if (!r.ok) return fail(r.status, r.error);
    const site = siteOrigin(request);
    return json({ ok: true, comment: toCommentDto(r.comment, site, auth.userId), count: r.count });
  } catch (err) {
    if (featureMissing(err)) {
      return parentId
        ? failCode(503, 'migration_needed', 'Replies are not switched on yet: run `npm run db:migrate:comment-replies` once.')
        : failCode(503, 'migration_needed', 'Comments are not switched on yet: run `npm run db:migrate:profile-post-comments` once.');
    }
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
