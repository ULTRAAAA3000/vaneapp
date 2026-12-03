/**
 * GET /api/messages/unread — for the badge on the chat button: { ok, requests, messages, activity, total }
 * (requests waiting for your answer, unread messages, new Activity entries, and all three together). Cheap on purpose: the button asks every minute.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { overview } from '../lib/chatactivity';
import { NEEDS_MIGRATION, unreadTotals } from '../lib/chat';
import { fail, json, methodNotAllowed } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  try {
    const chat = await unreadTotals(env, auth.userId);
    const activity = (await overview(env, auth.userId, false)).unread;   // 0 until the activity migration has run
    return json({ ok: true, requests: chat.requests, messages: chat.messages, activity, total: chat.total + activity });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
