/**
 * Chat between public profiles (the /messages page). The rules are in lib/chat.ts.
 *
 * GET  /api/messages                     your chats, newest first: { ok, chats: ChatView[], unread: { requests, messages, total }, activity }
 *                                        (`activity` is the pinned Activity row: { enabled, unread, latest }; `total` counts it too)
 * GET  /api/messages?with=anna           the chat with that person: { ok, chat: ChatView | null, following, peer: { handle, name, avatarKey } }
 *                                        (how the page opens /messages?to=anna: it needs to know if a request has to be sent first)
 * POST /api/messages { handle, text? }   ask to chat with someone you follow. `text` is an optional intro (up to 300 characters); until the
 *                                        request is accepted it is the only message you can send. → 201 { ok, chat, existing }
 *                                        An existing chat with that person is returned as it is, nothing is sent twice.
 *
 * Signed-in users with a public profile of their own. 10 new requests a day.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { overview } from '../lib/chatactivity';
import { checkText, findChat, listChats, MAX_INTRO, NEEDS_MIGRATION, REQUESTS_PER_DAY, requestChat, unreadTotals } from '../lib/chat';
import { isFollowing } from '../lib/follows';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { getOwnProfile, getProfileByHandle, HANDLE_RE, isPublishable, normalizeHandle } from '../lib/profiles';
import { isMissingTable } from '../lib/socials';
import { giveBack, take } from '../lib/throttle';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  try {
    const withHandle = q.get('with');
    if (withHandle !== null) {
      const handle = normalizeHandle(withHandle);
      const target = HANDLE_RE.test(handle) ? await getProfileByHandle(env, handle) : null;
      if (!target || target.user_id === auth.userId || !(await isPublishable(env, target))) return fail(404, 'No such profile.');
      const row = await findChat(env, auth.userId, target.user_id);   // by the pair, not by the first 100 chats of the list
      const chat = row ? (await listChats(env, auth.userId, row.id))[0] ?? null : null;
      return json({
        ok: true,
        chat,
        following: await isFollowing(env, auth.userId, target.user_id),
        peer: { handle: target.handle, name: target.name, avatarKey: target.avatar_key },
      });
    }
    const unread = await unreadTotals(env, auth.userId);
    const activity = await overview(env, auth.userId, true);
    return json({ ok: true, chats: await listChats(env, auth.userId), unread: { ...unread, total: unread.total + activity.unread }, activity });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  const handle = normalizeHandle(typeof b.handle === 'string' ? b.handle : '');
  const target = HANDLE_RE.test(handle) ? await getProfileByHandle(env, handle) : null;
  if (!target || !(await isPublishable(env, target))) return fail(404, 'No such profile.');
  const intro = checkText(env, b.text, MAX_INTRO, false);
  if (!intro.ok) return failCode(intro.status, intro.code, intro.error);

  const key = `chat-req:${auth.userId}`;
  try {
    if (!(await getOwnProfile(env, auth.userId))) return failCode(403, 'profile_required', 'Create your public profile first, then you can chat with authors.');
    const wait = await take(env, key, REQUESTS_PER_DAY, 86400);   // counted before the work, in one statement: parallel requests cannot all pass
    if (wait) return failCode(429, 'rate_limited', 'You have sent many requests today. Please try again tomorrow.', {}, { 'Retry-After': String(wait) });
    const res = await requestChat(env, auth.userId, target, intro.text);
    if (!res.ok || res.existing) await giveBack(env, key);
    if (!res.ok) return failCode(res.status, res.code, res.error);
    const chat = (await listChats(env, auth.userId, res.chatId))[0] ?? null;
    return json({ ok: true, chat, existing: res.existing }, res.existing ? 200 : 201);
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
