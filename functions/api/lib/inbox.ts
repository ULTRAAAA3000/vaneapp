/**
 * Inbox: what people said to you on your connected channels, in one list you answer from.
 *   Bluesky   your channel's app password opens a session (kept encrypted until it expires); listNotifications gives replies, mentions
 *             and quotes; the answer is a post with a reply reference.
 *   Mastodon  replies to your recent statuses (public context of each, read on your own instance); the answer is a status with
 *             in_reply_to_id, sent with the channel's write token.
 *   Threads, Instagram, Facebook Pages, Reddit, Dev.to, Hashnode   the comments under your newest posts (lib/inboxnets.ts)
 *   Watched   accounts your Telegram bot watches with /watch (lib/replywatch.ts) also land here, read-only ("Open" to answer there).
 * Only people who opened Inbox are synced (inbox_users), by the cron every 10 minutes or by "Refresh". The first sync of a channel fills
 * the list quietly; later new items also go to the person's own Telegram bot, if one is connected.
 */
import type { Env } from '../../../types';
import { callJson } from './httpcall';
import { decryptToken, encryptToken } from './crypto';
import { loadBlueskyCreds, openBlueskySession, buildFacets, BLUESKY_TEXT_LIMIT } from '../channels/bluesky';
import { loadMastodonCreds, MASTODON_TEXT_LIMIT, sendMastodonReply } from '../channels/mastodon';
import { escHtml, sendRaw } from './notifier';
import { NET_INFO, OTHER_NETWORKS, replyNet, syncNet } from './inboxnets';
import { alertFor, alertUser } from './inboxbot';

/** networks held back from Inbox for now (not shown, not read, not replied to); take a name out of this list to bring it back */
export const HIDDEN_NETWORKS = ['threads'];
export const NETWORKS = ['bluesky', 'mastodon', ...OTHER_NETWORKS].filter((n) => !HIDDEN_NETWORKS.includes(n));
const NOT_HIDDEN = ` AND network NOT IN (${HIDDEN_NETWORKS.map((n) => `'${n}'`).join(',')})`;
const NETWORK_SQL = NETWORKS.map((n) => `'${n}'`).join(', ');
export const networkName = (n: string): string => (n === 'bluesky' ? 'Bluesky' : n === 'mastodon' ? 'Mastodon' : NET_INFO[n]?.name ?? n);
const LOOKBACK = 14 * 86400;
const SESSION_TTL = 90 * 60;            // Bluesky access tokens live about two hours; renew a little early
export const SYNC_EVERY = 9 * 60;       // the cron runs every 10 minutes; Refresh may sync sooner, but not more than once a minute
const PER_RUN_USERS = 8;
const B = 'https://bsky.social/xrpc/';
const BIG = 1_500_000;                  // notification and status lists are far bigger than the 64 KB default of callJson

