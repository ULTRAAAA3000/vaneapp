/**
 * Replies to you: your own Telegram bot (lib/notifier.ts) watches the accounts you name with /watch and writes to you when somebody
 * answers one of your recent posts or comments there. Only public, read-only endpoints are used, no sign-in:
 *   Bluesky   public.api.bsky.app   getAuthorFeed → getPostThread of your posts that have replies
 *   Mastodon  <instance>/api/v1     accounts/lookup → accounts/:id/statuses → statuses/:id/context
 *   Hacker News  hacker-news.firebaseio.com  user → your newest items → their direct replies (kids)
 *   dev.to    dev.to/api            your articles → their comments
 *   GitHub    api.github.com        issues and pull requests you are involved in → comments after yours, or that @mention you (every 30 minutes)
 * The first check of a new watch only remembers what is already there (primed), so old replies do not flood in.
 * The cron (worker/src/index.ts) calls runReplyWatch every 10 minutes; each call handles the watches checked longest ago.
 */
import type { Env } from '../../../types';
import { callJson } from './httpcall';
import { escHtml, sendRaw } from './notifier';
import { storeWatched } from './inbox';

export const NETS = ['bluesky', 'mastodon', 'hn', 'devto', 'github'] as const;
export type Net = (typeof NETS)[number];
export const MAX_WATCHES = 8;
const LOOKBACK = 14 * 86400;
const PER_WATCH_ITEMS = 10;
const PER_RUN_WATCHES = 6;
const PER_WATCH_ALERTS = 8;

export interface Reply { key: string; who: string; text: string; url: string; on: string }

const NET_NAME: Record<Net, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon', hn: 'Hacker News', devto: 'dev.to', github: 'GitHub' };
const ALIASES: Record<string, Net> = { bluesky: 'bluesky', bsky: 'bluesky', mastodon: 'mastodon', masto: 'mastodon', hn: 'hn', hackernews: 'hn', devto: 'devto', 'dev.to': 'devto', gh: 'github', github: 'github' };

