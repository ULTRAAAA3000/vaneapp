/**
 * The Vane Inbox bot: its own Telegram bot (not the Analytics one) that tells an account about new replies, mentions and comments in Inbox,
 * each with an "Open" button. A person who connected a bot of their own (lib/notifier.ts) keeps getting them there.
 *
 *   Link      Inbox asks for a one-time link (https://t.me/<bot>?start=<code>, 15 minutes); pressing Start sends `/start <code>` to the webhook
 *             (functions/api/telegram/inbox.ts → handleUpdate), which ties that chat to the account. Alerts then go to that chat.
 *   Commands  /stop pauses the alerts, /resume turns them back on, /status, /help, /unlink forgets the chat.
 *   Tables    inbox_bot (one chat per account), inbox_bot_links (migration 0052). Until it is applied nothing breaks: the bot is just "not linked".
 */
import type { Env } from '../../../types';
import { callJson } from './httpcall';
import { getNotifier } from './notifier';

export interface InboxBot { chatId: string; lang: 'en' | 'ru'; alerts: boolean }
type BotEnv = Pick<Env, 'DB' | 'INBOX_BOT_TOKEN' | 'INBOX_BOT_SECRET' | 'INBOX_BOT_USERNAME'>;
export const botConfigured = (env: BotEnv): boolean => Boolean(env.INBOX_BOT_TOKEN && env.INBOX_BOT_SECRET);
export const botUsername = (env: BotEnv): string => (env.INBOX_BOT_USERNAME || 'VaneInboxBot').replace(/^@/, '');
const now = (): number => Math.floor(Date.now() / 1000);

export async function inboxBot(env: Pick<Env, 'DB'>, userId: string): Promise<InboxBot | null> {
  try {
    const r = await env.DB.prepare('SELECT chat_id, lang, alerts FROM inbox_bot WHERE user_id = ?1').bind(userId).first<{ chat_id: string; lang: string; alerts: number }>();
    return r ? { chatId: r.chat_id, lang: r.lang === 'ru' ? 'ru' : 'en', alerts: r.alerts === 1 } : null;
  } catch { return null; }   // the table is not created yet
}

export async function setAlerts(env: Pick<Env, 'DB'>, userId: string, on: boolean): Promise<boolean> {
  try { return Boolean((await env.DB.prepare('UPDATE inbox_bot SET alerts = ?1 WHERE user_id = ?2').bind(on ? 1 : 0, userId).run()).meta?.changes); } catch { return false; }
}

export async function botState(env: Env, userId: string): Promise<{ configured: boolean; username: string; linked: boolean; alerts: boolean; own: string }> {
  const [b, own] = await Promise.all([inboxBot(env, userId), getNotifier(env, userId).catch(() => null)]);
  return { configured: botConfigured(env), username: botUsername(env), linked: !!b, alerts: b?.alerts ?? false, own: own?.botName ?? '' };
}

// ── linking (the code is 14 characters, no 0/O/1/I; one live code per account)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export async function newLinkCode(env: Pick<Env, 'DB'>, userId: string): Promise<{ code: string; expiresAt: number } | null> {
  const code = Array.from(crypto.getRandomValues(new Uint8Array(14)), (b) => ALPHABET[b % ALPHABET.length]).join('');
  const expiresAt = now() + 15 * 60;
  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM inbox_bot_links WHERE user_id = ?1 OR expires_at < ?2').bind(userId, now()),
      env.DB.prepare('INSERT INTO inbox_bot_links (code, user_id, expires_at) VALUES (?1, ?2, ?3)').bind(code, userId, expiresAt),
    ]);
    return { code, expiresAt };
  } catch (e) { console.error('inbox link failed', e instanceof Error ? e.message : 'unknown'); return null; }
}

async function consume(env: Pick<Env, 'DB'>, code: string, chatId: string, lang: 'en' | 'ru'): Promise<string | null> {
  if (!/^[A-Z2-9]{14}$/.test(code)) return null;
  const row = await env.DB.prepare('SELECT user_id FROM inbox_bot_links WHERE code = ?1 AND expires_at > ?2').bind(code, now()).first<{ user_id: string }>();
  if (!row) return null;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM inbox_bot WHERE chat_id = ?1 AND user_id <> ?2').bind(chatId, row.user_id),
    env.DB.prepare(`INSERT INTO inbox_bot (user_id, chat_id, lang, alerts) VALUES (?1, ?2, ?3, 1) ON CONFLICT(user_id) DO UPDATE SET chat_id = excluded.chat_id, lang = excluded.lang, alerts = 1`).bind(row.user_id, chatId, lang),
    env.DB.prepare('DELETE FROM inbox_bot_links WHERE user_id = ?1').bind(row.user_id),
  ]);
  return row.user_id;
}

