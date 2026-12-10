/**
 * GET /api/feed — public posts of Vane profiles. No sign-in needed; if a session is present each post also says whether you liked it.
 *
 *   /api/feed                                 the newest posts of every live profile (what a mini-feed on the landing page shows)
 *   /api/feed?handle=anna                     one profile's posts; the answer also has `author: { handle, name, bio, avatarUrl, verified }` (the header of an
 *                                             author's page in the feed, /author/<handle>)
 *   /api/feed?handle=anna&tab=liked           what that person liked (only if they keep the Liked tab public; the owner always sees it)
 *   /api/feed?handle=anna&tab=reposted        what that person reposted (only if they keep the Reposted tab public; the owner always sees it)
 *   /api/feed?tag=vane                        every public post with the hashtag #vane, newest first (documentation/HASHTAGS.md); the answer also
 *                                             has `tag: { name, posts, authors }`. 404 for something that is not a tag or a tag the admin blocked.
 *   /api/feed?tab=following                   the newest posts of the authors you follow (sign-in needed: 401 for a guest)
 *   &limit=20 (1..30)   &before=<next from the previous answer>
 *
 * Answer: { ok, posts: [...], next } — `next` is null on the last page. Each post says `verified` (the author has the check mark), so the feed shows it
 * next to the name.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, json, methodNotAllowed } from '../lib/http';
import { hiddenAuthors } from '../lib/feedaccess';
import { mediaSizes, siteOrigin, toDto, viewerId } from '../lib/feedapi';
import { ownedByViewer } from '../lib/postmoderation';
import {
  commentCounts, featureMissing, followingPosts, latestPosts, likedByViewer, likedPosts, profilePosts, repostCounts, repostedByViewer, repostedPosts,
  showLiked, showReposted, type Page,
} from '../lib/profileposts';
import { getProfileByHandle, HANDLE_RE, isPublishable } from '../lib/profiles';
import { cardOf } from '../lib/authors';
import { verifiedHandles } from '../lib/profilepromo';
import { getInterests } from '../lib/interests';
import { normalizeTag, tagStats, taggedPosts } from '../lib/hashtags';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const handle = (url.searchParams.get('handle') ?? '').trim().toLowerCase();
  const tabParam = url.searchParams.get('tab');
  const tab = tabParam === 'liked' ? 'liked' : tabParam === 'reposted' ? 'reposted' : tabParam === 'following' ? 'following' : 'posts';
  const limitRaw = Number(url.searchParams.get('limit'));
  const opts = { limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined, before: url.searchParams.get('before') };
  const viewer = await viewerId(request, env);

  try {
    let page: Page;
    let tagInfo: { name: string; posts: number; authors: number } | null = null;
    let authorInfo: { handle: string; name: string; bio: string; avatarUrl: string | null; verified: boolean } | null = null;
    const tagParam = url.searchParams.get('tag');
    if (tagParam !== null && !handle) {
      const tag = normalizeTag(tagParam);
      if (!tag) return fail(404, 'No such hashtag.');
      let stats;
      try { stats = await tagStats(env, tag); } catch (err) {
        if (isMissingTable(err)) return json({ ok: true, posts: [], next: null, tag: { name: tag, posts: 0, authors: 0 } }, 200, { 'Cache-Control': 'no-store' });
        throw err;
      }
      if (stats.blocked) return fail(404, 'This hashtag is not available.');
      tagInfo = { name: tag, posts: stats.posts, authors: stats.authors };
      page = await taggedPosts(env, tag, opts);
    } else if (!handle && tab === 'following') {
      if (!viewer) return fail(401, 'Log in to see the authors you follow.');
      page = await followingPosts(env, viewer, opts);
    } else if (!handle) {
      const viewerTopics = viewer ? (await getInterests(env, viewer)).topics : [];
      page = await latestPosts(env, { ...opts, viewerTopics });
    }
    else {
      if (!HANDLE_RE.test(handle)) return fail(404, 'No such profile.');
      const row = await getProfileByHandle(env, handle);
      // the owner always sees their own posts (the profile page shows them before the profile goes live)
      if (!row || (viewer !== row.user_id && !(await isPublishable(env, row)))) return fail(404, 'No such profile.');
      const card = await cardOf(env, row.user_id);   // null while the profile is not live yet (the owner looking at their own page)
      authorInfo = {
        handle: row.handle, name: row.name || row.handle, bio: (row.bio ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
        avatarUrl: row.avatar_key ? `${siteOrigin(request)}/api/media/${row.avatar_key}` : null, verified: card?.verified ?? false,
      };
      if (tab === 'liked') {
        if (viewer !== row.user_id && !(await showLiked(env, row.user_id))) return fail(403, 'This person keeps their likes private.');
        page = await likedPosts(env, row.user_id, opts);
      } else if (tab === 'reposted') {
        if (viewer !== row.user_id && !(await showReposted(env, row.user_id))) return fail(403, 'This person keeps their reposts private.');
        page = await repostedPosts(env, row.user_id, opts);
      } else page = await profilePosts(env, row.user_id, opts);
    }
    if (viewer) {   // the posts of an author who blocked this person, or whom this person blocked, are not in their lists (the page may come out a little short; `next` still works)
      const hidden = await hiddenAuthors(env, viewer);
      if (hidden.size) page = { ...page, posts: page.posts.filter((p) => !hidden.has(p.handle)) };
    }
    const ids = page.posts.map((p) => p.id);
    const [liked, comments, reposts, reposted, verified, sizes, own] = await Promise.all([
      viewer ? likedByViewer(env, viewer, ids) : Promise.resolve(null),
      commentCounts(env, ids),
      repostCounts(env, ids),
      viewer ? repostedByViewer(env, viewer, ids) : Promise.resolve(null),
      verifiedHandles(env, page.posts.map((p) => p.handle)),
      mediaSizes(env, page.posts),
      viewer ? ownedByViewer(env, viewer, ids) : Promise.resolve(null),
    ]);
    const site = siteOrigin(request);
    // A visitor's answer is the same for everybody, so it may be cached briefly; a signed-in answer carries "liked"/"reposted" and must not be.
    const cache = viewer || request.headers.get('cookie') ? 'private, no-store' : 'public, max-age=60';
    return json({ ok: true, posts: page.posts.map((p) => toDto(p, site, liked, comments, reposts, reposted, verified, sizes, own)), next: page.next, ...(tagInfo ? { tag: tagInfo } : {}), ...(authorInfo ? { author: authorInfo } : {}) }, 200, { 'Cache-Control': cache });
  } catch (err) {
    if (featureMissing(err)) return json({ ok: true, posts: [], next: null }, 200, { 'Cache-Control': 'no-store' });
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
