/**
 * Your own Telegram bot for messages from your assistant. You make the bot in @BotFather, paste its token in Vane (Agents tab),
 * press Start in the bot, and from then on the MCP tool vane_notify_me (and "Send a test") write to you, and only to you.
 * The token is encrypted like channel credentials and is never sent back to the page. At most DAILY_CAP messages a day.
 */
import type { Env } from '../../../types';
import { encryptToken, decryptToken } from './crypto';
import { callJson } from './httpcall';
import { addWatch, listWatches, MAX_WATCHES, parseWatch, removeWatch, watchLine } from './replywatch';

export const TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,60}$/;
export const DAILY_CAP = 120;
export const MAX_TEXT = 3800;
const API = 'https://api.telegram.org/bot';

export interface NotifierInfo { botName: string; sentToday: number; createdAt: number; hours: number[]; tz: string }
interface Row { token_enc: string; chat_id: string; bot_name: string; day: string; sent: number; created_at: number }

export const DEFAULT_HOURS = [8, 13, 19];
export const DEFAULT_TZ = 'Europe/Kyiv';
export const MIN_HOUR = 7;   // the assistant checks every hour from 07:41 to 23:41 (the scheduled task's cron)
export const MAX_HOUR = 23;
export const MAX_RUNS = 8;

/** "8,13,19" → [8, 13, 19]; anything unusable falls back to the default */
export function parseHours(s: string): number[] {
  const h = [...new Set(String(s).split(',').map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x >= MIN_HOUR && x <= MAX_HOUR))].sort((a, b) => a - b);
  return h.length ? h.slice(0, MAX_RUNS) : DEFAULT_HOURS;
}
/** the hours a person typed ("9 14 20", "9, 14, 20", [9, 14]) → a clean list, or an error text */
export function cleanHours(input: unknown): { ok: true; hours: number[] } | { ok: false; error: string } {
  const raw = Array.isArray(input) ? input.map(String) : typeof input === 'string' ? input.split(/[\s,;]+/).filter(Boolean) : [];
  const nums = raw.map((x) => Number(x.replace(/:00$/, '')));
  if (!nums.length) return { ok: false, error: `Give the hours you want, for example 9 14 20 (from ${MIN_HOUR} to ${MAX_HOUR}).` };
  if (nums.some((x) => !Number.isInteger(x) || x < MIN_HOUR || x > MAX_HOUR)) return { ok: false, error: `Hours are whole numbers from ${MIN_HOUR} to ${MAX_HOUR}, for example 9 14 20.` };
  const hours = [...new Set(nums)].sort((a, b) => a - b);
  if (hours.length > MAX_RUNS) return { ok: false, error: `At most ${MAX_RUNS} runs a day.` };
  return { ok: true, hours };
}
export async function setHours(env: Env, userId: string, hours: number[]): Promise<boolean> {
  try {
    const r = await env.DB.prepare('UPDATE notifier_bots SET run_hours = ?1 WHERE user_id = ?2').bind(hours.join(','), userId).run();
    return !!r.meta && r.meta.changes === 1;
  } catch { return false; }
}
/** The hour on the clock in `tz` right now, as { date: "2026-12-11", hour: 13 }. */
export function localSlot(tz: string, now = new Date()): { date: string; hour: number } {
  let p: Intl.DateTimeFormatPart[];
  try { p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now); }
  catch { return localSlot(DEFAULT_TZ, now); }
  const g = (t: string): string => p.find((x) => x.type === t)?.value ?? '';
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) };
}
/** Is one of the person's chosen hours on the clock now, and has it not run yet? Marks it taken. index/total place it in the day's list. */
export async function takeScheduledRun(env: Env, userId: string, now = new Date()): Promise<{ index: number; total: number; hour: number } | null> {
  try {
    const r = await env.DB.prepare('SELECT run_hours, run_tz, last_slot FROM notifier_bots WHERE user_id = ?1').bind(userId).first<{ run_hours: string; run_tz: string; last_slot: string }>();
    if (!r) return null;
    const hours = parseHours(r.run_hours), { date, hour } = localSlot(r.run_tz, now), slot = `${date} ${hour}`;
    const i = hours.indexOf(hour);
    if (i < 0 || r.last_slot === slot) return null;
    const took = await env.DB.prepare('UPDATE notifier_bots SET last_slot = ?1 WHERE user_id = ?2 AND last_slot != ?1').bind(slot, userId).run();
    return took.meta && took.meta.changes === 1 ? { index: i + 1, total: hours.length, hour } : null;
  } catch { return null; }
}

const today = (): string => new Date().toISOString().slice(0, 10);

