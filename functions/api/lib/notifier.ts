/**
 * Your own Telegram bot for messages from your assistant. You make the bot in @BotFather, paste its token in Vane (Agents tab),
 * press Start in the bot, and from then on the MCP tool vane_notify_me (and "Send a test") write to you, and only to you.
 * The token is encrypted like channel credentials and is never sent back to the page. At most DAILY_CAP messages a day.
 */
import type { Env } from '../../../types';
import { encryptToken, decryptToken } from './crypto';
import { callJson } from './httpcall';

export const TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,60}$/;
export const DAILY_CAP = 60;
export const MAX_TEXT = 3800;
const API = 'https://api.telegram.org/bot';

export interface NotifierInfo { botName: string; sentToday: number; createdAt: number }
interface Row { token_enc: string; chat_id: string; bot_name: string; day: string; sent: number; created_at: number }

const today = (): string => new Date().toISOString().slice(0, 10);

export async function getNotifier(env: Env, userId: string): Promise<NotifierInfo | null> {
  try {
    const r = await env.DB.prepare('SELECT bot_name, day, sent, created_at FROM notifier_bots WHERE user_id = ?1').bind(userId).first<Pick<Row, 'bot_name' | 'day' | 'sent' | 'created_at'>>();
    return r ? { botName: r.bot_name, sentToday: r.day === today() ? r.sent : 0, createdAt: r.created_at } : null;
  } catch { return null; }   // not migrated yet
}

async function tgCall<T>(token: string, method: string, json?: unknown): Promise<{ ok: boolean; data: T | null; description: string }> {
  const r = await callJson<{ ok?: boolean; result?: T; description?: string }>(`${API}${token}/${method}`, { method: 'POST', json: json ?? {} });
  const body = (r.data ?? null) as { ok?: boolean; result?: T; description?: string } | null;
  return { ok: r.ok && body?.ok === true, data: body?.result ?? null, description: body?.description ?? '' };
}

export type Connected = { ok: true; botName: string } | { ok: false; status: 400 | 502; error: string };

/** checks the token, finds the chat of the person who pressed Start, says hello there, and only then stores it */
export async function connectNotifier(env: Env, userId: string, rawToken: unknown): Promise<Connected> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!TOKEN_RE.test(token)) return { ok: false, status: 400, error: 'That does not look like a bot token. It looks like 123456789:AA… and comes from @BotFather.' };
  if (!env.ENCRYPTION_KEY) return { ok: false, status: 502, error: 'This server cannot store secrets right now.' };
  const me = await tgCall<{ username?: string }>(token, 'getMe');
  if (!me.ok) return { ok: false, status: 400, error: 'Telegram does not accept that token. Copy it again from @BotFather.' };
  const updates = await tgCall<{ message?: { chat?: { id?: number; type?: string } } }[]>(token, 'getUpdates', { limit: 50, allowed_updates: ['message'] });
  const chat = [...(updates.data ?? [])].reverse().map((u) => u.message?.chat).find((c) => c && c.type === 'private' && typeof c.id === 'number');
  if (!updates.ok || !chat) return { ok: false, status: 400, error: `Open your bot${me.data?.username ? ` @${me.data.username}` : ''} in Telegram, press Start, then connect again.` };
  const chatId = String(chat.id);
  const hello = await tgCall(token, 'sendMessage', { chat_id: chatId, text: 'Vane is connected. Messages from your assistant will arrive here.', disable_web_page_preview: true });
  if (!hello.ok) return { ok: false, status: 502, error: 'The bot could not write to you. Press Start in the bot and try again.' };
  const enc = await encryptToken(token, env.ENCRYPTION_KEY);
  try {
    await env.DB.prepare(
      `INSERT INTO notifier_bots (user_id, token_enc, chat_id, bot_name, day, sent, created_at) VALUES (?1, ?2, ?3, ?4, '', 0, unixepoch())
       ON CONFLICT(user_id) DO UPDATE SET token_enc = excluded.token_enc, chat_id = excluded.chat_id, bot_name = excluded.bot_name`,
    ).bind(userId, enc, chatId, me.data?.username ?? '').run();
  } catch { return { ok: false, status: 502, error: 'Could not save. Apply migration 0046 (npm run db:migrate:notifier).' }; }
  return { ok: true, botName: me.data?.username ?? '' };
}

export async function removeNotifier(env: Env, userId: string): Promise<boolean> {
  try { await env.DB.prepare('DELETE FROM notifier_bots WHERE user_id = ?1').bind(userId).run(); return true; } catch { return false; }
}

export type Sent = 'ok' | 'not_set' | 'limit' | 'fail';

/** one plain-text message to the person's own bot chat; counted against the daily cap before it is sent */
export async function notify(env: Env, userId: string, text: string): Promise<Sent> {
  let row: Row | null = null;
  try { row = await env.DB.prepare('SELECT token_enc, chat_id, bot_name, day, sent, created_at FROM notifier_bots WHERE user_id = ?1').bind(userId).first<Row>(); } catch { return 'not_set'; }
  if (!row || !env.ENCRYPTION_KEY) return 'not_set';
  const day = today();
  const took = await env.DB.prepare(
    `UPDATE notifier_bots SET sent = CASE WHEN day = ?1 THEN sent + 1 ELSE 1 END, day = ?1 WHERE user_id = ?2 AND (day != ?1 OR sent < ?3)`,
  ).bind(day, userId, DAILY_CAP).run();
  if (!took.meta || took.meta.changes !== 1) return 'limit';
  try {
    const token = await decryptToken(row.token_enc, env.ENCRYPTION_KEY);
    const r = await tgCall(token, 'sendMessage', { chat_id: row.chat_id, text: text.slice(0, MAX_TEXT), disable_web_page_preview: true });
    return r.ok ? 'ok' : 'fail';
  } catch { return 'fail'; }
}
