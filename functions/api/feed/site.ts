/**
 * GET /api/feed/site?h=example.com,vaneapp.dev — which of these names are real sites (lib/sitecheck.ts). The feed asks it for an address
 * written without https:// in a post and makes it a link only when the answer is true.
 *   → { ok, sites: { "example.com": true, … } }   (a name that could not be checked is missing; at most 10 names)
 * No sign-in needed; the answer does not depend on who asks. 60 calls a minute per address.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, json, methodNotAllowed } from '../lib/http';
import { checkSites } from '../lib/sitecheck';
import { bump, clientIp, retryAfter } from '../lib/throttle';

const PER_IP_PER_MINUTE = 60;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const key = `feedsite:ip:${clientIp(request)}`;
  const wait = await retryAfter(env, key, PER_IP_PER_MINUTE);
  if (wait) return fail(429, 'Too many checks. Please slow down.', { 'Retry-After': String(wait) });
  await bump(env, key, 60);
  const list = new URL(request.url).searchParams.get('h') ?? '';
  if (!list || list.length > 1000) return fail(400, 'h is a list of names, like h=example.com,vaneapp.dev');
  return json({ ok: true, sites: await checkSites(env, list) }, 200, { 'Cache-Control': 'public, max-age=300' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
