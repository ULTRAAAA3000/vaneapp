/**
 * One chat. `id` is the chat's id (from GET /api/messages). You get a 404 for a chat you are not in.
 *
 * GET  /api/messages/:id?after=N|before=N   the messages, oldest first (50 per page; `after` = only newer ones, for polling; `before` =
 *                                           older ones, for scrolling up): { ok, chat, messages: [{ id, mine, body, at }], more }
 *                                           Opening the newest page marks the chat as read. `chat` is always fresh, so a poll also shows
 *                                           that the request was accepted or that somebody blocked you.
 * POST /api/messages/:id { text }           send a message (plain text, up to 1000 characters, no emoji): 201 { ok, message, chat }
 * PUT  /api/messages/:id { action }         accept | decline (the person who was asked), close (either: ends the chat or withdraws the request), block | unblock,
 *                                           report { reason: spam|abuse|sexual|other, note? } (goes to /admin → Chats): { ok, chat }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import {
  answerRequest, checkText, closeChat, getChat, isMember, isReason, listChats, listMessages, markRead, MAX_NOTE, MAX_TEXT, MESSAGES_PER_MINUTE,
  NEEDS_MIGRATION, peerOf, REPORTS_PER_DAY, reportChat, sendMessage, setBlocked, type ChatRow, type MessageRow,
} from '../lib/chat';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { isMissingTable } from '../lib/socials';
import { giveBack, take } from '../lib/throttle';

const toMessage = (m: MessageRow, me: string) => ({ id: m.id, mine: m.sender_id === me, body: m.body, at: m.created_at });
const posInt = (v: string | null): number => Math.max(0, Math.floor(Number(v)) || 0);

/** The chat, only if you are in it. */
async function mine(env: Env, id: unknown, me: string): Promise<ChatRow | Response> {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return fail(404, 'No such chat.');
  const chat = await getChat(env, id);
  return chat && isMember(chat, me) ? chat : fail(404, 'No such chat.');
}

const fresh = async (env: Env, me: string, id: string) => (await listChats(env, me, id))[0] ?? null;

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  try {
    const chat = await mine(env, params.id, auth.userId);
    if (chat instanceof Response) return chat;
    const q = new URL(request.url).searchParams;
    const before = posInt(q.get('before'));
    const { messages, more } = await listMessages(env, chat.id, { after: posInt(q.get('after')), before });
    if (!before && messages.length) await markRead(env, chat.id, auth.userId, messages[messages.length - 1].rid);
    return json({ ok: true, chat: await fresh(env, auth.userId, chat.id), messages: messages.map((m) => toMessage(m, auth.userId)), more });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  try {
    const chat = await mine(env, params.id, auth.userId);
    if (chat instanceof Response) return chat;
    const text = checkText(env, b.text, MAX_TEXT, true);
    if (!text.ok) return failCode(text.status, text.code, text.error);
    const key = `chat-msg:${auth.userId}`;
    const wait = await take(env, key, MESSAGES_PER_MINUTE, 60);
    if (wait) return failCode(429, 'rate_limited', 'You are sending messages too fast. Wait a moment.', {}, { 'Retry-After': String(wait) });
    const sent = await sendMessage(env, chat, auth.userId, text.text);
    if (!sent.ok) { await giveBack(env, key); return failCode(sent.status, sent.code, sent.error); }
    return json({ ok: true, message: { id: sent.id, mine: true, body: text.text, at: Math.floor(Date.now() / 1000) }, chat: await fresh(env, auth.userId, chat.id) }, 201);
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  try {
    const chat = await mine(env, params.id, auth.userId);
    if (chat instanceof Response) return chat;
    const me = auth.userId;
    switch (b.action) {
      case 'accept':
      case 'decline': {
        const why = await answerRequest(env, chat, me, b.action === 'accept');
        if (why) return failCode(why.status, why.code, why.error);
        break;
      }
      case 'close':
        await closeChat(env, chat, me);
        break;
      case 'block':
      case 'unblock':
        await setBlocked(env, me, peerOf(chat, me), b.action === 'block');
        break;
      case 'report': {
        if (!isReason(b.reason)) return failCode(400, 'reason', 'Choose what is wrong: spam, abuse, sexual content or something else.');
        const noteText = typeof b.note === 'string' ? b.note.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE) : '';   // a report may quote what was said, so it skips the obscene-language filter
        const key = `chat-report:${me}`;
        const wait = await take(env, key, REPORTS_PER_DAY, 86400);
        if (wait) return failCode(429, 'rate_limited', 'You have sent many reports today. Please try again tomorrow.', {}, { 'Retry-After': String(wait) });
        await reportChat(env, chat, me, b.reason, noteText);
        break;
      }
      default:
        return failCode(400, 'action', 'Send action: accept, decline, close, block, unblock or report.');
    }
    return json({ ok: true, chat: await fresh(env, me, chat.id) });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PUT');
