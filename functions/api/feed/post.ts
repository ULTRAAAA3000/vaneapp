/**
 * GET /api/feed/post?id=<post id> — one public post, in the same shape as an item of /api/feed (with the viewer's like and repost when
 * somebody is signed in). The feed opens a post from a link with this. 404 when the post is not public right now.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, json, methodNotAllowed, UUID_RE } from '../lib/http';
import { requireUser } from '../lib/auth';
import { blockedFromPost, viewerBlockedAuthor } from '../lib/feedaccess';
import { mediaSizes, siteOrigin, toDto, viewerId } from '../lib/feedapi';
import { deleteOwnPost, ownedByViewer } from '../lib/postmoderation';
import { commentCounts, featureMissing, likedByViewer, publicPostById, repostCounts, repostedByViewer } from '../lib/profileposts';
import { verifiedHandles } from '../lib/profilepromo';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'id is required.');
  const viewer = await viewerId(request, env);
  try {
    const post = await publicPostById(env, id);
    if (!post || (await blockedFromPost(env, viewer, id)) || (await viewerBlockedAuthor(env, viewer, id))) return fail(404, 'This post is not available.');
    const [liked, comments, reposts, reposted, verified, sizes, own] = await Promise.all([
      viewer ? likedByViewer(env, viewer, [id]) : Promise.resolve(null),
      commentCounts(env, [id]),
      repostCounts(env, [id]),
      viewer ? repostedByViewer(env, viewer, [id]) : Promise.resolve(null),
      verifiedHandles(env, [post.handle]),
      mediaSizes(env, [post]),
      viewer ? ownedByViewer(env, viewer, [id]) : Promise.resolve(null),
    ]);
    return json({ ok: true, post: toDto(post, siteOrigin(request), liked, comments, reposts, reposted, verified, sizes, own) }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    if (featureMissing(err)) return fail(404, 'This post is not available.');
    throw err;
  }
};

/** The author deletes their own post: DELETE /api/feed/post?id=<post id> → { ok }. Somebody else's post answers 404, like a missing one. */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'id is required.');
  return (await deleteOwnPost(env, auth.userId, id)) ? json({ ok: true }) : fail(404, 'This post is not available.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, DELETE');
