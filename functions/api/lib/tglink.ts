/**
 * Quick Connect, second version: connect a Telegram channel without posting anything in it.
 *
 *   1. The dashboard asks for a link:  POST /api/channels/quick/link  → https://t.me/<bot>?start=<code>
 *      Pressing Start in the bot sends `/start <code>`; the webhook calls consumeLinkCode(), which ties that
 *      Telegram account to the Vane account (telegram_accounts).
 *   2. The user adds the shared bot to a channel as an administrator (the dashboard opens Telegram's own picker).
 *      Telegram sends the bot a `my_chat_member` update that says WHO added it. recordBotAdded() looks that person up
 *      in telegram_accounts, asks Telegram whether they really are an administrator of the chat, and stores a verified
 *      telegram_verifications row for (that Vane user, that chat).
 *   3. GET /api/channels/quick/detected lists those rows; POST /api/channels/add { method:'quick' } turns one into a channel.
 *
 * WHY this proves ownership: the shared bot is an admin in MANY channels, so "the bot can post there" proves nothing. Here the
 * proof is that a Telegram account which pressed Start with THIS Vane account's one-time link is an administrator of the chat
 * and is the one who added the bot. Telegram supplies both facts; nobody has to paste or post anything.
 *
 * This file is NOT a route: it only exports helpers (Pages ignores files without onRequest*).
 */
import type { Env } from '../../../types';
import { newVerificationCode, VERIFIED_VALID_SECONDS } from '../channels/quick';

type DbEnv = Pick<Env, 'DB'>;

export const LINK_TTL_SECONDS = 15 * 60;

// No 0/O, 1/I/L: same alphabet as the verification code. 16 characters fit Telegram's deep-link payload (A-Z a-z 0-9 _ -, up to 64).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const LINK_CODE_RE = /^[A-HJKMNP-Z2-9]{16}$/;

function randomCode(length: number): string {
  let out = '';
  const limit = 256 - (256 % ALPHABET.length);     // reject biased bytes
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < limit && out.length < length) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out;
}

// ───────────────────────── 1. link the Telegram account ─────────────────────────
export async function newLinkCode(env: DbEnv, userId: string, now: number): Promise<{ code: string; expiresAt: number }> {
  const code = randomCode(16);
  const expiresAt = now + LINK_TTL_SECONDS;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM telegram_link_codes WHERE user_id = ?1 OR expires_at < ?2').bind(userId, now),
    env.DB.prepare('INSERT INTO telegram_link_codes (code, user_id, expires_at) VALUES (?1, ?2, ?3)').bind(code, userId, expiresAt),
  ]);
  return { code, expiresAt };
}

export interface TgPerson { id: number; username?: string }

/** `/start <code>` arrived from `person`: link them to the Vane account that asked for the code. Returns that account's id, or null. */
export async function consumeLinkCode(env: DbEnv, code: string, person: TgPerson, now: number): Promise<string | null> {
  if (!LINK_CODE_RE.test(code) || !Number.isSafeInteger(person.id) || person.id <= 0) return null;
  const row = await env.DB
    .prepare('SELECT user_id FROM telegram_link_codes WHERE code = ?1 AND expires_at > ?2')
    .bind(code, now)
    .first<{ user_id: string }>();
  if (!row) return null;
  const tgId = String(person.id);
  await env.DB.batch([
    // one Telegram account belongs to one Vane account, and a Vane account has one Telegram account: the latest link wins
    env.DB.prepare('DELETE FROM telegram_accounts WHERE tg_user_id = ?1 OR user_id = ?2').bind(tgId, row.user_id),
    env.DB.prepare('INSERT INTO telegram_accounts (user_id, tg_user_id, tg_username, linked_at) VALUES (?1, ?2, ?3, ?4)').bind(row.user_id, tgId, person.username ?? null, now),
    env.DB.prepare('DELETE FROM telegram_link_codes WHERE user_id = ?1').bind(row.user_id),
  ]);
  return row.user_id;
}

export async function linkedAccount(env: DbEnv, userId: string): Promise<{ username: string | null; linkedAt: number } | null> {
  const row = await env.DB
    .prepare('SELECT tg_username, linked_at FROM telegram_accounts WHERE user_id = ?1')
    .bind(userId)
    .first<{ tg_username: string | null; linked_at: number }>();
  return row ? { username: row.tg_username, linkedAt: row.linked_at } : null;
}

// ───────────────────────── 2. the bot was added to a chat ─────────────────────────
export interface AddedChat {
  chatId: number;
  type: string;                 // 'channel' | 'group' | 'supergroup' (anything else is ignored)
  title: string | null;
  byUserId: number;             // who made the change (Telegram says so)
  status: string;               // the bot's new status in the chat
  canPost: boolean;             // new_chat_member.can_post_messages (channels)
}
export type AddedResult =
  | { result: 'recorded'; userId: string; verificationId: string }
  | { result: 'ignored' | 'unlinked' | 'not_admin' };

