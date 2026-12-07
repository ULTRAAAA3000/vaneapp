/**
 * POST /api/telegram/webhook — receives updates for the shared Vane bot.
 *
 * What it recognises (Telegram calls this URL after `setWebhook`, see scripts/telegram-webhook.mjs):
 *   - `/start <code>` in a private chat      → links that Telegram account to the Vane account that asked for the code
 *   - `my_chat_member` (the bot was added to / removed from a channel or group) → if the person who added it is a linked admin
 *                                              of that chat, the chat becomes connectable in their dashboard (../lib/tglink.ts)
 *   - a verification code posted in a channel or group → the older proof of ownership (../channels/quick.ts), still accepted
 *
 * Authenticity: Telegram sends our TELEGRAM_WEBHOOK_SECRET in the X-Telegram-Bot-Api-Secret-Token
 * header; anything without it is rejected, so nobody can forge "verified" events.
 * Always answers 200 to genuine updates (even ignored ones) so Telegram never retries them.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { isChatAdmin } from '../channels/telegram';
import { CODE_RE } from '../channels/quick';
import { fail, isRecord, json, methodNotAllowed, readJson, safeEqualStrings } from '../lib/http';
import { botText, consumeLinkCode, forgetChat, langOf, recordBotAdded, sayToUser, type AddedChat } from '../lib/tglink';

const START_RE = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/;

/** `/start <code>` (or a bare /start) in a private chat with the bot. */
async function handlePrivate(env: Env, msg: Record<string, unknown>, now: number): Promise<void> {
  const from = isRecord(msg.from) ? msg.from : null;
  if (!from || typeof from.id !== 'number' || from.is_bot === true) return;
  const text = typeof msg.text === 'string' ? msg.text : '';
  const m = START_RE.exec(text.trim());
  if (!m) return;                                           // anything else said to the bot: no answer, no noise
  const lang = langOf(from.language_code);
  if (!m[1]) { await sayToUser(env.SYSTEM_BOT_TOKEN, from.id, botText('noCode', lang)); return; }
  const userId = await consumeLinkCode(env, m[1], { id: from.id, username: typeof from.username === 'string' ? from.username : undefined }, now);
  await sayToUser(env.SYSTEM_BOT_TOKEN, from.id, botText(userId ? 'linked' : 'badCode', lang));
}

/** The bot's own membership changed: added as an administrator (or member of a group), or removed. */
async function handleMyChatMember(env: Env, upd: Record<string, unknown>, now: number): Promise<void> {
  const chat = isRecord(upd.chat) ? upd.chat : null;
  const from = isRecord(upd.from) ? upd.from : null;
  const next = isRecord(upd.new_chat_member) ? upd.new_chat_member : null;
  if (!chat || !from || !next || typeof chat.id !== 'number' || typeof from.id !== 'number' || typeof next.status !== 'string') return;
  if (chat.type !== 'channel' && chat.type !== 'group' && chat.type !== 'supergroup') return;

  if (next.status === 'left' || next.status === 'kicked') { await forgetChat(env, chat.id); return; }

  const added: AddedChat = {
    chatId: chat.id,
    type: chat.type,
    title: typeof chat.title === 'string' ? chat.title : null,
    byUserId: from.id,
    status: next.status,
    canPost: next.can_post_messages === true,
  };
  const r = await recordBotAdded(env, added, (chatId, userId) => isChatAdmin(env.SYSTEM_BOT_TOKEN!, chatId, userId), now);
  const lang = langOf(from.language_code);
  const title = added.title ?? 'Telegram';
  if (r.result === 'recorded') await sayToUser(env.SYSTEM_BOT_TOKEN, from.id, botText('added', lang, title));
  else if (r.result === 'not_admin') await sayToUser(env.SYSTEM_BOT_TOKEN, from.id, botText('notAdmin', lang, title));
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.SYSTEM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) return fail(503, 'Not configured');
  if (!safeEqualStrings(request.headers.get('x-telegram-bot-api-secret-token') ?? '', env.TELEGRAM_WEBHOOK_SECRET)) {
    return fail(401, 'Unauthorized');
  }

  const parsed = await readJson(request, 64 * 1024);
  if (!parsed.ok) return parsed.response;
  const update = parsed.data;
  if (!isRecord(update)) return json({ ok: true });

  const now = Math.floor(Date.now() / 1000);

  if (isRecord(update.my_chat_member)) { await handleMyChatMember(env, update.my_chat_member, now); return json({ ok: true }); }
  if (isRecord(update.message) && isRecord(update.message.chat) && update.message.chat.type === 'private') {
    await handlePrivate(env, update.message, now);
    return json({ ok: true });
  }

  // A channel post, or a message in a group. (Edits and everything else are ignored.)
  const post = isRecord(update.channel_post) ? update.channel_post : isRecord(update.message) ? update.message : null;
  if (!post || !isRecord(post.chat)) return json({ ok: true });

  const chat = post.chat;
  if (chat.type !== 'channel' && chat.type !== 'group' && chat.type !== 'supergroup') return json({ ok: true });
  if (typeof chat.id !== 'number') return json({ ok: true });

  const text = typeof post.text === 'string' ? post.text : typeof post.caption === 'string' ? post.caption : '';
  const m = CODE_RE.exec(text);
  if (!m) return json({ ok: true });

  const chatId = String(chat.id);
  const code = `VANE-${m[1].toUpperCase()}`;

  // The code is bound to ONE chat: posting it anywhere else does nothing.
  const row = await env.DB
    .prepare('SELECT id FROM telegram_verifications WHERE code = ?1 AND chat_id = ?2 AND verified_at IS NULL AND expires_at > ?3')
    .bind(code, chatId, now)
    .first<{ id: string }>();
  if (!row) return json({ ok: true });

  // In channels only admins can post, so the post itself is the proof. In groups anyone can write,
  // so the sender must be verified as an admin of that group.
  if (chat.type !== 'channel') {
    const senderId = isRecord(post.from) && typeof post.from.id === 'number' ? post.from.id : null;
    if (senderId === null || (await isChatAdmin(env.SYSTEM_BOT_TOKEN, chatId, senderId)) !== true) return json({ ok: true });
  }

  await env.DB
    .prepare('UPDATE telegram_verifications SET verified_at = ?1 WHERE id = ?2 AND verified_at IS NULL')
    .bind(now, row.id)
    .run();
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
