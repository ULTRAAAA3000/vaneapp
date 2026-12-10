/**
 * Joining the feed (lib/feedjoin.ts). Sign-in needed.
 *   GET  /api/feed/join                       { needed, handle }  the feed asks this after sign-in: needed = the person has no live feed profile yet
 *   POST /api/feed/join { handle, name, terms: true }   creates the profile and makes it live without any connected network → { handle }
 * 400 bad_handle / terms, 409 handle_taken, 422 profanity, 429 after 10 tries an hour (an address: 30), 503 while the database update is missing.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { joinFeed, joinState } from '../lib/feedjoin';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { isMissingTable } from '../lib/socials';
import { bump, clientIp, retryAfter } from '../lib/throttle';

const NEEDS_MIGRATION = 'Joining the feed is not set up yet. Run: npm run db:migrate:feed-accounts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  return json({ ok: true, ...(await joinState(env, auth.userId)) }, 200, { 'Cache-Control': 'no-store' });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  // a person and an address both get a few tries, so a script cannot sweep handles or open accounts in a row
  const keys = [`feed-join:${auth.userId}`, `feed-join-ip:${clientIp(request)}`];
  for (const key of keys) {
    const wait = await retryAfter(env, key, key.startsWith('feed-join-ip') ? 30 : 10);
    if (wait) return failCode(429, 'rate_limited', 'Too many tries. Please wait a little.', {}, { 'Retry-After': String(wait) });
  }
  for (const key of keys) await bump(env, key, 3600);

  try {
    const r = await joinFeed(env, auth.userId, { handle: b.handle, name: b.name, terms: b.terms });
    if (!r.ok) return failCode(r.status, r.code, r.error);
    return json({ ok: true, handle: r.handle });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