export type IsAdmin = (chatId: string, userId: number) => Promise<boolean | null>;

/**
 * A channel/group can be connected when the bot can post there: in a channel it must be an administrator with "Post messages",
 * in a group an administrator or a plain member (the same rule as validateTelegramBot, which re-checks it again on Connect).
 */
export function botCanPost(a: Pick<AddedChat, 'type' | 'status' | 'canPost'>): boolean {
  if (a.type === 'channel') return a.status === 'administrator' && a.canPost === true;
  if (a.type === 'group' || a.type === 'supergroup') return a.status === 'administrator' || a.status === 'member';
  return false;
}

export async function recordBotAdded(env: DbEnv, a: AddedChat, isAdmin: IsAdmin, now: number): Promise<AddedResult> {
  if (!botCanPost(a) || !Number.isSafeInteger(a.chatId) || !Number.isSafeInteger(a.byUserId)) return { result: 'ignored' };

  const link = await env.DB
    .prepare('SELECT user_id FROM telegram_accounts WHERE tg_user_id = ?1')
    .bind(String(a.byUserId))
    .first<{ user_id: string }>();
  if (!link) return { result: 'unlinked' };

  const chatId = String(a.chatId);
  // Telegram told us who added the bot; this checks that this person administers the chat (a group member can add a bot to a group).
  if ((await isAdmin(chatId, a.byUserId)) !== true) return { result: 'not_admin' };

  const existing = await env.DB
    .prepare('SELECT id FROM telegram_verifications WHERE user_id = ?1 AND chat_id = ?2 ORDER BY created_at DESC LIMIT 1')
    .bind(link.user_id, chatId)
    .first<{ id: string }>();
  if (existing) {
    await env.DB
      .prepare('UPDATE telegram_verifications SET chat_title = ?1, chat_type = ?2, verified_at = ?3, expires_at = ?4 WHERE id = ?5')
      .bind(a.title, a.type, now, now + VERIFIED_VALID_SECONDS, existing.id)
      .run();
    return { result: 'recorded', userId: link.user_id, verificationId: existing.id };
  }
  const id = crypto.randomUUID();
  await env.DB
    .prepare('INSERT INTO telegram_verifications (id, user_id, chat_id, chat_title, chat_type, code, created_at, expires_at, verified_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?7)')
    .bind(id, link.user_id, chatId, a.title, a.type, newVerificationCode(), now, now + VERIFIED_VALID_SECONDS)
    .run();
  return { result: 'recorded', userId: link.user_id, verificationId: id };
}

/** The bot left or was removed: whatever was waiting to be connected for that chat is no longer connectable. */
export async function forgetChat(env: DbEnv, chatId: number): Promise<void> {
  if (!Number.isSafeInteger(chatId)) return;
  await env.DB.prepare('DELETE FROM telegram_verifications WHERE chat_id = ?1').bind(String(chatId)).run();
}

// ───────────────────────── 3. what the dashboard shows ─────────────────────────
export interface DetectedChannel { id: string; chatId: string; title: string; type: string; at: number }

export async function detectedChannels(env: DbEnv, userId: string, connected: Set<string>, now: number): Promise<DetectedChannel[]> {
  const { results } = await env.DB
    .prepare(`SELECT id, chat_id, chat_title, chat_type, verified_at FROM telegram_verifications
              WHERE user_id = ?1 AND verified_at IS NOT NULL AND verified_at + ?2 > ?3 ORDER BY verified_at DESC LIMIT 20`)
    .bind(userId, VERIFIED_VALID_SECONDS, now)
    .all<{ id: string; chat_id: string; chat_title: string | null; chat_type: string; verified_at: number }>();
  return results
    .filter((r) => !connected.has(r.chat_id))
    .map((r) => ({ id: r.id, chatId: r.chat_id, title: r.chat_title ?? 'Telegram channel', type: r.chat_type, at: r.verified_at }));
}

// ───────────────────────── what the bot says ─────────────────────────
type Lang = 'en' | 'ru' | 'uk' | 'de';
// The bot speaks English to everyone. The ru / uk / de texts below stay for later: to bring them back, return the person's language here
// (code === 'ru' || code === 'uk' || code === 'de' ? code : 'en').
export const langOf = (_code: unknown): Lang => 'en';

const WHERE = (l: Lang): string => ({
  en: 'post.vaneapp.dev → Add channel → Telegram → Quick Connect',
  ru: 'post.vaneapp.dev → Добавить канал → Telegram → Quick Connect',
  uk: 'post.vaneapp.dev → Додати канал → Telegram → Quick Connect',
  de: 'post.vaneapp.dev → Kanal hinzufügen → Telegram → Quick Connect',
})[l];