export async function getNotifier(env: Env, userId: string): Promise<NotifierInfo | null> {
  try {
    const r = await env.DB.prepare('SELECT bot_name, day, sent, created_at, run_hours, run_tz FROM notifier_bots WHERE user_id = ?1').bind(userId).first<Pick<Row, 'bot_name' | 'day' | 'sent' | 'created_at'> & { run_hours: string; run_tz: string }>();
    return r ? { botName: r.bot_name, sentToday: r.day === today() ? r.sent : 0, createdAt: r.created_at, hours: parseHours(r.run_hours), tz: r.run_tz } : null;
  } catch {
    try {   // 0048 not applied yet: the rest still works
      const r = await env.DB.prepare('SELECT bot_name, day, sent, created_at FROM notifier_bots WHERE user_id = ?1').bind(userId).first<Pick<Row, 'bot_name' | 'day' | 'sent' | 'created_at'>>();
      return r ? { botName: r.bot_name, sentToday: r.day === today() ? r.sent : 0, createdAt: r.created_at, hours: DEFAULT_HOURS, tz: DEFAULT_TZ } : null;
    } catch { return null; }   // not migrated yet
  }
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
    await tgCall(token, 'setMyCommands', { commands: [{ command: 'run', description: 'Run the growth search now (add a focus after it)' }, { command: 'times', description: 'Show or set the hours of the daily runs, e.g. /times 9 14 20' }, { command: 'watch', description: 'Tell me when someone replies to you, e.g. /watch bsky you.bsky.social' }, { command: 'unwatch', description: 'Stop watching an account' }, { command: 'status', description: 'What is waiting' }, { command: 'help', description: 'What this bot does' }] });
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

/** one message to the person's own bot chat; counted against the daily cap before it is sent.
 *  Plain text by default. Text with ```fenced``` blocks is sent as HTML: each block becomes a <pre> that Telegram copies with one tap. */
export async function notify(env: Env, userId: string, text: string): Promise<Sent> {
  if (!text.includes('```')) return send(env, userId, { text: text.slice(0, MAX_TEXT) });
  const parts = text.slice(0, MAX_TEXT).split('```');
  const html = parts.map((p, i) => (i % 2 ? `<pre>${escHtml(p.replace(/^[a-z]*\n/, '').trim())}</pre>` : escHtml(p))).join('');
  return send(env, userId, { text: html, parse_mode: 'HTML' });
}

export const escHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export type LeadKind = 'lead' | 'conversation' | 'launch' | 'listing' | 'weak';
export interface Lead { kind: LeadKind; title: string; url: string; who?: string; why?: string; reply?: string }
const KIND: Record<LeadKind, string> = { lead: '🔥 ЛИД', conversation: '💬 РАЗГОВОР', launch: '🚀 ЗАПУСК', listing: '📋 КАТАЛОГ', weak: '· слабый' };
export const MAX_LEADS = 10;

/** a lead as one Telegram message: what it is, who, why, the reply in a tap-to-copy block, and an "Open" button */
export function leadMessage(l: Lead): { text: string; parse_mode: 'HTML'; reply_markup?: unknown } {
  const head = `<b>${KIND[l.kind] ?? KIND.weak}</b> · ${escHtml(l.title.slice(0, 200))}`;
  const lines = [head];
  if (l.who) lines.push(`👤 ${escHtml(l.who.slice(0, 200))}`);
  if (l.why) lines.push(`<i>${escHtml(l.why.slice(0, 400))}</i>`);
  lines.push(escHtml(l.url));
  if (l.reply) lines.push('', 'Ответ (нажми, чтобы скопировать):', `<pre>${escHtml(l.reply.slice(0, 2500))}</pre>`);
  const ok = /^https?:\/\//i.test(l.url);
  return { text: lines.join('\n').slice(0, MAX_TEXT), parse_mode: 'HTML', ...(ok ? { reply_markup: { inline_keyboard: [[{ text: 'Открыть ↗', url: l.url }]] } } : {}) };
}

/** checks what an assistant sent: a list of 1..MAX_LEADS leads with a kind, a title and an http(s) address */
export function cleanLeads(input: unknown): { ok: true; leads: Lead[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || !input.length) return { ok: false, error: 'Give "items": a list of 1 to ' + MAX_LEADS + ' leads.' };
  if (input.length > MAX_LEADS) return { ok: false, error: `At most ${MAX_LEADS} leads per call.` };
  const leads: Lead[] = [];
  for (const x of input) {
    const o = (x ?? {}) as Record<string, unknown>;
    const str = (k: string): string => (typeof o[k] === 'string' ? (o[k] as string).trim() : '');
    const kind = (str('kind') || 'weak') as LeadKind;
    if (!(kind in KIND)) return { ok: false, error: `Unknown kind "${kind}". Use lead, conversation, launch, listing or weak.` };
    if (!str('title') || !/^https?:\/\/\S+$/i.test(str('url'))) return { ok: false, error: 'Every lead needs a "title" and an http(s) "url".' };
    leads.push({ kind, title: str('title'), url: str('url'), who: str('who') || undefined, why: str('why') || undefined, reply: str('reply') || undefined });
  }
  return { ok: true, leads };
}

/** an optional intro line, then one message per lead. Returns how many went out and why it stopped, if it did. */
export async function sendLeads(env: Env, userId: string, leads: Lead[], intro = ''): Promise<{ sent: number; stopped: Sent | null }> {
  let sent = 0;
  if (intro.trim()) { const r = await send(env, userId, { text: intro.trim().slice(0, MAX_TEXT) }); if (r !== 'ok') return { sent, stopped: r }; }
  for (const l of leads) {
    const r = await send(env, userId, leadMessage(l));
    if (r !== 'ok') return { sent, stopped: r };
    sent++;
  }
  return { sent, stopped: null };
}

/** a prepared Telegram message (text, parse_mode, reply_markup…) to the owner's chat, counted against the daily cap */
export const sendRaw = (env: Env, userId: string, payload: Record<string, unknown>): Promise<Sent> => send(env, userId, payload);

async function send(env: Env, userId: string, payload: Record<string, unknown>): Promise<Sent> {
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
    const r = await tgCall(token, 'sendMessage', { chat_id: row.chat_id, disable_web_page_preview: true, ...payload });
    return r.ok ? 'ok' : 'fail';
  } catch { return 'fail'; }
}

