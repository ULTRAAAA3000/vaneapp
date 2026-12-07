/**
 * GET  /api/profile/comments?postId=<uuid>&limit=20&before=<next>   — a post's comments, newest first. No sign-in needed.
 * POST /api/profile/comments   { postId, body }                      — add a comment (sign-in required).
 * The same profanity filter as posts (lib/moderation.ts) applies; only a post that is public right now takes a comment.
 * Answer (GET):  { ok, comments: [...], next }
 * Answer (POST): { ok, comment, count }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { requireUser } from '../../lib/auth';
import { addComment, featureMissing, listComments, MAX_COMMENT_LENGTH } from '../../lib/comments';
import { siteOrigin, toCommentDto } from '../../lib/feedapi';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../../lib/http';
import { textProblem } from '../../lib/moderation';
import { bump, retryAfter } from '../../lib/throttle';

const MAX_PER_WINDOW = 60;     // new comments
const WINDOW_SECONDS = 600;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const postId = url.searchParams.get('postId') ?? '';
  if (!UUID_RE.test(postId)) return fail(400, 'postId is required.');
  const limitRaw = Number(url.searchParams.get('limit'));
  const opts = { limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined, before: url.searchParams.get('before') };

  const auth = await requireUser(request, env);
  const viewer = auth.ok ? auth.userId : null;
  const site = siteOrigin(request);
  try {
    const page = await listComments(env, postId, opts);
    return json({ ok: true, comments: page.comments.map((c) => toCommentDto(c, site, viewer)), next: page.next }, 200, { 'Cache-Control': 'no-store' });
  } catch (err) {
    if (featureMissing(err)) return json({ ok: true, comments: [], next: null }, 200, { 'Cache-Control': 'no-store' });
    throw err;
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.postId !== 'string' || !UUID_RE.test(b.postId) || typeof b.body !== 'string') return fail(400, 'Send { postId, body }.');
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
    const r = await addComment(env, auth.userId, b.postId, body);
    if (!r.ok) return fail(r.status, r.error);
    const site = siteOrigin(request);
    return json({ ok: true, comment: toCommentDto(r.comment, site, auth.userId), count: r.count });
  } catch (err) {
    if (featureMissing(err)) return failCode(503, 'migration_needed', 'Comments are not switched on yet: run `npm run db:migrate:profile-post-comments` once.');
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