const TEXT = {
  linked: {
    en: '✅ Telegram is linked to your Vane account.\n\nNow go back to Vane and press “Choose a channel”: Telegram will let you pick the channel and add me as an administrator. It will appear on the Vane page by itself.',
    ru: '✅ Telegram привязан к вашему аккаунту Vane.\n\nТеперь вернитесь в Vane и нажмите «Выбрать канал»: Telegram предложит выбрать канал и добавит меня администратором. Канал сам появится на странице Vane.',
    uk: '✅ Telegram прив’язано до вашого акаунта Vane.\n\nТепер поверніться у Vane і натисніть «Вибрати канал»: Telegram запропонує обрати канал і додасть мене адміністратором. Канал сам з’явиться на сторінці Vane.',
    de: '✅ Telegram ist mit deinem Vane-Konto verknüpft.\n\nGeh zurück zu Vane und tippe auf „Kanal wählen“: Telegram lässt dich den Kanal wählen und fügt mich als Administrator hinzu. Er erscheint dann von selbst auf der Vane-Seite.',
  },
  noCode: {
    en: (l: Lang) => `Hi! I am the Vane publishing bot. To connect a channel open ${WHERE(l)} and press “Open Telegram”.`,
    ru: (l: Lang) => `Привет! Я бот публикаций Vane. Чтобы подключить канал, откройте ${WHERE(l)} и нажмите «Открыть Telegram».`,
    uk: (l: Lang) => `Привіт! Я бот публікацій Vane. Щоб підключити канал, відкрийте ${WHERE(l)} і натисніть «Відкрити Telegram».`,
    de: (l: Lang) => `Hallo! Ich bin der Vane-Publishing-Bot. Um einen Kanal zu verbinden, öffne ${WHERE(l)} und tippe auf „Telegram öffnen“.`,
  },
  badCode: {
    en: (l: Lang) => `This link has expired or was already used. Open ${WHERE(l)} and press “Open Telegram” again.`,
    ru: (l: Lang) => `Эта ссылка устарела или уже использована. Откройте ${WHERE(l)} и снова нажмите «Открыть Telegram».`,
    uk: (l: Lang) => `Це посилання застаріло або вже використане. Відкрийте ${WHERE(l)} і знову натисніть «Відкрити Telegram».`,
    de: (l: Lang) => `Dieser Link ist abgelaufen oder wurde schon benutzt. Öffne ${WHERE(l)} und tippe erneut auf „Telegram öffnen“.`,
  },
  added: {
    en: '✅ <b>{title}</b> is ready. Go back to Vane and press “Connect”.',
    ru: '✅ <b>{title}</b> готов. Вернитесь в Vane и нажмите «Подключить».',
    uk: '✅ <b>{title}</b> готовий. Поверніться у Vane і натисніть «Підключити».',
    de: '✅ <b>{title}</b> ist bereit. Geh zurück zu Vane und tippe auf „Verbinden“.',
  },
  notAdmin: {
    en: 'I was added to <b>{title}</b>, but you are not an administrator there, so I did not connect it.',
    ru: 'Меня добавили в <b>{title}</b>, но вы не администратор этого чата, поэтому я его не подключил.',
    uk: 'Мене додали до <b>{title}</b>, але ви не адміністратор цього чату, тому я його не підключив.',
    de: 'Ich wurde zu <b>{title}</b> hinzugefügt, aber du bist dort kein Administrator, deshalb habe ich ihn nicht verbunden.',
  },
} as const;

export const escHtml = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);

export type Say = 'linked' | 'noCode' | 'badCode' | 'added' | 'notAdmin';
export function botText(kind: Say, lang: Lang, title = ''): string {
  const t = TEXT[kind][lang] as string | ((l: Lang) => string);
  const s = typeof t === 'function' ? t(lang) : t;
  return s.replace('{title}', escHtml(title.slice(0, 120)));
}

/** Direct message from the shared bot to a person who pressed Start. Never logs the URL (it holds the token). Failures are swallowed: the dashboard works without it. */
export async function sayToUser(botToken: string | undefined, tgUserId: number, text: string): Promise<void> {
  if (!botToken) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: tgUserId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    /* the person may have blocked the bot; nothing to do */
  }
}

/** t.me deep links. The bot name has no @. */
export const startLink = (bot: string, code: string): string => `https://t.me/${bot.replace(/^@/, '')}?start=${code}`;
/** Opens Telegram's own "choose a channel" picker with the Post messages right already ticked. */
export const addToChannelLink = (bot: string): string => `https://t.me/${bot.replace(/^@/, '')}?startchannel&admin=post_messages`;
