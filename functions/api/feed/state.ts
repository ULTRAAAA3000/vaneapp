/**
 * GET /api/feed/state?ids=<post id>,<post id>…   (up to 30) — the live numbers for posts already drawn on a cached page:
 * { ok, signedIn, counts: { id: likes }, liked: [ids you liked], repostCounts: { id: reposts }, reposted: [ids you reposted] }.
 * The profile page is cached for everybody, so the browser asks this afterwards. Only posts that are public right now have numbers here.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed, UUID_RE } from '../lib/http';
import { viewerId } from '../lib/feedapi';
import { featureMissing, likeCounts, likedByViewer, publicPostIds, repostCounts, repostedByViewer } from '../lib/profileposts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const asked = (new URL(request.url).searchParams.get('ids') ?? '').split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)).slice(0, 30);
  const viewer = await viewerId(request, env);
  try {
    const ids = await publicPostIds(env, asked);   // the numbers of a post that is not public are not given out
    const [counts, liked, repostCount, reposted] = await Promise.all([
      likeCounts(env, ids),
      viewer ? likedByViewer(env, viewer, ids) : Promise.resolve(new Set<string>()),
      repostCounts(env, ids),
      viewer ? repostedByViewer(env, viewer, ids) : Promise.resolve(new Set<string>()),
    ]);
    return json({ ok: true, signedIn: viewer !== null, counts, liked: [...liked], repostCounts: repostCount, reposted: [...reposted] }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    if (featureMissing(err)) return json({ ok: true, signedIn: viewer !== null, counts: {}, liked: [], repostCounts: {}, reposted: [] }, 200, { 'Cache-Control': 'no-store' });
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
