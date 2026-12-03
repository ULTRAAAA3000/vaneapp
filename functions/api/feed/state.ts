/**
 * GET /api/feed/state?ids=<post id>,<post id>…   (up to 30) — the live numbers for posts already drawn on a cached page:
 * { ok, signedIn, counts: { id: likes }, liked: [ids you liked] }. The profile page is cached for everybody, so the browser asks this afterwards.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed, UUID_RE } from '../lib/http';
import { viewerId } from '../lib/feedapi';
import { featureMissing, likeCounts, likedByViewer } from '../lib/profileposts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)).slice(0, 30);
  const viewer = await viewerId(request, env);
  try {
    const [counts, liked] = await Promise.all([likeCounts(env, ids), viewer ? likedByViewer(env, viewer, ids) : Promise.resolve(new Set<string>())]);
    return json({ ok: true, signedIn: viewer !== null, counts, liked: [...liked] }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    if (featureMissing(err)) return json({ ok: true, signedIn: viewer !== null, counts: {}, liked: [] }, 200, { 'Cache-Control': 'no-store' });
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
