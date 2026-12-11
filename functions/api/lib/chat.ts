/**
 * Chat between public profiles (vaneapp.dev/messages). The rules, in one place:
 *
 *   - You can only ASK to chat with someone you follow (the Message button on vaneapp.dev/@handle shows once you follow them).
 *   - The request goes to the other person, who accepts or declines. Until they accept, the requester can send ONE intro message and
 *     nothing more, so a request cannot be used to spam. A declined request cannot be repeated for REASK_AFTER_DECLINE seconds.
 *   - Once accepted, both can write, even if one of them unfollows later (the chat was approved).
 *   - Nobody can rename anybody: a chat always shows the name and @handle of the profile.
 *   - Either person can block the other (nothing can be sent, in both directions, until unblocked) and report the chat to the admin.
 *   - Text only for now: no emoji, the same obscene-language filter as posts (lib/moderation.ts), up to MAX_TEXT characters.
 *
 * Tables: chats, chat_messages, chat_reads, chat_blocks, chat_reports (migrations/0012-messages.sql).
 */
import type { Env } from '../../../types';
import { isFollowing } from './follows';
import { textProblem } from './moderation';
import { bump } from './throttle';

export const MAX_TEXT = 1000;
export const MAX_INTRO = 300;
export const MAX_NOTE = 300;
export const REQUESTS_PER_DAY = 10;
export const MAX_OPEN_REQUESTS = 20;
export const MESSAGES_PER_MINUTE = 20;
export const REPORTS_PER_DAY = 10;
export const REASK_AFTER_DECLINE = 30 * 86400;
export const MAX_DECLINES = 3;            // after this many declines from the same person, no more requests to them
export const DECLINE_MEMORY = 365 * 86400;
export const PAGE_SIZE = 50;
export const NEEDS_MIGRATION = 'Chat is not set up yet. Run: npm run db:migrate:messages';
export const REPORT_REASONS = ['spam', 'abuse', 'sexual', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const isReason = (v: unknown): v is ReportReason => typeof v === 'string' && (REPORT_REASONS as readonly string[]).includes(v);

export type Fail = { ok: false; status: number; code: string; error: string };
const no = (status: number, code: string, error: string): Fail => ({ ok: false, status, code, error });

const nowSec = (): number => Math.floor(Date.now() / 1000);
export const pairOf = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);

// ───────────────────────── the text ─────────────────────────

// built from a string so the file stays valid for every tool that reads it; emoji, flags and keycaps (© ® ™ are plain text and stay allowed)
const EMOJI = new RegExp('\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\u20E3', 'u');
// control characters, text-direction overrides and isolates (U+202E is used to disguise links), invisible zero-width marks
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\uFFF9-\uFFFB]/;
const ZALGO = /\p{M}{4,}/u;   // a letter with a pile of combining marks, which breaks the layout around it
export const hasEmoji = (text: string): boolean => EMOJI.test(text.replace(/[\u00A9\u00AE\u2122]/g, ''));

export type TextCheck = { ok: true; text: string } | Fail;

/** One message (or the intro of a request): trimmed, plain text, no emoji, no obscene language. `required: false` lets it be empty. */
export function checkText(env: Env, raw: unknown, max: number, required: boolean): TextCheck {
  if (raw !== undefined && raw !== null && typeof raw !== 'string') return no(400, 'text', 'The message must be text.');
  const text = (raw ?? '').toString().replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return required ? no(400, 'empty', 'Write a message first.') : { ok: true, text: '' };
  if ([...text].length > max) return no(400, 'too_long', `A message can be up to ${max} characters.`);
  if (CONTROL.test(text) || ZALGO.test(text)) return no(400, 'text', 'The message has characters that cannot be sent.');
  if (hasEmoji(text)) return no(400, 'emoji', 'Emoji are not supported in chat yet. Please use plain text.');
  const problem = textProblem(env, text);
  if (problem) return no(422, 'obscene', problem);
  return { ok: true, text };
}

// ───────────────────────── chats ─────────────────────────

export interface ChatRow {
  id: string; user_a: string; user_b: string; requester_id: string;
  status: 'pending' | 'active' | 'declined'; created_at: number; updated_at: number; last_message_at: number;
}