// ── Telegram
type Markup = { inline_keyboard: { text: string; url: string }[][] };
export async function sendText(env: BotEnv, chatId: string, text: string, markup?: Markup): Promise<'ok' | 'blocked' | 'fail'> {
  if (!env.INBOX_BOT_TOKEN) return 'fail';
  const r = await callJson<{ ok?: boolean; description?: string }>(`https://api.telegram.org/bot${env.INBOX_BOT_TOKEN}/sendMessage`, { method: 'POST', json: { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}) } });
  if (r.ok) return 'ok';
  const d = (r.data as { description?: string } | null)?.description ?? '';
  return r.status === 403 || /chat not found|bot was blocked|user is deactivated/i.test(d) ? 'blocked' : 'fail';
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s: string, n: number): string => { const x = s.replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
export interface AlertItem { network: string; author: string; text: string; url: string; on_text: string }

/** the message and the button for one item */
export function alertFor(it: AlertItem, networkName: string, lang: 'en' | 'ru'): { text: string; markup?: Markup } {
  const ru = lang === 'ru';
  const text = [`📥 <b>Inbox · ${esc(networkName)}</b>`, `<b>${esc(it.author)}</b>: ${esc(clip(it.text, 500))}`, it.on_text ? `<i>${ru ? 'на твоё' : 'on your post'}: «${esc(clip(it.on_text, 140))}»</i>` : ''].filter(Boolean).join('\n');
  return { text, ...(/^https?:\/\//i.test(it.url) ? { markup: { inline_keyboard: [[{ text: ru ? 'Открыть ↗' : 'Open ↗', url: it.url }]] } } : {}) };
}

/** sends an alert for a new item to the account's Inbox bot chat; false when there is nothing to send to (not linked, paused, bot off) */
export async function alertUser(env: Env, userId: string, it: AlertItem, networkName: string): Promise<boolean> {
  if (!botConfigured(env)) return false;
  const b = await inboxBot(env, userId);
  if (!b || !b.alerts) return false;
  const a = alertFor(it, networkName, b.lang);
  const r = await sendText(env, b.chatId, a.text, a.markup);
  if (r === 'blocked') { try { await env.DB.prepare('DELETE FROM inbox_bot WHERE user_id = ?1').bind(userId).run(); } catch { /* ignore */ } }
  return r === 'ok';
}

// ── the webhook: /start <code>, /stop, /resume, /status, /unlink, /help
export interface Update { message?: { text?: string; chat?: { id?: number; type?: string }; from?: { language_code?: string } } }
const T = {
  en: {
    linked: '✅ Telegram is connected to Vane Inbox.\n\nI will message you here when someone replies to you, mentions you or comments under your posts. /stop pauses it, /status shows what is waiting, /help lists the commands.',
    bad: 'This link has expired or was already used. Open inbox.vaneapp.dev and press “Get new replies in Telegram” for a new one.',
    start: 'This chat is not connected yet. Open inbox.vaneapp.dev and press “Get new replies in Telegram”.',
    stopped: 'Paused. You will not get alerts until you send /resume.', resumed: 'Alerts are on again.', unlinked: 'Disconnected. Connect again any time from inbox.vaneapp.dev.',
    status: (n: number, on: boolean) => `${on ? 'Alerts are on.' : 'Alerts are paused (/resume).'} ${n ? n + ' waiting in your Inbox.' : 'Nothing is waiting in your Inbox.'}`,
    help: 'Vane Inbox bot\n/status: what is waiting\n/stop: pause the alerts\n/resume: turn them on\n/unlink: disconnect this chat',
  },
  ru: {
    linked: '✅ Telegram подключён к Vane Inbox.\n\nЯ напишу сюда, когда вам ответят, упомянут или прокомментируют ваш пост. /stop ставит на паузу, /status показывает, что ждёт ответа, /help: все команды.',
    bad: 'Ссылка устарела или уже использована. Откройте inbox.vaneapp.dev и нажмите «Get new replies in Telegram», чтобы получить новую.',
    start: 'Этот чат ещё не подключён. Откройте inbox.vaneapp.dev и нажмите «Get new replies in Telegram».',
    stopped: 'Пауза. Уведомлений не будет, пока не отправите /resume.', resumed: 'Уведомления снова включены.', unlinked: 'Отключено. Подключить снова можно на inbox.vaneapp.dev.',
    status: (n: number, on: boolean) => `${on ? 'Уведомления включены.' : 'Уведомления на паузе (/resume).'} ${n ? 'В Inbox ждут ответа: ' + n + '.' : 'В Inbox ничего не ждёт.'}`,
    help: 'Бот Vane Inbox\n/status: что ждёт ответа\n/stop: пауза\n/resume: включить\n/unlink: отключить этот чат',
  },
};

export async function handleUpdate(env: Env, u: Update): Promise<void> {
  const m = u.message;
  const chat = m?.chat;
  if (!m?.text || !chat || chat.type !== 'private' || typeof chat.id !== 'number') return;
  const chatId = String(chat.id);
  const guess: 'en' | 'ru' = /^(ru|uk|be)/i.test(m.from?.language_code ?? '') ? 'ru' : 'en';
  const [cmd, arg = ''] = m.text.trim().split(/\s+/);
  const command = cmd.toLowerCase().replace(/@\w+$/, '');
  const row = await env.DB.prepare('SELECT user_id, lang FROM inbox_bot WHERE chat_id = ?1').bind(chatId).first<{ user_id: string; lang: string }>().catch(() => null);
  const t = T[row?.lang === 'ru' ? 'ru' : row ? 'en' : guess];
  const say = async (text: string): Promise<void> => { await sendText(env, chatId, esc(text)); };

  if (command === '/start') {
    if (!arg) return say(row ? t.help : t.start);
    const uid = await consume(env, arg, chatId, guess);
    return say(uid ? T[guess].linked : t.bad);
  }
  if (!row) return say(t.start);
  if (command === '/stop') { await setAlerts(env, row.user_id, false); return say(t.stopped); }
  if (command === '/resume') { await setAlerts(env, row.user_id, true); return say(t.resumed); }
  if (command === '/unlink') { await env.DB.prepare('DELETE FROM inbox_bot WHERE user_id = ?1').bind(row.user_id).run(); return say(t.unlinked); }
  if (command === '/status') {
    const open = await env.DB.prepare(`SELECT COUNT(*) AS n FROM inbox_items WHERE user_id = ?1 AND status = 'open'`).bind(row.user_id).first<{ n: number }>().catch(() => null);
    const b = await inboxBot(env, row.user_id);
    return say(t.status(open?.n ?? 0, !!b?.alerts));
  }
  return say(t.help);
}
