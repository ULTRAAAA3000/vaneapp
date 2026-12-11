/**
 * Writing a post from the feed (the feed app has no dashboard). Sign-in needed.
 *   POST /api/feed/compose { content, mediaUrl?, scheduledAt? }
 *     → 201 { ok, scheduledAt, now, id }   the post goes to the person's OWN feed page (their 'vane' channel), nowhere else
 * Without `scheduledAt` the post goes out in about a minute (the sender runs every minute); with it, at that time (ISO with a timezone, up to a year ahead).
 * It is the same check, the same plan quota and the same moderation as a post made in the dashboard (routes posts/create.ts: validateCreatePost,
 * takeUiQuota, insertPostGroup), so the feed can never publish what the dashboard would refuse.
 * 400 bad body / no_profile (join the feed first), 402 quota_exceeded, 403 feed_blocked, 422 profanity and picture rules, 429 after 30 posts an hour.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { postUnits } from '../lib/plans';
import { bump, retryAfter } from '../lib/throttle';
import { insertPostGroup, settleUiQuota, takeUiQuota, uiChargeLog, validateCreatePost } from '../posts/create';

const PER_HOUR = 30;
const SOON = 20;   // seconds from now for "post now": the time has to be in the future, the sender takes it within the minute

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  const key = `feed-compose:${auth.userId}`;
  const wait = await retryAfter(env, key, PER_HOUR);
  if (wait) return failCode(429, 'rate_limited', 'Too many posts. Please wait a little.', {}, { 'Retry-After': String(wait) });

  // the person's own page: their live 'vane' channel; without it they have not joined the feed (or the page is switched off)
  const ch = await env.DB.prepare(`SELECT c.id FROM channels c JOIN profiles p ON p.user_id = c.user_id AND p.enabled = 1 WHERE c.user_id = ?1 AND c.type = 'vane' AND c.is_active = 1 ORDER BY c.id LIMIT 1`)
    .bind(auth.userId).first<{ id: string }>();
  if (!ch) return failCode(400, 'no_profile', 'Join the feed first: choose your name for it.');

  const now = Math.floor(Date.now() / 1000);
  const at = b.scheduledAt === undefined || b.scheduledAt === null || b.scheduledAt === '' ? now + SOON : b.scheduledAt;
  const checked = await validateCreatePost(env, auth.userId, { content: b.content, mediaUrl: b.mediaUrl, channelIds: [ch.id], scheduledAt: at });
  if (!checked.ok) return checked.response;
  const v = checked.v;

  await bump(env, key, 3600);
  const units = postUnits(v.channels.length);
  const quota = await takeUiQuota(env, auth.userId, units);
  if (!quota.ok) return quota.response;
  const saved = await insertPostGroup(env, auth.userId, v, uiChargeLog(env, auth.userId, quota.reservation, units));
  await settleUiQuota(env, auth.userId, quota.reservation, units, saved.ok);
  if (!saved.ok) return fail(500, 'Could not save the post. Please try again.');
  return json({ ok: true, id: saved.posts[0]?.id ?? null, scheduledAt: v.scheduledAt, now: v.now }, 201);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