const CHAT_COLS = 'id, user_a, user_b, requester_id, status, created_at, updated_at, last_message_at';
export const peerOf = (c: Pick<ChatRow, 'user_a' | 'user_b'>, me: string): string => (c.user_a === me ? c.user_b : c.user_a);
export const isMember = (c: Pick<ChatRow, 'user_a' | 'user_b'>, me: string): boolean => c.user_a === me || c.user_b === me;

export async function getChat(env: Env, id: string): Promise<ChatRow | null> {
  return env.DB.prepare(`SELECT ${CHAT_COLS} FROM chats WHERE id = ?1`).bind(id).first<ChatRow>();
}

export async function findChat(env: Env, x: string, y: string): Promise<ChatRow | null> {
  const [a, b] = pairOf(x, y);
  return env.DB.prepare(`SELECT ${CHAT_COLS} FROM chats WHERE user_a = ?1 AND user_b = ?2`).bind(a, b).first<ChatRow>();
}

/** 'you' = you blocked them, 'them' = they blocked you, null = nobody. */
export async function blockState(env: Env, me: string, other: string): Promise<'you' | 'them' | null> {
  const { results } = await env.DB
    .prepare('SELECT blocker_id FROM chat_blocks WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)')
    .bind(me, other)
    .all<{ blocker_id: string }>();
  if (results.some((r) => r.blocker_id === me)) return 'you';
  return results.length ? 'them' : null;
}

async function sentCount(env: Env, chatId: string, userId: string): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id = ?1 AND sender_id = ?2').bind(chatId, userId).first<{ n: number }>();
  return row?.n ?? 0;
}

export interface ChatView {
  id: string;
  status: ChatRow['status'];
  role: 'requester' | 'recipient';
  peer: { handle: string; name: string; avatarKey: string | null };
  blocked: 'you' | 'them' | null;
  unread: number;
  last: { body: string; at: number; mine: boolean } | null;
  canSend: boolean;
  updatedAt: number;
  lastMessageAt: number;
}

interface ListRow {
  id: string; requester_id: string; status: ChatRow['status']; updated_at: number; last_message_at: number;
  handle: string | null; name: string | null; avatar_key: string | null; unread: number;
  last_body: string | null; last_sender: string | null; last_at: number | null; i_blocked: number; they_blocked: number; my_sent: number;
}