/** "/watch bsky anna.bsky.social" → { net, handle }; null with a reason when it does not parse */
export function parseWatch(netRaw: string, handleRaw: string): { ok: true; net: Net; handle: string } | { ok: false; error: string } {
  const net = ALIASES[netRaw.toLowerCase()];
  if (!net) return { ok: false, error: 'Networks: bsky, mastodon, hn, devto, gh. Example: /watch bsky anna.bsky.social' };
  let h = handleRaw.trim().replace(/^https?:\/\//, '');
  if (net === 'bluesky') { h = h.replace(/^bsky\.app\/profile\//, '').replace(/^@/, '').toLowerCase(); if (!/^[a-z0-9.-]{3,253}$/.test(h) || !h.includes('.')) return { ok: false, error: 'A Bluesky handle looks like anna.bsky.social.' }; }
  if (net === 'mastodon') {
    const m = /^@?([A-Za-z0-9_]{1,64})@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(h) ?? /^([a-z0-9.-]+\.[a-z]{2,})\/@([A-Za-z0-9_]{1,64})\/?$/i.exec(h);
    if (!m) return { ok: false, error: 'A Mastodon account looks like @anna@mastodon.social.' };
    h = m[0].includes('/@') ? `${m[2]}@${m[1].toLowerCase()}` : `${m[1]}@${m[2].toLowerCase()}`;
  }
  if (net === 'hn') { h = h.replace(/^news\.ycombinator\.com\/user\?id=/, ''); if (!/^[A-Za-z0-9_-]{2,15}$/.test(h)) return { ok: false, error: 'A Hacker News username, e.g. /watch hn anna' }; }
  if (net === 'devto') { h = h.replace(/^dev\.to\//, '').replace(/^@/, '').replace(/\/$/, ''); if (!/^[A-Za-z0-9_]{1,40}$/.test(h)) return { ok: false, error: 'A dev.to username, e.g. /watch devto anna' }; }
  if (net === 'github') { h = h.replace(/^github\.com\//, '').replace(/^@/, '').replace(/\/$/, ''); if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(h)) return { ok: false, error: 'A GitHub username, e.g. /watch gh anna' }; }
  return { ok: true, net, handle: h };
}

export async function addWatch(env: Env, userId: string, net: Net, handle: string): Promise<'ok' | 'full' | 'fail'> {
  try {
    const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM reply_watch WHERE user_id = ?1').bind(userId).first<{ n: number }>())?.n ?? 0;
    if (n >= MAX_WATCHES) return 'full';
    await env.DB.prepare('INSERT OR IGNORE INTO reply_watch (user_id, network, handle) VALUES (?1, ?2, ?3)').bind(userId, net, handle).run();
    return 'ok';
  } catch { return 'fail'; }
}
export async function removeWatch(env: Env, userId: string, net: Net, handle: string): Promise<boolean> {
  try { const r = await env.DB.prepare('DELETE FROM reply_watch WHERE user_id = ?1 AND network = ?2 AND handle = ?3').bind(userId, net, handle).run(); return !!r.meta && r.meta.changes > 0; } catch { return false; }
}
export async function listWatches(env: Env, userId: string): Promise<{ net: Net; handle: string }[]> {
  try { return ((await env.DB.prepare('SELECT network AS net, handle FROM reply_watch WHERE user_id = ?1 ORDER BY network, handle').bind(userId).all<{ net: Net; handle: string }>()).results ?? []); } catch { return []; }
}
export const watchLine = (w: { net: Net; handle: string }): string => `${NET_NAME[w.net]}: ${w.net === 'mastodon' ? '@' : ''}${w.handle}`;

// ───────────────────────── reading the networks ─────────────────────────
const clip = (s: string, n = 400): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const stripHtml = (s: string): string => s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const since = (now: number): number => now - LOOKBACK;
type Seen = (key: string) => boolean;

async function bluesky(handle: string, now: number, seen: Seen): Promise<Reply[]> {
  const B = 'https://public.api.bsky.app/xrpc/';
  const feed = await callJson<{ feed?: { post?: { uri: string; author?: { handle?: string }; replyCount?: number; indexedAt?: string; record?: { text?: string } } }[] }>(`${B}app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=40&filter=posts_with_replies`);
  if (!feed.ok) return [];
  const mine = (feed.data.feed ?? []).map((f) => f.post).filter((p): p is NonNullable<typeof p> => !!p && p.author?.handle === handle && (p.replyCount ?? 0) > 0 && Date.parse(p.indexedAt ?? '') / 1000 > since(now)).slice(0, PER_WATCH_ITEMS);
  const out: Reply[] = [];
  for (const p of mine) {
    const t = await callJson<{ thread?: { replies?: { post?: { uri: string; author?: { handle?: string }; record?: { text?: string } } }[] } }>(`${B}app.bsky.feed.getPostThread?uri=${encodeURIComponent(p.uri)}&depth=1&parentHeight=0`);
    if (!t.ok) continue;
    for (const r of t.data.thread?.replies ?? []) {
      const q = r.post;
      if (!q || !q.author?.handle || q.author.handle === handle || seen(`bsky:${q.uri}`)) continue;
      out.push({ key: `bsky:${q.uri}`, who: '@' + q.author.handle, text: clip(q.record?.text ?? ''), url: `https://bsky.app/profile/${q.author.handle}/post/${q.uri.split('/').pop()}`, on: clip(p.record?.text ?? '', 120) });
    }
  }
  return out;
}

async function mastodon(handle: string, now: number, seen: Seen): Promise<Reply[]> {
  const [user, host] = handle.split('@');
  const A = `https://${host}/api/v1/`;
  const acc = await callJson<{ id?: string }>(`${A}accounts/lookup?acct=${encodeURIComponent(user)}`);
  if (!acc.ok || !acc.data.id) return [];
  const st = await callJson<{ id: string; created_at: string; replies_count?: number; content?: string }[]>(`${A}accounts/${acc.data.id}/statuses?limit=40`);
  if (!st.ok || !Array.isArray(st.data)) return [];
  const mine = st.data.filter((s) => (s.replies_count ?? 0) > 0 && Date.parse(s.created_at) / 1000 > since(now)).slice(0, PER_WATCH_ITEMS);
  const out: Reply[] = [];
  for (const s of mine) {
    const c = await callJson<{ descendants?: { uri: string; url?: string; in_reply_to_id?: string; content?: string; account?: { id?: string; acct?: string } }[] }>(`${A}statuses/${s.id}/context`);
    if (!c.ok) continue;
    for (const d of c.data.descendants ?? []) {
      if (d.in_reply_to_id !== s.id || d.account?.id === acc.data.id || seen(`masto:${d.uri}`)) continue;
      out.push({ key: `masto:${d.uri}`, who: '@' + (d.account?.acct ?? '?'), text: clip(stripHtml(d.content ?? '')), url: d.url ?? d.uri, on: clip(stripHtml(s.content ?? ''), 120) });
    }
  }
  return out;
}

async function hn(handle: string, now: number, seen: Seen): Promise<Reply[]> {
  const F = 'https://hacker-news.firebaseio.com/v0/';
  const u = await callJson<{ submitted?: number[] }>(`${F}user/${encodeURIComponent(handle)}.json`);
  if (!u.ok || !u.data) return [];
  const out: Reply[] = [];
  for (const id of (u.data.submitted ?? []).slice(0, PER_WATCH_ITEMS)) {
    const it = await callJson<{ time?: number; kids?: number[]; text?: string; title?: string; deleted?: boolean }>(`${F}item/${id}.json`);
    if (!it.ok || !it.data || it.data.deleted || (it.data.time ?? 0) < since(now)) continue;
    for (const k of (it.data.kids ?? []).filter((k) => !seen(`hn:${k}`)).slice(0, 5)) {
      const r = await callJson<{ by?: string; text?: string; deleted?: boolean; dead?: boolean }>(`${F}item/${k}.json`);
      if (!r.ok || !r.data || r.data.deleted || r.data.dead || r.data.by === handle) continue;
      out.push({ key: `hn:${k}`, who: r.data.by ?? '?', text: clip(stripHtml(r.data.text ?? '')), url: `https://news.ycombinator.com/item?id=${k}`, on: clip(it.data.title ?? stripHtml(it.data.text ?? ''), 120) });
    }
  }
  return out;
}

interface DevComment { id_code: string; body_html?: string; created_at?: string; user?: { username?: string }; children?: DevComment[] }
async function devto(handle: string, now: number, seen: Seen): Promise<Reply[]> {
  const arts = await callJson<{ id: number; title?: string; comments_count?: number; published_at?: string }[]>(`https://dev.to/api/articles?username=${encodeURIComponent(handle)}&per_page=${PER_WATCH_ITEMS}`);
  if (!arts.ok || !Array.isArray(arts.data)) return [];
  const out: Reply[] = [];
  for (const a of arts.data.filter((a) => (a.comments_count ?? 0) > 0)) {
    const c = await callJson<DevComment[]>(`https://dev.to/api/comments?a_id=${a.id}`);
    if (!c.ok || !Array.isArray(c.data)) continue;
    const walk = (list: DevComment[], parentMine: boolean, top: boolean): void => {
      for (const x of list) {
        const mine = x.user?.username === handle;
        const fresh = Date.parse(x.created_at ?? '') / 1000 > since(now);
        if (!mine && fresh && (top || parentMine) && !seen(`devto:${x.id_code}`)) out.push({ key: `devto:${x.id_code}`, who: '@' + (x.user?.username ?? '?'), text: clip(stripHtml(x.body_html ?? '')), url: `https://dev.to/${x.user?.username ?? handle}/comment/${x.id_code}`, on: clip(a.title ?? '', 120) });
        walk(x.children ?? [], mine, false);
      }
    };
    walk(c.data, true, true);
  }
  return out;
}

// GitHub without a token: one search for issues and pull requests you are involved in (author, commenter, mentioned), then their
// comments. Unauthenticated limits are low, so a GitHub watch is read every 30 minutes and at most 5 threads each time.
interface GhIssue { title?: string; html_url?: string; comments_url?: string; comments?: number; user?: { login?: string } }
interface GhComment { id: number; html_url?: string; body?: string; created_at?: string; user?: { login?: string; type?: string } }
async function github(handle: string, now: number, seen: Seen): Promise<Reply[]> {
  const H = { 'User-Agent': 'vane-reply-watch', Accept: 'application/vnd.github+json' };
  const day = new Date((now - LOOKBACK) * 1000).toISOString().slice(0, 10);
  const q = await callJson<{ items?: GhIssue[] }>(`https://api.github.com/search/issues?q=involves:${encodeURIComponent(handle)}+updated:>${day}&sort=updated&order=desc&per_page=10`, { headers: H });
  if (!q.ok) return [];
  const me = handle.toLowerCase();
  const out: Reply[] = [];
  for (const it of (q.data.items ?? []).filter((i) => (i.comments ?? 0) > 0 && i.comments_url).slice(0, 5)) {
    const c = await callJson<GhComment[]>(`${it.comments_url}?per_page=100&since=${new Date((now - LOOKBACK) * 1000).toISOString()}`, { headers: H });
    if (!c.ok || !Array.isArray(c.data)) continue;
    const author = it.user?.login?.toLowerCase() === me;
    let joined = author;   // replies count from the moment you took part in the thread
    for (const x of c.data) {
      const who = x.user?.login ?? '?';
      if (who.toLowerCase() === me) { joined = true; continue; }
      const mention = new RegExp(`@${handle}\\b`, 'i').test(x.body ?? '');
      if ((!joined && !mention) || x.user?.type === 'Bot' || seen(`gh:${x.id}`)) continue;
      out.push({ key: `gh:${x.id}`, who: '@' + who, text: clip(x.body ?? ''), url: x.html_url ?? it.html_url ?? '', on: clip(it.title ?? '', 120) });
    }
  }
  return out;
}

const READERS: Record<Net, (handle: string, now: number, seen: Seen) => Promise<Reply[]>> = { bluesky, mastodon, hn, devto, github };

export function replyMessage(net: Net, r: Reply): { text: string; parse_mode: 'HTML'; reply_markup: unknown } {
  const text = [`💬 <b>Новый ответ · ${NET_NAME[net]}</b>`, `<b>${escHtml(r.who)}</b>: ${escHtml(r.text || '(без текста)')}`, r.on ? `<i>на твоё: «${escHtml(r.on)}»</i>` : ''].filter(Boolean).join('\n');
  return { text, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Открыть и ответить ↗', url: r.url }]] } };
}

/** one cron tick: the watches checked longest ago, new replies → the owner's bot. Never throws. Returns how many alerts went out. */
export async function runReplyWatch(env: Env, now = Math.floor(Date.now() / 1000)): Promise<number> {
  let sent = 0;
  let rows: { user_id: string; network: Net; handle: string; primed: number }[] = [];
  try {
    rows = (await env.DB.prepare(
      `SELECT w.user_id, w.network, w.handle, w.primed FROM reply_watch w JOIN notifier_bots b ON b.user_id = w.user_id
       WHERE w.checked_at < CASE WHEN w.network = 'github' THEN ?3 ELSE ?1 END ORDER BY w.checked_at LIMIT ?2`,
    ).bind(now - 540, PER_RUN_WATCHES, now - 1740).all<{ user_id: string; network: Net; handle: string; primed: number }>()).results ?? [];
  } catch { return 0; }   // not migrated yet
  for (const w of rows) {
    try {
      await env.DB.prepare('UPDATE reply_watch SET checked_at = ?1 WHERE user_id = ?2 AND network = ?3 AND handle = ?4').bind(now, w.user_id, w.network, w.handle).run();
      const known = new Set(((await env.DB.prepare('SELECT key FROM reply_seen WHERE user_id = ?1').bind(w.user_id).all<{ key: string }>()).results ?? []).map((x) => x.key));
      const read = READERS[w.network];
      if (!read) continue;
      const found = await read(w.handle, now, (k) => known.has(k));
      const fresh = found.filter((r, i) => found.findIndex((x) => x.key === r.key) === i);
      for (const r of fresh) { await env.DB.prepare('INSERT OR IGNORE INTO reply_seen (user_id, key, seen_at) VALUES (?1, ?2, ?3)').bind(w.user_id, r.key, now).run(); await storeWatched(env, w.user_id, w.network, r, now); }
      if (!w.primed) { await env.DB.prepare('UPDATE reply_watch SET primed = 1 WHERE user_id = ?1 AND network = ?2 AND handle = ?3').bind(w.user_id, w.network, w.handle).run(); continue; }
      for (const r of fresh.slice(0, PER_WATCH_ALERTS)) { if ((await sendRaw(env, w.user_id, replyMessage(w.network, r))) === 'ok') sent++; }
    } catch { /* one watch failing never stops the others */ }
  }
  try { await env.DB.prepare('DELETE FROM reply_seen WHERE seen_at < ?1').bind(now - 60 * 86400).run(); } catch { /* tidy-up only */ }
  return sent;
}