// ───────────────────────── "Run now" from the bot ─────────────────────────
export const MAX_REQUESTS_PER_DAY = 10;
const HELP = 'Commands:\n/run — run the growth search now (the assistant picks it up on its next check, within the hour)\n/run <focus> — the same with a focus, e.g. /run only Reddit and Hacker News\n/times — show the hours the assistant runs by itself; /times 9 14 20 sets them (hours 7 to 23)\n/watch bsky you.bsky.social · /watch mastodon @you@mastodon.social · /watch hn you · /watch devto you · /watch gh you — tells you here when someone replies to your posts or comments there (checked every 10 minutes); /watch alone lists them, /unwatch <network> <handle> stops\n/status — what is waiting';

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
    if (name === 'times') {
      const arg = cmd![2].trim();
      const cur = await getNotifier(env, row.user_id);
      if (!arg) return reply(env, row, `The assistant runs by itself at ${(cur?.hours ?? DEFAULT_HOURS).map((h) => `${String(h).padStart(2, '0')}:41`).join(', ')} (${cur?.tz ?? DEFAULT_TZ}). Change it: /times 9 14 20`);
      const c = cleanHours(arg);
      if (!c.ok) return reply(env, row, c.error);
      if (!(await setHours(env, row.user_id, c.hours))) return reply(env, row, 'Could not save the hours. Apply migration 0048 (npm run db:migrate:agent-schedule).');
      return reply(env, row, `Done. The assistant will run by itself at ${c.hours.map((h) => `${String(h).padStart(2, '0')}:41`).join(', ')} (${cur?.tz ?? DEFAULT_TZ}).`);
    }
    if (name === 'watch' || name === 'unwatch') {
      const [net, ...rest] = cmd![2].trim().split(/\s+/);
      if (name === 'watch' && !net) {
        const ws = await listWatches(env, row.user_id);
        return reply(env, row, ws.length ? `Watching for replies (checked every 10 minutes):\n${ws.map(watchLine).join('\n')}\n\nAdd: /watch bsky you.bsky.social · Stop: /unwatch bsky you.bsky.social` : 'Nothing watched yet. Add the accounts you reply from:\n/watch bsky you.bsky.social\n/watch mastodon @you@mastodon.social\n/watch hn yourname\n/watch devto yourname\n/watch gh yourname');
      }
      const p = parseWatch(net ?? '', rest.join(' '));
      if (!p.ok) return reply(env, row, p.error);
      if (name === 'unwatch') return reply(env, row, (await removeWatch(env, row.user_id, p.net, p.handle)) ? `Stopped: ${watchLine(p)}.` : `Not watched: ${watchLine(p)}.`);
      const r = await addWatch(env, row.user_id, p.net, p.handle);
      if (r === 'full') return reply(env, row, `At most ${MAX_WATCHES} accounts. Remove one first with /unwatch.`);
      if (r === 'fail') return reply(env, row, 'Could not save. Apply migration 0049 (npm run db:migrate:reply-watch).');
      return reply(env, row, `Watching ${watchLine(p)}. From now on new replies to your posts and comments there come here within about 10 minutes (older ones are skipped).`);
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
