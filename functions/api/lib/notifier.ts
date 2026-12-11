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
export async function connectNotifier(env: Env, userId: string, rawToken: unknown, origin = ''): Promise<Connected> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!TOKEN_RE.test(token)) return { ok: false, status: 400, error: 'That does not look like a bot token. It looks like 123456789:AA… and comes from @BotFather.' };
  if (!env.ENCRYPTION_KEY) return { ok: false, status: 502, error: 'This server cannot store secrets right now.' };
  const me = await tgCall<{ username?: string }>(token, 'getMe');
  if (!me.ok) return { ok: false, status: 400, error: 'Telegram does not accept that token. Copy it again from @BotFather.' };
  await tgCall(token, 'deleteWebhook');   // getUpdates does not work while a webhook is set (a reconnect)
  const updates = await tgCall<{ message?: { chat?: { id?: number; type?: string } } }[]>(token, 'getUpdates', { limit: 50, allowed_updates: ['message'] });
  const chat = [...(updates.data ?? [])].reverse().map((u) => u.message?.chat).find((c) => c && c.type === 'private' && typeof c.id === 'number');
  if (!updates.ok || !chat) return { ok: false, status: 400, error: `Open your bot${me.data?.username ? ` @${me.data.username}` : ''} in Telegram, press Start, then connect again.` };
  const chatId = String(chat.id);
  const hello = await tgCall(token, 'sendMessage', { chat_id: chatId, text: 'Vane is connected. Messages from your assistant will arrive here.', disable_web_page_preview: true });
  if (!hello.ok) return { ok: false, status: 502, error: 'The bot could not write to you. Press Start in the bot and try again.' };
  const enc = await encryptToken(token, env.ENCRYPTION_KEY);
  const secret = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  try {
    await env.DB.prepare(
      `INSERT INTO notifier_bots (user_id, token_enc, chat_id, bot_name, day, sent, created_at, hook_secret) VALUES (?1, ?2, ?3, ?4, '', 0, unixepoch(), ?5)
       ON CONFLICT(user_id) DO UPDATE SET token_enc = excluded.token_enc, chat_id = excluded.chat_id, bot_name = excluded.bot_name, hook_secret = excluded.hook_secret`,
    ).bind(userId, enc, chatId, me.data?.username ?? '', secret).run();
  } catch { return { ok: false, status: 502, error: 'Could not save. Apply migrations 0046 and 0047 (npm run db:migrate:notifier, db:migrate:agent-requests).' }; }
  // messages to the bot arrive at our address: "/run" asks the assistant to run now. Best effort: reports work without it.
  if (origin) {
    await tgCall(token, 'setWebhook', { url: `${origin}/api/notifier/hook/${secret}`, allowed_updates: ['message'], drop_pending_updates: true });
    await tgCall(token, 'setMyCommands', { commands: [{ command: 'run', description: 'Run the growth search now (add a focus after it)' }, { command: 'status', description: 'What is waiting' }, { command: 'help', description: 'What this bot does' }] });
  }
  return { ok: true, botName: me.data?.username ?? '' };
}

