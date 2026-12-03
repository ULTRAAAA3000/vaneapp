/**
 * GET /api/messages/unread — for the badge on the chat button: { ok, requests, messages, total }
 * (requests waiting for your answer, unread messages, and both together). Cheap on purpose: the button asks every minute.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { NEEDS_MIGRATION, unreadTotals } from '../lib/chat';
import { fail, json, methodNotAllowed } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  try {
    return json({ ok: true, ...(await unreadTotals(env, auth.userId)) });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