/** Your chats (or just one of them, by id), newest first. Declined requests are only listed for the person who asked. */
export async function listChats(env: Env, me: string, onlyId: string | null = null): Promise<ChatView[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT t.id, t.requester_id, t.status, t.updated_at, t.last_message_at,
              p.handle, p.name, p.avatar_key,
              (SELECT COUNT(*) FROM chat_messages m WHERE m.chat_id = t.id AND m.sender_id != ?1
                 AND m.id > COALESCE((SELECT r.last_read_id FROM chat_reads r WHERE r.chat_id = t.id AND r.user_id = ?1), 0)) AS unread,
              (SELECT substr(m.body, 1, 140) FROM chat_messages m WHERE m.chat_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_body,
              (SELECT m.sender_id FROM chat_messages m WHERE m.chat_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
              (SELECT m.created_at FROM chat_messages m WHERE m.chat_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_at,
              (SELECT COUNT(*) FROM chat_blocks b WHERE b.blocker_id = ?1 AND b.blocked_id = t.peer_id) AS i_blocked,
              (SELECT COUNT(*) FROM chat_blocks b WHERE b.blocker_id = t.peer_id AND b.blocked_id = ?1) AS they_blocked,
              (SELECT COUNT(*) FROM chat_messages m WHERE m.chat_id = t.id AND m.sender_id = ?1) AS my_sent
         FROM (SELECT c.*, CASE WHEN c.user_a = ?1 THEN c.user_b ELSE c.user_a END AS peer_id FROM chats c
                WHERE (c.user_a = ?1 OR c.user_b = ?1) AND (c.status != 'declined' OR c.requester_id = ?1)
                  AND (c.status != 'pending' OR c.requester_id = ?1 OR EXISTS (SELECT 1 FROM profile_follows f WHERE f.follower_id = c.requester_id AND f.followee_id = ?1))
                  AND (?2 IS NULL OR c.id = ?2)) t
         LEFT JOIN profiles p ON p.user_id = t.peer_id
        ORDER BY t.last_message_at DESC, t.id
        LIMIT 100`,
    )
    .bind(me, onlyId)
    .all<ListRow>();
  return results.map((r): ChatView => {
    const role = r.requester_id === me ? 'requester' : 'recipient';
    const blocked = r.i_blocked ? 'you' : r.they_blocked ? 'them' : null;
    return {
      id: r.id,
      status: r.status,
      role,
      peer: { handle: r.handle ?? '', name: r.name ?? '', avatarKey: r.avatar_key },
      blocked,
      unread: blocked === 'you' ? 0 : r.unread,
      last: r.last_body === null ? null : { body: r.last_body, at: r.last_at ?? r.last_message_at, mine: r.last_sender === me },
      canSend: !blocked && (r.status === 'active' || (r.status === 'pending' && role === 'requester' && r.my_sent === 0)),
      updatedAt: r.updated_at,
      lastMessageAt: r.last_message_at,
    };
  });
}

/** For the badge on the chat button: requests waiting for you plus unread messages (people you blocked do not count). */
export async function unreadTotals(env: Env, me: string): Promise<{ requests: number; messages: number; total: number }> {
  const row = await env.DB
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM chats c WHERE c.status = 'pending' AND c.requester_id != ?1 AND (c.user_a = ?1 OR c.user_b = ?1)
             AND EXISTS (SELECT 1 FROM profile_follows f WHERE f.follower_id = c.requester_id AND f.followee_id = ?1)
             AND NOT EXISTS (SELECT 1 FROM chat_blocks b WHERE b.blocker_id = ?1 AND b.blocked_id = c.requester_id)) AS requests,
         (SELECT COUNT(*) FROM chat_messages m JOIN chats c ON c.id = m.chat_id
           WHERE c.status = 'active' AND (c.user_a = ?1 OR c.user_b = ?1) AND m.sender_id != ?1
             AND m.id > COALESCE((SELECT r.last_read_id FROM chat_reads r WHERE r.chat_id = c.id AND r.user_id = ?1), 0)
             AND NOT EXISTS (SELECT 1 FROM chat_blocks b WHERE b.blocker_id = ?1 AND b.blocked_id = m.sender_id)) AS messages`,
    )
    .bind(me)
    .first<{ requests: number; messages: number }>();
  const requests = row?.requests ?? 0, messages = row?.messages ?? 0;
  return { requests, messages, total: requests + messages };
}

// ───────────────────────── asking to chat ─────────────────────────

/** Ask `target` to chat: you must follow them. An existing chat is returned as it is (nothing is sent twice). */
export async function requestChat(
  env: Env, me: string, target: { user_id: string; handle: string }, intro: string,
): Promise<{ ok: true; chatId: string; existing: boolean } | Fail> {
  if (target.user_id === me) return no(400, 'self', 'You cannot chat with yourself.');
  if (!(await isFollowing(env, me, target.user_id))) return no(403, 'follow_required', `Follow @${target.handle} first. You can ask to chat with people you follow.`);
  const blocked = await blockState(env, me, target.user_id);
  if (blocked === 'you') return no(403, 'blocked_by_you', `You blocked @${target.handle}. Unblock them to send a request.`);
  if (blocked === 'them') return no(403, 'unavailable', 'You cannot message this person.');

  const old = await findChat(env, me, target.user_id);
  if (old && old.status !== 'declined') return { ok: true, chatId: old.id, existing: true };
  const now = nowSec();
  if (old && old.requester_id === me && (await declinesOf(env, old.id, me)) >= MAX_DECLINES) {
    return no(403, 'declined_for_good', `@${target.handle} declined your requests several times. You cannot ask again.`);
  }
  if (old && old.requester_id === me && now - old.updated_at < REASK_AFTER_DECLINE) {
    const days = Math.max(1, Math.ceil((REASK_AFTER_DECLINE - (now - old.updated_at)) / 86400));
    return no(403, 'declined_recently', `@${target.handle} declined your request. You can ask again in ${days} ${days === 1 ? 'day' : 'days'}.`);
  }
  const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM chats WHERE requester_id = ?1 AND status = 'pending'").bind(me).first<{ n: number }>();
  if ((open?.n ?? 0) >= MAX_OPEN_REQUESTS) return no(429, 'too_many_requests', 'You have many requests waiting for an answer. Wait for some of them to be accepted first.');

  let chatId: string;
  if (old) {   // an old declined request: start again from nothing. Only one of two parallel requests wins the row; the other gets it as it is.
    chatId = old.id;
    const won = await env.DB
      .prepare("UPDATE chats SET requester_id = ?2, status = 'pending', updated_at = ?3, last_message_at = ?3 WHERE id = ?1 AND status = 'declined' AND updated_at = ?4")
      .bind(chatId, me, now, old.updated_at)
      .run();
    if ((won.meta?.changes ?? 0) === 0) return { ok: true, chatId, existing: true };
    await env.DB.prepare('DELETE FROM chat_messages WHERE chat_id = ?1').bind(chatId).run();
    await env.DB.prepare('DELETE FROM chat_reads WHERE chat_id = ?1').bind(chatId).run();
  } else {
    const [a, b] = pairOf(me, target.user_id);
    chatId = crypto.randomUUID();
    await env.DB
      .prepare("INSERT OR IGNORE INTO chats (id, user_a, user_b, requester_id, status, created_at, updated_at, last_message_at) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?5, ?5)")
      .bind(chatId, a, b, me, now)
      .run();
    const made = await findChat(env, me, target.user_id);   // two requests at the same moment: whoever got in first wins
    if (!made) return no(500, 'failed', 'Could not send the request. Please try again.');
    if (made.id !== chatId) return { ok: true, chatId: made.id, existing: true };
  }
  if (intro) await addMessage(env, chatId, me, intro);
  return { ok: true, chatId, existing: false };
}

const declineKey = (chatId: string, requester: string) => `chat-declined:${chatId}:${requester}`;
async function declinesOf(env: Env, chatId: string, requester: string): Promise<number> {
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE key = ?1 AND reset_at > ?2').bind(declineKey(chatId, requester), nowSec()).first<{ count: number }>();
  return row?.count ?? 0;
}

// ───────────────────────── messages ─────────────────────────

/** `id` is the number inside the chat (what the API shows); `rid` is the table id, used only for ordering and "read up to". */
export interface MessageRow { id: number; rid: number; sender_id: string; body: string; created_at: number }

/**
 * Insert a message only if the sender may write at THIS moment, checked inside the same statement: the chat is active, or it is pending,
 * the sender asked, still follows, and has not written yet (the one intro); and nobody blocked anybody. Parallel sends during a request,
 * or a send racing a block or a decline, cannot get past it. 0 = not inserted.
 */
async function addMessage(env: Env, chatId: string, me: string, body: string): Promise<number> {   // → the number inside the chat, 0 = not sent
  const now = nowSec();
  const row = await env.DB
    .prepare(
      `INSERT INTO chat_messages (chat_id, sender_id, body, created_at, seq)
       SELECT c.id, ?2, ?3, ?4, (SELECT COALESCE(MAX(m2.seq), 0) + 1 FROM chat_messages m2 WHERE m2.chat_id = c.id) FROM chats c
        WHERE c.id = ?1 AND (c.user_a = ?2 OR c.user_b = ?2)
          AND (c.status = 'active'
               OR (c.status = 'pending' AND c.requester_id = ?2
                   AND EXISTS (SELECT 1 FROM profile_follows f WHERE f.follower_id = ?2 AND f.followee_id = CASE WHEN c.user_a = ?2 THEN c.user_b ELSE c.user_a END)
                   AND NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.chat_id = c.id AND m.sender_id = ?2)))
          AND NOT EXISTS (SELECT 1 FROM chat_blocks b WHERE (b.blocker_id = c.user_a AND b.blocked_id = c.user_b) OR (b.blocker_id = c.user_b AND b.blocked_id = c.user_a))
       RETURNING id, seq`,
    )
    .bind(chatId, me, body, now)
    .first<{ id: number; seq: number }>();
  const id = row?.id ?? 0;
  if (!id) return 0;
  await env.DB.prepare('UPDATE chats SET last_message_at = ?2 WHERE id = ?1').bind(chatId, now).run();
  await markRead(env, chatId, me, id);   // your own message is read by you
  return row?.seq ?? 0;
}

/** Can `me` write in this chat right now? null = yes, otherwise why not. */
export async function writeProblem(env: Env, chat: ChatRow, me: string): Promise<Fail | null> {
  const blocked = await blockState(env, me, peerOf(chat, me));
  if (blocked === 'you') return no(403, 'blocked_by_you', 'You blocked this person. Unblock them to write.');
  if (blocked === 'them') return no(403, 'unavailable', 'You cannot message this person.');
  if (chat.status === 'declined') return no(403, 'declined', chat.requester_id === me ? 'Your request was declined.' : 'You declined this request.');
  if (chat.status === 'pending') {
    if (chat.requester_id !== me) return no(403, 'accept_first', 'Accept the request to reply.');
    if ((await sentCount(env, chat.id, me)) >= 1) return no(403, 'awaiting', 'Wait until they accept your request. You can send one message with it.');
    if (!(await isFollowing(env, me, peerOf(chat, me)))) return no(403, 'follow_required', 'Follow them again to keep your request.');
  }
  return null;
}

export async function sendMessage(env: Env, chat: ChatRow, me: string, body: string): Promise<{ ok: true; id: number } | Fail> {
  const why = await writeProblem(env, chat, me);
  if (why) return why;
  const id = await addMessage(env, chat.id, me, body);
  if (id) return { ok: true, id };
  const fresh = await getChat(env, chat.id);   // something changed between the check and the insert: say what
  return (fresh && (await writeProblem(env, fresh, me))) || no(409, 'changed', 'The chat just changed. Please try again.');
}

/** `after` = newer than that id (polling); `before` = older than that id (scrolling up); neither = the newest page. Oldest first. */
export async function listMessages(env: Env, chatId: string, o: { after?: number; before?: number }): Promise<{ messages: MessageRow[]; more: boolean }> {
  if (o.after && o.after > 0) {
    const { results } = await env.DB.prepare('SELECT seq AS id, id AS rid, sender_id, body, created_at FROM chat_messages WHERE chat_id = ?1 AND seq > ?2 ORDER BY seq LIMIT 200').bind(chatId, o.after).all<MessageRow>();
    return { messages: results, more: false };
  }
  const { results } = await env.DB
    .prepare('SELECT seq AS id, id AS rid, sender_id, body, created_at FROM chat_messages WHERE chat_id = ?1 AND (?2 IS NULL OR seq < ?2) ORDER BY seq DESC LIMIT ?3')
    .bind(chatId, o.before && o.before > 0 ? o.before : null, PAGE_SIZE + 1)
    .all<MessageRow>();
  return { messages: results.slice(0, PAGE_SIZE).reverse(), more: results.length > PAGE_SIZE };
}

export async function markRead(env: Env, chatId: string, userId: string, upTo: number): Promise<void> {
  if (upTo <= 0) return;
  await env.DB
    .prepare('INSERT INTO chat_reads (chat_id, user_id, last_read_id) VALUES (?1, ?2, ?3) ON CONFLICT(chat_id, user_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)')
    .bind(chatId, userId, upTo)
    .run();
}

// ───────────────────────── answering, blocking, reporting ─────────────────────────

/** The other person accepts or declines a request. Only the one who was asked can answer, and only while it is pending. */
export async function answerRequest(env: Env, chat: ChatRow, me: string, accept: boolean): Promise<Fail | null> {
  if (chat.status !== 'pending') return no(409, 'not_pending', 'This request has already been answered.');
  if (chat.requester_id === me) return no(403, 'not_yours', 'Only the person you asked can answer your request.');
  if (!(await isFollowing(env, chat.requester_id, me))) return no(404, 'withdrawn', 'This request is no longer open.');
  if (accept) {
    const blocked = await blockState(env, me, peerOf(chat, me));
    if (blocked) return no(403, blocked === 'you' ? 'blocked_by_you' : 'unavailable', blocked === 'you' ? 'You blocked this person. Unblock them first.' : 'You cannot message this person.');
  }
  const now = nowSec();
  const res = await env.DB.prepare('UPDATE chats SET status = ?2, updated_at = ?3, last_message_at = CASE WHEN ?2 = \'active\' THEN ?3 ELSE last_message_at END WHERE id = ?1 AND status = \'pending\' AND requester_id = ?4')
    .bind(chat.id, accept ? 'active' : 'declined', now, chat.requester_id).run();
  if ((res.meta?.changes ?? 0) === 0) return no(409, 'not_pending', 'This request has already been answered.');
  if (!accept) await bump(env, declineKey(chat.id, chat.requester_id), DECLINE_MEMORY);
  return null;
}

/**
 * End a chat or a request (either person may; the author removing a follower does it too). Nothing more can be sent. The other person
 * sees it as declined and may ask again after REASK_AFTER_DECLINE, if they follow; it counts towards MAX_DECLINES unless the person who
 * asked simply withdrew their own pending request.
 */
export async function closeChat(env: Env, chat: ChatRow, me: string): Promise<void> {
  if (chat.status === 'declined') return;
  const peer = peerOf(chat, me), now = nowSec();
  const withdrawn = chat.status === 'pending' && chat.requester_id === me;
  const res = await env.DB
    .prepare("UPDATE chats SET status = 'declined', requester_id = ?2, updated_at = ?3 WHERE id = ?1 AND status != 'declined'")
    .bind(chat.id, peer, now)
    .run();
  if ((res.meta?.changes ?? 0) > 0 && !withdrawn) await bump(env, declineKey(chat.id, peer), DECLINE_MEMORY);
}

/** `me` takes `follower` off their followers: the follow ends and any chat between them is closed at once (the approval was for a follower). */
export async function removeFollower(env: Env, me: string, follower: string): Promise<void> {
  await env.DB.prepare('DELETE FROM profile_follows WHERE follower_id = ?1 AND followee_id = ?2').bind(follower, me).run();
  const chat = await findChat(env, me, follower);
  if (chat) await closeChat(env, chat, me);
}

export async function setBlocked(env: Env, me: string, other: string, block: boolean): Promise<void> {
  if (block) await env.DB.prepare('INSERT OR IGNORE INTO chat_blocks (blocker_id, blocked_id) VALUES (?1, ?2)').bind(me, other).run();
  else await env.DB.prepare('DELETE FROM chat_blocks WHERE blocker_id = ?1 AND blocked_id = ?2').bind(me, other).run();
}

export async function reportChat(env: Env, chat: ChatRow, me: string, reason: ReportReason, note: string): Promise<void> {
  await env.DB
    .prepare('INSERT INTO chat_reports (id, chat_id, reporter_id, reported_id, reason, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(crypto.randomUUID(), chat.id, me, peerOf(chat, me), reason, note)
    .run();
}

// ───────────────────────── for the admin ─────────────────────────

export interface ReportView {
  id: string; chatId: string; reason: string; note: string; createdAt: number; resolvedAt: number | null;
  reporter: string; reported: string; reportedHandle: string | null;
  messages: { fromReported: boolean; body: string; at: number }[];
}

/** Reports (open first), each with the last messages of the chat: that is all the admin ever sees of a conversation. */
export async function listReports(env: Env): Promise<ReportView[]> {
  const { results } = await env.DB
    .prepare(
      `SELECT r.id, r.chat_id, r.reason, r.note, r.created_at, r.resolved_at, r.reported_id,
              ur.email AS reporter, ud.email AS reported, p.handle AS reported_handle
         FROM chat_reports r
         LEFT JOIN users ur ON ur.id = r.reporter_id
         LEFT JOIN users ud ON ud.id = r.reported_id
         LEFT JOIN profiles p ON p.user_id = r.reported_id
        ORDER BY (r.resolved_at IS NOT NULL), r.created_at DESC
        LIMIT 200`,
    )
    .all<{ id: string; chat_id: string; reason: string; note: string; created_at: number; resolved_at: number | null; reported_id: string; reporter: string | null; reported: string | null; reported_handle: string | null }>();
  const out: ReportView[] = [];
  for (const r of results) {
    const { results: msgs } = await env.DB
      .prepare('SELECT sender_id, body, created_at FROM chat_messages WHERE chat_id = ?1 ORDER BY id DESC LIMIT 30')
      .bind(r.chat_id)
      .all<{ sender_id: string; body: string; created_at: number }>();
    out.push({
      id: r.id, chatId: r.chat_id, reason: r.reason, note: r.note, createdAt: r.created_at, resolvedAt: r.resolved_at,
      reporter: r.reporter ?? 'deleted account', reported: r.reported ?? 'deleted account', reportedHandle: r.reported_handle,
      messages: msgs.reverse().map((m) => ({ fromReported: m.sender_id === r.reported_id, body: m.body, at: m.created_at })),
    });
  }
  return out;
}

export async function setReportResolved(env: Env, id: string, resolved: boolean): Promise<boolean> {
  const res = await env.DB.prepare('UPDATE chat_reports SET resolved_at = ?2 WHERE id = ?1').bind(id, resolved ? nowSec() : null).run();
  return (res.meta?.changes ?? 0) > 0;
}
