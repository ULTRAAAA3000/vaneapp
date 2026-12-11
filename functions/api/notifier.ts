/**
 * Your own Telegram bot for messages from your assistant (lib/notifier.ts).
 *   GET     /api/notifier   → { ok, notifier: { botName, sentToday, cap } | null }
 *   PUT     /api/notifier   { token }  → connects (the token is checked, never stored in clear and never returned)
 *   PATCH   /api/notifier   { hours }  → the hours the assistant runs by itself
 *   POST    /api/notifier   → sends a test message
 *   DELETE  /api/notifier   → disconnects
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from './lib/http';
import { requireUser } from './lib/auth';
import { cleanHours, connectNotifier, DAILY_CAP, getNotifier, notify, removeNotifier, setHours } from './lib/notifier';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const n = await getNotifier(env, a.userId);
  return json({ ok: true, notifier: n ? { ...n, cap: DAILY_CAP } : null }, 200, NO_STORE);
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const body = await readJson(request, 2048);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Invalid request.');
  const r = await connectNotifier(env, a.userId, body.data.token, new URL(request.url).origin);
  if (!r.ok) return failCode(r.status, 'notifier_failed', r.error);
  return json({ ok: true, notifier: { botName: r.botName, sentToday: 0, cap: DAILY_CAP } }, 200, NO_STORE);
};

/** PATCH { hours: [9, 14, 20] } → the hours (in the account's run time zone) when the assistant runs by itself */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const body = await readJson(request, 1024);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Invalid request.');
  const c = cleanHours(body.data.hours);
  if (!c.ok) return fail(400, c.error);
  if (!(await setHours(env, a.userId, c.hours))) return failCode(409, 'notifier_missing', 'Connect a bot first (and apply migration 0048).');
  return json({ ok: true, hours: c.hours }, 200, NO_STORE);
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const s = await notify(env, a.userId, 'Test from Vane: your assistant can reach you here.');
  if (s === 'not_set') return failCode(404, 'notifier_missing', 'Connect a bot first.');
  if (s === 'limit') return failCode(429, 'notifier_limit', 'The daily limit of messages is used up.');
  if (s === 'fail') return failCode(502, 'notifier_failed', 'Telegram did not take the message. Press Start in the bot and try again.');
  return json({ ok: true });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  await removeNotifier(env, a.userId);
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT, PATCH, POST, DELETE');
