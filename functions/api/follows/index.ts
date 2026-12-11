/**
 * GET /api/follows?handle=anna — for the Follow button on a public page: do you follow her, how many follow her, is this your own page, do you have
 *                      a profile yourself and which handle (the cached page hides what is about you: you among the Similar authors, the invitation
 *                      to create a profile).
 * GET /api/follows?type=following|followers&page=1 — your own lists (the "⋯" menu on /profile). 30 per page, newest first.
 *                      `following` has no total on purpose: how many people you follow is never shown.
 * PUT /api/follows { handle: "anna", removeFollower: true } — take that person off YOUR followers; a chat with them is closed at once.
 * PUT /api/follows { handle: "anna", follow: true|false } — follow or unfollow. Both are safe to repeat.
 *                      Following needs a profile of your own and a live profile to follow; unfollowing works whatever state it is in.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { removeFollower } from '../lib/chat';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { follow, followerCount, isFollowing, listFollowers, listFollowing, MAX_FOLLOWING, unfollow } from '../lib/follows';
import { getOwnProfile, getProfileByHandle, HANDLE_RE, isPublishable, normalizeHandle } from '../lib/profiles';
import { isMissingTable } from '../lib/socials';
import { bump, retryAfter } from '../lib/throttle';

const MAX_PER_HOUR = 120;
const NEEDS_MIGRATION = 'Follows are not set up yet. Run: npm run db:migrate:follows';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  try {
    const type = q.get('type');
    if (type === 'following' || type === 'followers') {
      const page = Math.max(1, Math.min(1000, Math.floor(Number(q.get('page'))) || 1));
      const list = type === 'following' ? await listFollowing(env, auth.userId, page) : await listFollowers(env, auth.userId, page);
      return json({ ok: true, ...list, ...(type === 'followers' ? { followers: await followerCount(env, auth.userId) } : {}) });
    }
    const handle = normalizeHandle(q.get('handle') ?? '');
    const target = HANDLE_RE.test(handle) ? await getProfileByHandle(env, handle) : null;
    if (!target || !(await isPublishable(env, target))) return fail(404, 'No such profile.');
    const own = await getOwnProfile(env, auth.userId);
    return json({
      ok: true,
      self: target.user_id === auth.userId,
      hasProfile: !!own,
      me: own ? own.handle : null,
      following: await isFollowing(env, auth.userId, target.user_id),
      followers: await followerCount(env, target.user_id),
    });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  const removing = b.removeFollower === true;
  if (!removing && typeof b.follow !== 'boolean') return fail(400, 'Send follow: true or false.');

  const handle = normalizeHandle(typeof b.handle === 'string' ? b.handle : '');
  const target = HANDLE_RE.test(handle) ? await getProfileByHandle(env, handle) : null;
  if (!target) return fail(404, 'No such profile.');
  if (target.user_id === auth.userId) return failCode(400, 'self', 'You cannot follow yourself.');

  const key = `follow:${auth.userId}`;
  const wait = await retryAfter(env, key, MAX_PER_HOUR);
  if (wait) return failCode(429, 'rate_limited', 'Too many follows in a short time. Please try again later.', {}, { 'Retry-After': String(wait) });

  try {
    if (removing) {
      await removeFollower(env, auth.userId, target.user_id);
      await bump(env, key, 3600);
      return json({ ok: true, followers: await followerCount(env, auth.userId) });
    }
    if (b.follow) {
      if (!(await isPublishable(env, target))) return fail(404, 'No such profile.');
      if (!(await getOwnProfile(env, auth.userId))) return failCode(403, 'profile_required', 'Create your public profile first, then you can follow authors.');
      if (!(await follow(env, auth.userId, target.user_id))) return failCode(409, 'follow_limit', `You can follow up to ${MAX_FOLLOWING} authors.`);
    } else {
      await unfollow(env, auth.userId, target.user_id);
    }
    await bump(env, key, 3600);
    return json({ ok: true, following: b.follow, followers: await followerCount(env, target.user_id) });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
