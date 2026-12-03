/**
 * POST /api/activity/seen — Activity was opened: everything up to now is no longer new (the number on the pinned row and on the chat
 * button goes away). → { ok }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { markSeen, NEEDS_MIGRATION } from '../lib/chatactivity';
import { fail, json, methodNotAllowed } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  try {
    await markSeen(env, auth.userId);
    return json({ ok: true });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
