/**
 * GET /api/feed/live?ids=<id,id,…>[&tag=vane | &handle=anna[&tab=posts|liked|reposted]]
 *
 * What changed on the screen since the last look. The feed page asks this every few seconds while it is open and in front, so a post, a like,
 * a repost, a reply or a deletion shows up by itself. It is a small question: the numbers of the posts the page shows, plus the top of the feed.
 * The page says which posts it already has in `ids` (at most 60, those on screen and the first few of the feed); the scope (tag / profile) is the same as for /api/feed.
 *
 *   fresh   posts at the top of this feed that are not in `ids`, newest first, at most 10, in the shape of an item of /api/feed
 *   stats   { <id>: { likes, comments, reposts, liked?, reposted? } } for every id that is still public (`liked` / `reposted`: only when signed in)
 *   gone    ids that are no longer public: deleted, hidden by the admin, or their author went off the air
 *
 * No sign-in needed. A visitor's answer is the same for everybody who asks about the same ids, so it may be cached for a moment.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed, UUID_RE } from '../lib/http';
import { siteOrigin, toDto, viewerId } from '../lib/feedapi';
import {
  commentCounts, featureMissing, latestPosts, likeCounts, likedByViewer, profilePosts, publicPostIds, repostCounts, repostedByViewer,
  type FeedPost,
} from '../lib/profileposts';
import { getProfileByHandle, HANDLE_RE, isPublishable } from '../lib/profiles';
import { getInterests } from '../lib/interests';
import { normalizeTag, taggedPosts } from '../lib/hashtags';

const FRESH_LIMIT = 10;
const MAX_IDS = 60;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const handle = (url.searchParams.get('handle') ?? '').trim().toLowerCase();
  const tab = url.searchParams.get('tab');
  const tagParam = url.searchParams.get('tag');
  const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => UUID_RE.test(s)))].slice(0, MAX_IDS);
  const known = new Set(ids);
  const viewer = await viewerId(request, env);
  const cache = viewer || request.headers.get('cookie') ? 'private, no-store' : 'public, max-age=3';

  try {
    // 1. the top of this feed: what the page does not have yet
    let top: FeedPost[] = [];
    let checkGone = true;                                   // the owner looking at their own page may see posts that are not public yet
    if (tagParam !== null && !handle) {
      const tag = normalizeTag(tagParam);
      if (tag) top = (await taggedPosts(env, tag, { limit: FRESH_LIMIT })).posts;
    } else if (!handle) {
      const viewerTopics = viewer ? (await getInterests(env, viewer)).topics : [];
      top = (await latestPosts(env, { limit: FRESH_LIMIT, viewerTopics })).posts;
    } else if (HANDLE_RE.test(handle)) {
      const row = await getProfileByHandle(env, handle);
      const owner = !!row && viewer === row.user_id;
      if (owner) checkGone = false;
      if (row && (owner || (await isPublishable(env, row)))) {
        if (tab === 'liked' || tab === 'reposted') checkGone = false;          // what somebody liked or reposted changes with their own taps: only the numbers follow
        else top = (await profilePosts(env, row.user_id, { limit: FRESH_LIMIT })).posts;
      }
    }
    const fresh = top.filter((p) => !known.has(p.id));

    // 2. the numbers of everything on screen (and of the fresh posts, so that they arrive complete)
    const all = [...ids, ...fresh.map((p) => p.id)];
    const [likes, comments, reposts, liked, reposted, publicIds] = await Promise.all([
      likeCounts(env, all),
      commentCounts(env, all),
      repostCounts(env, all),
      viewer ? likedByViewer(env, viewer, all) : Promise.resolve(null),
      viewer ? repostedByViewer(env, viewer, all) : Promise.resolve(null),
      checkGone ? publicPostIds(env, ids) : Promise.resolve(null),
    ]);
    const gone = publicIds ? ids.filter((id) => !publicIds.has(id)) : [];
    const stats: Record<string, { likes: number; comments: number; reposts: number; liked?: boolean; reposted?: boolean }> = {};
    for (const id of ids) {
      if (gone.includes(id)) continue;
      stats[id] = { likes: likes[id] ?? 0, comments: comments[id] ?? 0, reposts: reposts[id] ?? 0 };
      if (liked) stats[id].liked = liked.has(id);
      if (reposted) stats[id].reposted = reposted.has(id);
    }
    const site = siteOrigin(request);
    return json({ ok: true, fresh: fresh.map((p) => toDto({ ...p, likes: likes[p.id] ?? p.likes }, site, liked, comments, reposts, reposted)), stats, gone }, 200, { 'Cache-Control': cache });
  } catch (err) {
    if (featureMissing(err)) return json({ ok: true, fresh: [], stats: {}, gone: [] }, 200, { 'Cache-Control': 'no-store' });
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