export interface InboxItem {
  id: string; channelId: string | null; network: string; kind: string; author: string; authorName: string; avatar: string;
  text: string; url: string; onText: string; canReply: boolean; status: 'open' | 'done'; repliedAt: number | null; replyText: string; createdAt: number;
}
interface Row {
  id: string; channel_id: string | null; network: string; kind: string; author: string; author_name: string; avatar: string; text: string; url: string;
  on_text: string; reply_ref: string; status: 'open' | 'done'; replied_at: number | null; reply_text: string; created_at: number;
}
const toItem = (r: Row): InboxItem => ({
  id: r.id, channelId: r.channel_id, network: r.network, kind: r.kind, author: r.author, authorName: r.author_name, avatar: r.avatar, text: r.text, url: r.url,
  onText: r.on_text, canReply: !!r.channel_id && !!r.reply_ref, status: r.status, repliedAt: r.replied_at, replyText: r.reply_text, createdAt: r.created_at,
});
const now = (): number => Math.floor(Date.now() / 1000);
const clip = (s: string, n: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const stripHtml = (s: string): string => s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

// ───────────────────────── list and state ─────────────────────────
/** `only`: the channel ids of a group; items of other channels (and the watched ones, which have no channel) are left out */
const inList = (only: string[] | null, from: number): { sql: string; args: string[] } =>
  only ? { sql: ` AND channel_id IN (${only.length ? only.map((_, i) => `?${from + i}`).join(',') : "''"})`, args: only } : { sql: '', args: [] };
export async function listInbox(env: Env, userId: string, status: 'open' | 'done' | 'all' = 'open', limit = 100, only: string[] | null = null): Promise<InboxItem[]> {
  const where = status === 'all' ? '' : ' AND status = ?2';
  const g = inList(only, status === 'all' ? 2 : 3);
  const q = env.DB.prepare(`SELECT id, channel_id, network, kind, author, author_name, avatar, text, url, on_text, reply_ref, status, replied_at, reply_text, created_at
    FROM inbox_items WHERE user_id = ?1${where}${g.sql}${NOT_HIDDEN} ORDER BY created_at DESC LIMIT ${Math.min(200, Math.max(1, limit))}`);
  const { results } = await (status === 'all' ? q.bind(userId, ...g.args) : q.bind(userId, status, ...g.args)).all<Row>();
  return (results ?? []).map(toItem);
}
export async function counts(env: Env, userId: string, only: string[] | null = null): Promise<{ open: number; done: number }> {
  const g = inList(only, 2);
  const r = await env.DB.prepare(`SELECT SUM(status = 'open') AS o, SUM(status = 'done') AS d FROM inbox_items WHERE user_id = ?1${g.sql}${NOT_HIDDEN}`).bind(userId, ...g.args).first<{ o: number | null; d: number | null }>();
  return { open: r?.o ?? 0, done: r?.d ?? 0 };
}
export async function setStatus(env: Env, userId: string, ids: string[], status: 'open' | 'done'): Promise<number> {
  let n = 0;
  for (const id of ids.slice(0, 200)) {
    const r = await env.DB.prepare('UPDATE inbox_items SET status = ?1 WHERE id = ?2 AND user_id = ?3').bind(status, id, userId).run();
    n += r.meta?.changes ?? 0;
  }
  return n;
}
/** the person opened Inbox: from now on the cron keeps it fresh */
export async function markOpened(env: Env, userId: string): Promise<void> {
  await env.DB.prepare('INSERT INTO inbox_users (user_id) VALUES (?1) ON CONFLICT(user_id) DO NOTHING').bind(userId).run();
}

export interface NewItem { key: string; replyRef: string; kind: string; author: string; authorName: string; avatar: string; text: string; url: string; onText: string; createdAt: number; answered?: boolean }
/** stores items; returns the ids of the ones that were new */
export async function storeItems(env: Env, userId: string, channelId: string | null, network: string, items: NewItem[]): Promise<string[]> {
  const fresh: string[] = [];
  let bad: unknown = null, ok = 0;
  for (const it of items) {
    try {
      const id = crypto.randomUUID();
      const r = await env.DB.prepare(
        `INSERT OR IGNORE INTO inbox_items (id, user_id, channel_id, network, ext_key, kind, author, author_name, avatar, text, url, on_text, reply_ref, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
      ).bind(id, userId, channelId, network, it.key, it.kind, clip(it.author, 120), clip(it.authorName ?? '', 120), (it.avatar ?? '').slice(0, 500), (it.text ?? '').slice(0, 4000), (it.url ?? '').slice(0, 600), clip(it.onText ?? '', 300), it.replyRef ?? '', Number.isFinite(it.createdAt) ? it.createdAt : now()).run();
      ok++;
      if (it.answered) {
        // already answered on the network itself (from its own app): done, and never sent to the bot
        await env.DB.prepare(`UPDATE inbox_items SET status = 'done', replied_at = COALESCE(replied_at, ?1) WHERE user_id = ?2 AND ext_key = ?3 AND status = 'open'`).bind(now(), userId, it.key).run();
      } else if (r.meta?.changes) fresh.push(id);
    } catch (e) { bad = e; }   // one odd item must not hide the rest of the channel
  }
  if (bad && !ok) throw bad;   // nothing could be stored: say why instead of showing an empty list
  return fresh;
}

// ───────────────────────── Bluesky ─────────────────────────
interface BskySess { did: string; handle: string; jwt: string }
async function bskySession(env: Env, userId: string, channelId: string, credsEnc: string, refresh = false): Promise<BskySess | { error: string }> {
  if (!env.ENCRYPTION_KEY) return { error: 'This server cannot read channel sign-ins right now.' };
  const st = await env.DB.prepare('SELECT session_enc, session_exp FROM inbox_sync WHERE user_id = ?1 AND channel_id = ?2').bind(userId, channelId).first<{ session_enc: string; session_exp: number }>();
  if (!refresh && st?.session_enc && st.session_exp > now()) {
    try { return JSON.parse(await decryptToken(st.session_enc, env.ENCRYPTION_KEY)) as BskySess; } catch { /* open a new one */ }
  }
  const creds = await loadBlueskyCreds(credsEnc, env.ENCRYPTION_KEY);
  if (!creds) return { error: 'The Bluesky sign-in of this channel cannot be read. Connect the channel again.' };
  const s = await openBlueskySession(creds.identifier, creds.appPassword);
  if (!s.ok) return { error: s.error };
  const enc = await encryptToken(JSON.stringify(s.session), env.ENCRYPTION_KEY);
  await env.DB.prepare(`INSERT INTO inbox_sync (user_id, channel_id, session_enc, session_exp) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(user_id, channel_id) DO UPDATE SET session_enc = excluded.session_enc, session_exp = excluded.session_exp`).bind(userId, channelId, enc, now() + SESSION_TTL).run();
  return s.session;
}
const bskyUrl = (handle: string, uri: string): string => `https://bsky.app/profile/${handle}/post/${uri.split('/').pop()}`;
interface BskyNotif { uri: string; cid: string; reason: string; indexedAt: string; author: { did: string; handle: string; displayName?: string; avatar?: string }; record?: { text?: string; reply?: { root: { uri: string; cid: string }; parent: { uri: string; cid: string } } } }

async function syncBluesky(env: Env, userId: string, ch: { id: string; credentials: string }): Promise<{ items: number; fresh: string[]; error?: string }> {
  let s = await bskySession(env, userId, ch.id, ch.credentials);
  if ('error' in s) return { items: 0, fresh: [], error: s.error };
  const H = (jwt: string): Record<string, string> => ({ Authorization: `Bearer ${jwt}` });
  let r = await callJson<{ notifications?: BskyNotif[] }>(`${B}app.bsky.notification.listNotifications?limit=50`, { headers: H(s.jwt), maxBytes: BIG });
  if (!r.ok && (r.status === 400 || r.status === 401)) {   // the cached session expired early: open a new one once
    s = await bskySession(env, userId, ch.id, ch.credentials, true);
    if ('error' in s) return { items: 0, fresh: [], error: s.error };
    r = await callJson<{ notifications?: BskyNotif[] }>(`${B}app.bsky.notification.listNotifications?limit=50`, { headers: H(s.jwt), maxBytes: BIG });
  }
  if (!r.ok) return { items: 0, fresh: [], error: 'Bluesky did not answer. Inbox tries again in a few minutes.' };
  const me = s.did, since = now() - LOOKBACK;
  const list = (r.data?.notifications ?? []).filter((n) => ['reply', 'mention', 'quote'].includes(n.reason) && n.author?.did !== me && Date.parse(n.indexedAt) / 1000 > since);
  // the posts they answer, in one call, for the "on your post" line
  const parents = [...new Set(list.map((n) => n.record?.reply?.parent.uri).filter((u): u is string => !!u))].slice(0, 25);
  const texts: Record<string, string> = {};
  if (parents.length) {
    const p = await callJson<{ posts?: { uri: string; record?: { text?: string } }[] }>(`${B}app.bsky.feed.getPosts?${parents.map((u) => `uris=${encodeURIComponent(u)}`).join('&')}`, { headers: H(s.jwt), maxBytes: BIG });
    if (p.ok) for (const x of p.data.posts ?? []) texts[x.uri] = x.record?.text ?? '';
  }
  // what the person has already answered, from their own app: the posts their replies point at
  const answered = new Set<string>();
  const mineFeed = await callJson<{ feed?: { post?: { author?: { did?: string }; record?: { reply?: { parent?: { uri?: string } } } } }[] }>(`${B}app.bsky.feed.getAuthorFeed?${new URLSearchParams({ actor: me, filter: 'posts_with_replies', limit: '50' })}`, { headers: H(s.jwt), maxBytes: BIG });
  if (mineFeed.ok) for (const f of mineFeed.data?.feed ?? []) if (f.post?.author?.did === me && f.post.record?.reply?.parent?.uri) answered.add(f.post.record.reply.parent.uri);
  const items = list.map((n) => {
    const root = n.record?.reply?.root ?? { uri: n.uri, cid: n.cid };
    return {
      key: `bsky:${n.uri}`, kind: n.reason, author: '@' + n.author.handle, authorName: n.author.displayName ?? '', avatar: n.author.avatar ?? '',
      text: n.record?.text ?? '', url: bskyUrl(n.author.handle, n.uri), onText: n.record?.reply ? texts[n.record.reply.parent.uri] ?? '' : '',
      replyRef: JSON.stringify({ root, parent: { uri: n.uri, cid: n.cid } }), createdAt: Math.floor(Date.parse(n.indexedAt) / 1000), answered: answered.has(n.uri),
    };
  });
  return { items: items.length, fresh: await storeItems(env, userId, ch.id, 'bluesky', items) };
}

async function replyBluesky(env: Env, userId: string, ch: { id: string; credentials: string }, ref: string, text: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const s = await bskySession(env, userId, ch.id, ch.credentials);
  if ('error' in s) return { ok: false, error: s.error };
  const reply = JSON.parse(ref) as { root: { uri: string; cid: string }; parent: { uri: string; cid: string } };
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), reply, facets: buildFacets(text) };
  const r = await callJson<{ uri?: string }>(`${B}com.atproto.repo.createRecord`, { method: 'POST', headers: { Authorization: `Bearer ${s.jwt}` }, json: { repo: s.did, collection: 'app.bsky.feed.post', record } });
  if (!r.ok || !r.data.uri) return { ok: false, error: 'Bluesky did not take the reply. Try again in a moment.' };
  return { ok: true, url: bskyUrl(s.handle, r.data.uri) };
}

// ───────────────────────── Mastodon ─────────────────────────
interface MStatus { id: string; uri: string; url?: string; created_at: string; replies_count?: number; content?: string; in_reply_to_id?: string | null; account?: { id?: string; acct?: string; display_name?: string; avatar?: string } }
async function syncMastodon(env: Env, userId: string, ch: { id: string; credentials: string }): Promise<{ items: number; fresh: string[]; error?: string }> {
  const c = await loadMastodonCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return { items: 0, fresh: [], error: 'The Mastodon sign-in of this channel cannot be read. Connect the channel again.' };
  const A = `https://${c.instance}/api/v1/`, since = now() - LOOKBACK;
  const st = await callJson<MStatus[]>(`${A}accounts/${c.accountId}/statuses?limit=40`, { maxBytes: BIG });
  if (!st.ok || !Array.isArray(st.data)) return { items: 0, fresh: [], error: 'Mastodon did not answer. Inbox tries again in a few minutes.' };
  const mine = st.data.filter((x) => (x.replies_count ?? 0) > 0 && Date.parse(x.created_at) / 1000 > since).slice(0, 12);
  const items: NewItem[] = [];
  for (const s of mine) {
    const ctx = await callJson<{ descendants?: MStatus[] }>(`${A}statuses/${s.id}/context`, { maxBytes: BIG });
    if (!ctx.ok) continue;
    const mineIds = new Set((ctx.data.descendants ?? []).filter((x) => x.account?.id === c.accountId && x.in_reply_to_id).map((x) => x.in_reply_to_id as string));
    for (const d of ctx.data.descendants ?? []) {
      if (d.in_reply_to_id !== s.id || d.account?.id === c.accountId) continue;
      items.push({ key: `masto:${d.uri}`, kind: 'reply', author: '@' + (d.account?.acct ?? '?'), authorName: d.account?.display_name ?? '', avatar: d.account?.avatar ?? '', text: stripHtml(d.content ?? ''), url: d.url ?? d.uri, onText: stripHtml(s.content ?? ''), replyRef: JSON.stringify({ id: d.id, acct: d.account?.acct ?? '' }), createdAt: Math.floor(Date.parse(d.created_at) / 1000), answered: mineIds.has(d.id) });
    }
  }
  return { items: items.length, fresh: await storeItems(env, userId, ch.id, 'mastodon', items) };
}

async function replyMastodon(env: Env, ch: { credentials: string }, ref: string, text: string, key: string): Promise<{ ok: true; url: string } | { ok: false; error: string; gone?: boolean }> {
  const c = await loadMastodonCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return { ok: false, error: 'The Mastodon sign-in of this channel cannot be read. Connect the channel again.' };
  let r0: { id?: unknown; acct?: unknown };
  try { r0 = JSON.parse(ref) as { id?: unknown; acct?: unknown }; } catch { r0 = {}; }
  if (typeof r0.id !== 'string' || !r0.id) return { ok: false, error: 'This one cannot be answered from Vane: use Open.' };
  const acct = typeof r0.acct === 'string' ? r0.acct : '';
  const mention = acct && !new RegExp(`@${acct.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text) ? `@${acct} ` : '';
  if ([...(mention + text)].length > MASTODON_TEXT_LIMIT) return { ok: false, error: `Too long with the @${acct} mention: at most ${MASTODON_TEXT_LIMIT} characters.` };
  const r = await sendMastodonReply(c, mention + text, r0.id, key);
  if (!r.ok) return { ok: false, error: r.error, gone: r.gone };
  return { ok: true, url: r.url };
}

// ───────────────────────── sync and reply ─────────────────────────
/** a short, safe reason for a failed read: the error's name and the start of its message (ours or the database's, never a sign-in) */
const reason = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).replace(/[\u0000-\u001f]/g, ' ').slice(0, 140);

interface ChRow { id: string; type: string; name: string; credentials: string }
const channelsOf = async (env: Env, userId: string): Promise<ChRow[]> =>
  ((await env.DB.prepare(`SELECT id, type, name, credentials FROM channels WHERE user_id = ?1 AND is_active = 1 AND type IN (${NETWORK_SQL}) LIMIT 30`).bind(userId).all<ChRow>()).results ?? []);

export interface SyncReport { channels: { id: string; name: string; type: string; items: number; error?: string }[]; fresh: number }

/** reads every Bluesky and Mastodon channel of a person; `ping` sends the new ones to their Telegram bot (not on a channel's first sync) */
export async function syncUser(env: Env, userId: string, ping = true): Promise<SyncReport> {
  const out: SyncReport = { channels: [], fresh: 0 };
  for (const ch of await channelsOf(env, userId)) {
    const prev = await env.DB.prepare('SELECT primed FROM inbox_sync WHERE user_id = ?1 AND channel_id = ?2').bind(userId, ch.id).first<{ primed: number }>();
    let r: { items: number; fresh: string[]; error?: string };
    try {
      if (ch.type === 'bluesky') r = await syncBluesky(env, userId, ch);
      else if (ch.type === 'mastodon') r = await syncMastodon(env, userId, ch);
      else {
        const n = await syncNet(env, ch);
        r = { items: n.items.length, fresh: n.error ? [] : await storeItems(env, userId, ch.id, ch.type, n.items), ...(n.error ? { error: n.error } : {}) };
      }
    }
    catch (e) { r = { items: 0, fresh: [], error: `Could not read this channel right now (${reason(e)}).` }; }
    await env.DB.prepare(`INSERT INTO inbox_sync (user_id, channel_id, primed, synced_at, error) VALUES (?1, ?2, 1, ?3, ?4)
      ON CONFLICT(user_id, channel_id) DO UPDATE SET primed = 1, synced_at = excluded.synced_at, error = excluded.error`).bind(userId, ch.id, now(), r.error ?? '').run();
    out.channels.push({ id: ch.id, name: ch.name, type: ch.type, items: r.items, ...(r.error ? { error: r.error } : {}) });
    out.fresh += r.fresh.length;
    if (ping && prev?.primed && r.fresh.length) await pingBot(env, userId, r.fresh.slice(0, 6));
  }
  return out;
}

/** a new item goes to the person's own bot when they connected one, otherwise to the Vane Inbox bot chat they linked (if the alerts are on) */
async function pingBot(env: Env, userId: string, ids: string[]): Promise<void> {
  for (const id of ids) {
    const it = await env.DB.prepare('SELECT network, author, text, url, on_text FROM inbox_items WHERE id = ?1').bind(id).first<{ network: string; author: string; text: string; url: string; on_text: string }>();
    if (!it) continue;
    const own = alertFor(it, networkName(it.network), 'ru');
    const r = await sendRaw(env, userId, { text: own.text, parse_mode: 'HTML', ...(own.markup ? { reply_markup: own.markup } : {}) });
    if (r === 'limit') return;
    if (r !== 'not_set') continue;
    if (!(await alertUser(env, userId, it, networkName(it.network)))) return;
  }
}

/** answers an item from the channel it came to; the item is marked done with the reply kept on it */
export async function reply(env: Env, userId: string, id: string, rawText: unknown): Promise<{ ok: true; url: string } | { ok: false; status: number; error: string }> {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) return { ok: false, status: 400, error: 'Write the reply first.' };
  const it = await env.DB.prepare('SELECT channel_id, network, reply_ref FROM inbox_items WHERE id = ?1 AND user_id = ?2').bind(id, userId).first<{ channel_id: string | null; network: string; reply_ref: string }>();
  if (!it) return { ok: false, status: 404, error: 'This item is not in your Inbox.' };
  if (!it.channel_id || !it.reply_ref) return { ok: false, status: 409, error: 'This one is answered on its own site: use Open.' };
  const limit = it.network === 'bluesky' ? BLUESKY_TEXT_LIMIT : it.network === 'mastodon' ? MASTODON_TEXT_LIMIT : NET_INFO[it.network]?.limit ?? 0;
  if (!limit) return { ok: false, status: 409, error: 'This one is answered on its own site: use Open.' };
  if ([...text].length > limit) return { ok: false, status: 400, error: `Too long for ${networkName(it.network)}: at most ${limit} characters.` };
  const ch = await env.DB.prepare('SELECT id, type, credentials FROM channels WHERE id = ?1 AND user_id = ?2 AND is_active = 1').bind(it.channel_id, userId).first<{ id: string; type: string; credentials: string }>();
  if (!ch) return { ok: false, status: 409, error: 'The channel this came to is not connected any more.' };
  const r = it.network === 'bluesky' ? await replyBluesky(env, userId, ch, it.reply_ref, text)
    : it.network === 'mastodon' ? await replyMastodon(env, ch, it.reply_ref, text, `inbox-${id}`)
    : await replyNet(env, ch, it.reply_ref, text);
  // not 502/503/504: the platform swaps those for its own error page, and the person saw "The server is not answering" instead of the network's reason
  if (!r.ok) {
    // the person answered has deleted what we would reply to: nothing left to answer, so the item leaves the open list
    if ('gone' in r && r.gone) await env.DB.prepare(`UPDATE inbox_items SET status = 'done' WHERE id = ?1 AND user_id = ?2`).bind(id, userId).run();
    return { ok: false, status: 422, error: r.error };
  }
  await env.DB.prepare(`UPDATE inbox_items SET status = 'done', replied_at = ?1, reply_text = ?2 WHERE id = ?3 AND user_id = ?4`).bind(now(), text, id, userId).run();
  return r;
}

/** the replies the /watch accounts found (lib/replywatch.ts), kept here too, read-only */
export async function storeWatched(env: Env, userId: string, network: string, r: { key: string; who: string; text: string; url: string; on: string }, at: number): Promise<void> {
  try {
    const opened = await env.DB.prepare('SELECT 1 AS x FROM inbox_users WHERE user_id = ?1').bind(userId).first();
    if (!opened) return;
    await storeItems(env, userId, null, network, [{ key: r.key, replyRef: '', kind: 'reply', author: r.who, authorName: '', avatar: '', text: r.text, url: r.url, onText: r.on, createdAt: at }]);
  } catch { /* Inbox not migrated yet */ }
}

/** one cron tick: the people who use Inbox, synced longest ago first. Never throws. */
export async function runInboxSync(env: Env, t = now()): Promise<number> {
  let users: { user_id: string }[] = [];
  try {
    users = (await env.DB.prepare(
      `SELECT u.user_id FROM inbox_users u LEFT JOIN (SELECT user_id, MAX(synced_at) AS s FROM inbox_sync GROUP BY user_id) x ON x.user_id = u.user_id
       WHERE COALESCE(x.s, 0) < ?1 ORDER BY COALESCE(x.s, 0) LIMIT ?2`,
    ).bind(t - SYNC_EVERY, PER_RUN_USERS).all<{ user_id: string }>()).results ?? [];
  } catch { return 0; }
  let n = 0;
  for (const u of users) { try { n += (await syncUser(env, u.user_id)).fresh; } catch { /* the next tick tries again */ } }
  return n;
}
