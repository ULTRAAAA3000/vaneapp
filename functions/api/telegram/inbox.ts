/**
 * POST /api/telegram/inbox: updates for the Vane Inbox bot (its own bot and token, not the Analytics one).
 * Telegram sends INBOX_BOT_SECRET in X-Telegram-Bot-Api-Secret-Token; anything without it is refused. Genuine updates always get 200.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { handleUpdate, type Update } from '../lib/inboxbot';
import { fail, isRecord, json, methodNotAllowed, readJson, safeEqualStrings } from '../lib/http';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.INBOX_BOT_TOKEN || !env.INBOX_BOT_SECRET) return fail(503, 'Not configured');
  if (!safeEqualStrings(request.headers.get('x-telegram-bot-api-secret-token') ?? '', env.INBOX_BOT_SECRET)) return fail(401, 'Unauthorized');
  const parsed = await readJson(request, 64 * 1024);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.data)) return json({ ok: true });
  try { await handleUpdate(env, parsed.data as Update); } catch (err) { console.error('inbox bot update failed:', err instanceof Error ? err.message : 'unknown'); }
  return json({ ok: true });
};
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
