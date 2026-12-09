/**
 * GET /api/feed/counts — how many public profile posts went out in the last 24 hours and the last 30 days, across every live profile.
 * No sign-in needed; the same answer for everybody, so it is cached briefly. Used by the dashboard's "Feed" card.
 *
 * Answer: { ok, today, month }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed } from '../lib/http';
import { featureMissing, feedCounts } from '../lib/profileposts';

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  try {
    const { today, month } = await feedCounts(env);
    return json({ ok: true, today, month }, 200, { 'Cache-Control': 'public, max-age=60' });
  } catch (err) {
    if (featureMissing(err)) return json({ ok: true, today: 0, month: 0 }, 200, { 'Cache-Control': 'no-store' });
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