export async function removeNotifier(env: Env, userId: string): Promise<boolean> {
  try {
    const row = await env.DB.prepare('SELECT token_enc FROM notifier_bots WHERE user_id = ?1').bind(userId).first<{ token_enc: string }>();
    if (row && env.ENCRYPTION_KEY) await tgCall(await decryptToken(row.token_enc, env.ENCRYPTION_KEY), 'deleteWebhook');
  } catch { /* the bot is removed from Vane either way */ }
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

// ───────────────────────── "Run now" from the bot ─────────────────────────
export const MAX_REQUESTS_PER_DAY = 10;
const HELP = 'Commands:\n/run — run the growth search now (the assistant picks it up on its next check, within the hour)\n/run <focus> — the same with a focus, e.g. /run only Reddit and Hacker News\n/status — what is waiting';

async function reply(env: Env, row: { token_enc: string; chat_id: string }, text: string): Promise<void> {
  try {
    if (!env.ENCRYPTION_KEY) return;
    await tgCall(await decryptToken(row.token_enc, env.ENCRYPTION_KEY), 'sendMessage', { chat_id: row.chat_id, text, disable_web_page_preview: true });
  } catch { /* nobody to tell */ }
}

/** A Telegram update that arrived at /api/notifier/hook/<secret>. Only the chat that was connected may give commands. Never throws. */
export async function handleHook(env: Env, secret: string, update: unknown): Promise<void> {
  try {
    if (!/^[0-9a-f]{32}$/.test(secret)) return;
    const row = await env.DB.prepare('SELECT user_id, token_enc, chat_id FROM notifier_bots WHERE hook_secret = ?1').bind(secret).first<{ user_id: string; token_enc: string; chat_id: string }>();
    if (!row) return;
    const m = (update as { message?: { text?: string; chat?: { id?: number } } } | null)?.message;
    if (!m || String(m.chat?.id) !== row.chat_id || typeof m.text !== 'string') return;
    const text = m.text.trim().slice(0, 500);
    const cmd = /^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/.exec(text);
    const name = cmd ? cmd[1].toLowerCase() : '';
    if (name === 'run') {
      const day = Math.floor(Date.now() / 1000) - 86400;
      const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM agent_requests WHERE user_id = ?1 AND created_at > ?2').bind(row.user_id, day).first<{ n: number }>())?.n ?? 0;
      if (n >= MAX_REQUESTS_PER_DAY) return reply(env, row, `That is ${MAX_REQUESTS_PER_DAY} runs in a day. Try again later.`);
      const waiting = (await env.DB.prepare('SELECT COUNT(*) AS n FROM agent_requests WHERE user_id = ?1 AND taken_at IS NULL').bind(row.user_id).first<{ n: number }>())?.n ?? 0;
      if (waiting >= 3) return reply(env, row, 'Three requests are already waiting. The assistant will pick them up on its next check.');
      await env.DB.prepare('INSERT INTO agent_requests (user_id, text) VALUES (?1, ?2)').bind(row.user_id, cmd![2].trim().slice(0, 300)).run();
      return reply(env, row, 'Queued. The assistant checks for requests every hour and will run the search and report here.');
    }
    if (name === 'status') {
      const w = await env.DB.prepare('SELECT COUNT(*) AS n FROM agent_requests WHERE user_id = ?1 AND taken_at IS NULL').bind(row.user_id).first<{ n: number }>();
      const last = await env.DB.prepare('SELECT taken_at FROM agent_requests WHERE user_id = ?1 AND taken_at IS NOT NULL ORDER BY id DESC LIMIT 1').bind(row.user_id).first<{ taken_at: number }>();
      return reply(env, row, `Waiting: ${w?.n ?? 0}.` + (last ? ` Last request picked up: ${new Date(last.taken_at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC.` : ' Nothing picked up yet.'));
    }
    if (name === 'start' || name === 'help' || !cmd) return reply(env, row, HELP);
  } catch { /* a bad update must not make Telegram retry forever */ }
}

/** The oldest request nobody has taken, marked taken; null when there is none. */
export async function takeRequest(env: Env, userId: string): Promise<{ text: string; waitingMore: number } | null> {
  try {
    const r = await env.DB.prepare('SELECT id, text FROM agent_requests WHERE user_id = ?1 AND taken_at IS NULL ORDER BY id LIMIT 1').bind(userId).first<{ id: number; text: string }>();
    if (!r) return null;
    const took = await env.DB.prepare('UPDATE agent_requests SET taken_at = unixepoch() WHERE id = ?1 AND taken_at IS NULL').bind(r.id).run();
    if (!took.meta || took.meta.changes !== 1) return null;
    const more = (await env.DB.prepare('SELECT COUNT(*) AS n FROM agent_requests WHERE user_id = ?1 AND taken_at IS NULL').bind(userId).first<{ n: number }>())?.n ?? 0;
    return { text: r.text, waitingMore: more };
  } catch { return null; }
}
