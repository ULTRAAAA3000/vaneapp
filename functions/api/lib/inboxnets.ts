/**
 * Inbox on the other networks: what people wrote under your posts on Threads, Instagram, Facebook Pages, Reddit, Dev.to and Hashnode,
 * read with the sign-in the channel already has, and answered from the same place (Dev.to has no way to answer from outside: "Open").
 * Bluesky and Mastodon stay in lib/inbox.ts.
 *
 *   NET_INFO            the name, the answer limit and the colour of each network
 *   syncNet(env, ch)    reads the newest posts of the channel and the comments under them → { items, error? }
 *   replyNet(...)       answers one comment; the reference the answer needs was kept with the item when it was read
 *
 * Reading comments needs a permission the first connection did not ask for on some networks (Threads, Instagram, Reddit; Facebook can
 * read already, answering needs one more). When a network says "not allowed", the person is told to reconnect the channel, once the
 * extra permissions are on (INBOX_SOCIAL_SCOPES=1 for the Meta networks; Reddit always asks). No sign-in is ever written to a log.
 */
import type { Env } from '../../../types';
import { callJson, shortMessage } from './httpcall';
import { loadThreadsCreds } from '../channels/threads';
import { loadFacebookCreds } from '../channels/facebook';
import { loadInstagramCreds } from '../channels/instagram';
import { loadRedditCreds, refreshRedditToken, type RedditCreds } from '../channels/reddit';
import { loadDevtoCreds, DEVTO_API } from '../channels/devto';
import { callHashnode, loadHashnodeCreds } from '../channels/hashnode';
import type { NewItem } from './inbox';

export interface NetInfo { name: string; limit: number; canReply: boolean }
export const NET_INFO: Record<string, NetInfo> = {
  threads: { name: 'Threads', limit: 500, canReply: true },
  instagram: { name: 'Instagram', limit: 2200, canReply: true },
  facebook: { name: 'Facebook', limit: 8000, canReply: true },
  reddit: { name: 'Reddit', limit: 10_000, canReply: true },
  devto: { name: 'Dev.to', limit: 0, canReply: false },
  hashnode: { name: 'Hashnode', limit: 5000, canReply: true },
};
export const OTHER_NETWORKS = Object.keys(NET_INFO);

type Ch = { id: string; type: string; credentials: string };
export type NetSync = { items: NewItem[]; error?: string };
export type NetReply = { ok: true; url: string } | { ok: false; error: string };

const UA = 'Vane-Inbox/1.0 (+https://vaneapp.dev)';
const POSTS = 10, PER_POST = 25;
const BIG = 1_500_000;   // callJson reads 64 KB by default; a list of posts with their comments is bigger
const now = (): number => Math.floor(Date.now() / 1000);
const time = (v: unknown): number => {
  if (typeof v === 'number') return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
  if (typeof v !== 'string') return now();
  const t = Date.parse(v.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
  return Number.isFinite(t) ? Math.floor(t / 1000) : now();
};
const str = (v: unknown, n = 4000): string => (typeof v === 'string' ? v.slice(0, n) : '');
const noSignIn = (net: string): NetSync => ({ items: [], error: `The ${NET_INFO[net]?.name ?? net} sign-in of this channel cannot be read. Connect the channel again.` });
const reconnect = (net: string): NetSync => ({ items: [], error: `${NET_INFO[net]?.name ?? net} has not allowed reading comments yet. Reconnect the channel to allow it.` });
const unreachable = (net: string): NetSync => ({ items: [], error: `${NET_INFO[net]?.name ?? net} did not answer. Inbox tries again in a few minutes.` });
const stripHtml = (s: string): string => s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

/** an answer that says "this sign-in may not do that" */
const denied = (r: { status: number; data: unknown }): boolean => {
  if (r.status === 401 || r.status === 403) return true;
  const e = (r.data as { error?: { code?: number; type?: string } } | null)?.error;
  return !!e && (e.code === 10 || e.code === 190 || (typeof e.code === 'number' && e.code >= 200 && e.code < 300) || e.type === 'OAuthException');
};

// ───────────────────────── Threads ─────────────────────────
const TH = 'https://graph.threads.net/v1.0';
interface ThReply { id?: string; text?: string; username?: string; timestamp?: string; permalink?: string }
async function syncThreads(env: Env, ch: Ch): Promise<NetSync> {
  const c = await loadThreadsCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return noSignIn('threads');
  const H = { Authorization: `Bearer ${c.accessToken}` };
  const mine = await callJson<{ data?: { id?: string; text?: string }[] }>(`${TH}/me/threads?${new URLSearchParams({ fields: 'id,text,permalink', limit: String(POSTS) })}`, { headers: H, maxBytes: BIG });
  if (!mine.ok) return denied(mine) ? reconnect('threads') : unreachable('threads');
  const items: NewItem[] = [];
  for (const p of (mine.data?.data ?? []).slice(0, POSTS)) {
    if (!p.id) continue;
    const r = await callJson<{ data?: ThReply[] }>(`${TH}/${encodeURIComponent(p.id)}/replies?${new URLSearchParams({ fields: 'id,text,username,timestamp,permalink', limit: String(PER_POST) })}`, { headers: H, maxBytes: BIG });
    if (!r.ok) { if (denied(r)) return reconnect('threads'); continue; }
    for (const d of r.data?.data ?? []) {
      if (!d.id || !d.text || d.username === c.username) continue;
      items.push({ key: `threads:${d.id}`, kind: 'reply', author: '@' + str(d.username, 60), authorName: '', avatar: '', text: str(d.text), url: str(d.permalink, 600), onText: str(p.text, 300), replyRef: JSON.stringify({ id: d.id }), createdAt: time(d.timestamp) });
    }
  }
  return { items };
}
async function replyThreads(env: Env, ch: Ch, ref: { id: string }, text: string): Promise<NetReply> {
  const c = await loadThreadsCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return { ok: false, error: noSignIn('threads').error! };
  const H = { Authorization: `Bearer ${c.accessToken}` };
  const made = await callJson<{ id?: string }>(`${TH}/${c.userId}/threads`, { method: 'POST', headers: H, form: { media_type: 'TEXT', text, reply_to_id: ref.id } });
  if (!made.ok || !made.data?.id) return { ok: false, error: denied(made) ? 'Threads has not allowed answering yet. Reconnect the channel to allow it.' : 'Threads did not take the reply. Try again in a moment.' };
  const pub = await callJson<{ id?: string }>(`${TH}/${c.userId}/threads_publish`, { method: 'POST', headers: H, form: { creation_id: made.data.id } });
  if (!pub.ok) return { ok: false, error: 'Threads did not take the reply. Try again in a moment.' };
  const link = pub.data?.id ? await callJson<{ permalink?: string }>(`${TH}/${pub.data.id}?fields=permalink`, { headers: H, maxBytes: BIG }) : null;
  return { ok: true, url: link?.ok ? str(link.data?.permalink, 600) : '' };
}

// ───────────────────────── Instagram ─────────────────────────
const IG = 'https://graph.instagram.com/v21.0';
interface IgComment { id?: string; text?: string; username?: string; timestamp?: string; replies?: { data?: { username?: string }[] } }
async function syncInstagram(env: Env, ch: Ch): Promise<NetSync> {
  const c = await loadInstagramCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return noSignIn('instagram');
  const H = { Authorization: `Bearer ${c.accessToken}` };
  const mine = await callJson<{ data?: { id?: string; caption?: string; permalink?: string }[] }>(`${IG}/${c.userId}/media?${new URLSearchParams({ fields: 'id,caption,permalink', limit: String(POSTS) })}`, { headers: H, maxBytes: BIG });
  if (!mine.ok) return denied(mine) ? reconnect('instagram') : unreachable('instagram');
  const items: NewItem[] = [];
  for (const p of (mine.data?.data ?? []).slice(0, POSTS)) {
    if (!p.id) continue;
    const r = await callJson<{ data?: IgComment[] }>(`${IG}/${encodeURIComponent(p.id)}/comments?${new URLSearchParams({ fields: 'id,text,username,timestamp,replies{username}', limit: String(PER_POST) })}`, { headers: H, maxBytes: BIG });
    if (!r.ok) { if (denied(r)) return reconnect('instagram'); continue; }
    for (const d of r.data?.data ?? []) {
      if (!d.id || !d.text || d.username === c.username) continue;
      items.push({ key: `instagram:${d.id}`, kind: 'reply', author: '@' + str(d.username, 60), authorName: '', avatar: '', text: str(d.text), url: str(p.permalink, 600), onText: str(p.caption, 300), replyRef: JSON.stringify({ id: d.id }), createdAt: time(d.timestamp), answered: !!d.replies?.data?.some((x) => x.username === c.username) });
    }
  }
  return { items };
}
async function replyInstagram(env: Env, ch: Ch, ref: { id: string }, text: string): Promise<NetReply> {
  const c = await loadInstagramCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return { ok: false, error: noSignIn('instagram').error! };
  const r = await callJson<{ id?: string }>(`${IG}/${encodeURIComponent(ref.id)}/replies`, { method: 'POST', headers: { Authorization: `Bearer ${c.accessToken}` }, form: { message: text } });
  if (!r.ok) return { ok: false, error: denied(r) ? 'Instagram has not allowed answering yet. Reconnect the channel to allow it.' : 'Instagram did not take the reply. Try again in a moment.' };
  return { ok: true, url: '' };
}

// ───────────────────────── Facebook Pages ─────────────────────────
const FB = 'https://graph.facebook.com/v21.0';
interface FbComment { id?: string; message?: string; created_time?: string; permalink_url?: string; from?: { id?: string; name?: string }; comments?: { data?: { from?: { id?: string } }[] } }
async function syncFacebook(env: Env, ch: Ch): Promise<NetSync> {
  const c = await loadFacebookCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return noSignIn('facebook');
  const fields = `id,message,permalink_url,comments.limit(${PER_POST}){id,message,created_time,permalink_url,from{id,name},comments.limit(10){from{id}}}`;
  const r = await callJson<{ data?: { id?: string; message?: string; permalink_url?: string; comments?: { data?: FbComment[] } }[] }>(`${FB}/${c.pageId}/posts?${new URLSearchParams({ fields, limit: String(POSTS) })}`, { headers: { Authorization: `Bearer ${c.accessToken}` }, maxBytes: BIG });
  if (!r.ok) return denied(r) ? reconnect('facebook') : unreachable('facebook');
  const items: NewItem[] = [];
  for (const p of r.data?.data ?? []) {
    for (const d of p.comments?.data ?? []) {
      if (!d.id || !d.message || d.from?.id === c.pageId) continue;
      items.push({ key: `facebook:${d.id}`, kind: 'reply', author: str(d.from?.name, 80) || 'Facebook user', authorName: '', avatar: '', text: str(d.message), url: str(d.permalink_url, 600) || str(p.permalink_url, 600), onText: str(p.message, 300), replyRef: JSON.stringify({ id: d.id }), createdAt: time(d.created_time), answered: !!d.comments?.data?.some((x) => x.from?.id === c.pageId) });
    }
  }
  return { items };
}
async function replyFacebook(env: Env, ch: Ch, ref: { id: string }, text: string): Promise<NetReply> {
  const c = await loadFacebookCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return { ok: false, error: noSignIn('facebook').error! };
  const r = await callJson<{ id?: string }>(`${FB}/${encodeURIComponent(ref.id)}/comments`, { method: 'POST', headers: { Authorization: `Bearer ${c.accessToken}` }, form: { message: text } });
  if (!r.ok) return { ok: false, error: denied(r) ? 'Facebook has not allowed answering yet. Reconnect the Page to allow it.' : 'Facebook did not take the reply. Try again in a moment.' };
  return { ok: true, url: '' };
}

// ───────────────────────── Reddit ─────────────────────────
const RD = 'https://oauth.reddit.com';
interface RdListing { data?: { children?: { data?: Record<string, unknown> }[] } }
async function redditToken(env: Env, c: RedditCreds): Promise<string | null> {
  if (c.accessToken && c.expiresAt > now() + 60) return c.accessToken;
  const r = await refreshRedditToken(env, c, now());
  return r.ok ? r.creds.accessToken : null;
}
/** a Reddit comment's `replies` is a listing (or an empty string): did the person answer in it? */
const repliedByMe = (replies: unknown, me: string): boolean =>
  !!(replies as RdListing | null)?.data?.children?.some((k) => String(k.data?.author ?? '').toLowerCase() === me.toLowerCase());
async function syncReddit(env: Env, ch: Ch): Promise<NetSync> {
  const c = await loadRedditCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return noSignIn('reddit');
  const token = await redditToken(env, c);
  if (!token) return { items: [], error: 'Reddit no longer accepts the sign-in of this channel. Connect the channel again.' };
  const H = { Authorization: `Bearer ${token}`, 'User-Agent': UA };
  const mine = await callJson<RdListing>(`${RD}/user/${encodeURIComponent(c.username)}/submitted?limit=${POSTS}&raw_json=1`, { headers: H, maxBytes: BIG });
  if (!mine.ok) return denied(mine) ? reconnect('reddit') : unreachable('reddit');
  const items: NewItem[] = [];
  for (const p of (mine.data?.data?.children ?? []).slice(0, POSTS)) {
    const post = p.data ?? {};
    const pid = str(post.id, 20);
    if (!pid || !Number(post.num_comments)) continue;
    const r = await callJson<RdListing[]>(`${RD}/comments/${encodeURIComponent(pid)}?depth=2&limit=${PER_POST}&raw_json=1`, { headers: H, maxBytes: BIG });
    if (!r.ok || !Array.isArray(r.data)) { if (!r.ok && denied(r)) return reconnect('reddit'); continue; }
    for (const k of r.data[1]?.data?.children ?? []) {
      const d = k.data ?? {};
      const name = str(d.name, 24), author = str(d.author, 40), body = str(d.body);
      if (!name.startsWith('t1_') || !body || !author || author === '[deleted]' || author.toLowerCase() === c.username.toLowerCase()) continue;
      items.push({ key: `reddit:${name}`, kind: 'reply', author: 'u/' + author, authorName: '', avatar: '', text: body, url: 'https://www.reddit.com' + str(d.permalink, 400), onText: str(post.title, 300), replyRef: JSON.stringify({ id: name }), createdAt: time(d.created_utc), answered: repliedByMe(d.replies, c.username) });
    }
  }
  return { items };
}
async function replyReddit(env: Env, ch: Ch, ref: { id: string }, text: string): Promise<NetReply> {
  const c = await loadRedditCreds(ch.credentials, env.ENCRYPTION_KEY);
  const token = c ? await redditToken(env, c) : null;
  if (!c || !token) return { ok: false, error: 'Reddit no longer accepts the sign-in of this channel. Connect the channel again.' };
  const r = await callJson<{ json?: { errors?: unknown[][]; data?: { things?: { data?: { permalink?: string } }[] } } }>(`${RD}/api/comment`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'User-Agent': UA }, form: { api_type: 'json', thing_id: ref.id, text } });
  if (!r.ok) return { ok: false, error: denied(r) ? 'Reddit has not allowed answering. Connect the channel again.' : 'Reddit did not take the reply. Try again in a moment.' };
  const err = r.data?.json?.errors?.[0];
  if (err?.length) return { ok: false, error: `Reddit refused the reply: ${String(err[1] ?? err[0]).slice(0, 120)}` };
  const link = r.data?.json?.data?.things?.[0]?.data?.permalink;
  return { ok: true, url: link ? 'https://www.reddit.com' + link : '' };
}

// ───────────────────────── Dev.to (read-only) ─────────────────────────
interface DtComment { id_code?: string; body_html?: string; created_at?: string; user?: { username?: string; name?: string; profile_image_90?: string }; children?: DtComment[] }
async function syncDevto(env: Env, ch: Ch): Promise<NetSync> {
  const c = await loadDevtoCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return noSignIn('devto');
  const H = { 'api-key': c.apiKey, Accept: 'application/vnd.forem.api-v1+json', 'User-Agent': UA };
  const mine = await callJson<{ id?: number; title?: string; url?: string; comments_count?: number }[]>(`${DEVTO_API}/articles/me/published?per_page=${POSTS}`, { headers: H, maxBytes: BIG });
  if (!mine.ok || !Array.isArray(mine.data)) return denied(mine) ? { items: [], error: 'Dev.to no longer accepts the saved key. Reconnect the account with a new key.' } : unreachable('devto');
  const items: NewItem[] = [];
  const walk = (list: DtComment[], art: { title?: string; url?: string }, depth: number): void => {
    for (const d of list) {
      if (d.id_code && d.user?.username && d.user.username.toLowerCase() !== c.username.toLowerCase()) {
        const text = stripHtml(str(d.body_html, 8000));
        if (text) items.push({ key: `devto:${d.id_code}`, kind: 'reply', author: '@' + d.user.username, authorName: str(d.user.name, 80), avatar: str(d.user.profile_image_90, 500), text: text.slice(0, 4000), url: `${str(art.url, 500)}/comments/${d.id_code}`, onText: str(art.title, 300), replyRef: '', createdAt: time(d.created_at), answered: !!d.children?.some((x) => x.user?.username?.toLowerCase() === c.username.toLowerCase()) });
      }
      if (depth < 3 && d.children?.length) walk(d.children, art, depth + 1);
    }
  };
  for (const a of mine.data.slice(0, POSTS)) {
    if (typeof a.id !== 'number' || !a.comments_count) continue;
    const r = await callJson<DtComment[]>(`${DEVTO_API}/comments?a_id=${a.id}`, { headers: H, maxBytes: BIG });
    if (r.ok && Array.isArray(r.data)) walk(r.data, a, 0);
  }
  return { items };
}

// ───────────────────────── Hashnode ─────────────────────────
const HN_READ = `query($id: ObjectId!, $n: Int!, $c: Int!) { publication(id: $id) { posts(first: $n) { edges { node { id title url comments(first: $c) { edges { node { id dateAdded content { markdown } author { username name profilePicture } replies(first: 10) { edges { node { author { username } } } } } } } } } } } }`;
const HN_REPLY = `mutation($input: AddReplyInput!) { addReply(input: $input) { reply { id } } }`;
interface HnAnswer { data?: { publication?: { posts?: { edges?: { node?: { id?: string; title?: string; url?: string; comments?: { edges?: { node?: { id?: string; dateAdded?: string; content?: { markdown?: string }; author?: { username?: string; name?: string; profilePicture?: string }; replies?: { edges?: { node?: { author?: { username?: string } } }[] } } }[] } } }[] } } }; errors?: { message?: string; extensions?: { code?: string } }[] }
async function syncHashnode(env: Env, ch: Ch): Promise<NetSync> {
  const c = await loadHashnodeCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return noSignIn('hashnode');
  const r = await callHashnode<HnAnswer>({ method: 'POST', headers: { Authorization: c.apiKey, 'User-Agent': UA }, json: { query: HN_READ, variables: { id: c.publicationId, n: POSTS, c: 15 } }, timeoutMs: 20_000, maxBytes: BIG });
  if (!r.ok) return denied(r) ? { items: [], error: 'Hashnode no longer accepts the saved token. Reconnect the blog with a new token.' } : unreachable('hashnode');
  const code = r.data?.errors?.[0]?.extensions?.code;
  if (code === 'UNAUTHENTICATED' || code === 'FORBIDDEN') return { items: [], error: 'Hashnode no longer accepts the saved token. Reconnect the blog with a new token.' };
  const items: NewItem[] = [];
  for (const e of r.data?.data?.publication?.posts?.edges ?? []) {
    const post = e.node;
    for (const k of post?.comments?.edges ?? []) {
      const d = k.node;
      if (!d?.id || !d.content?.markdown || d.author?.username?.toLowerCase() === c.username.toLowerCase()) continue;
      items.push({ key: `hashnode:${d.id}`, kind: 'reply', author: '@' + str(d.author?.username, 60), authorName: str(d.author?.name, 80), avatar: str(d.author?.profilePicture, 500), text: str(d.content.markdown), url: str(post?.url, 600), onText: str(post?.title, 300), replyRef: JSON.stringify({ id: d.id }), createdAt: time(d.dateAdded), answered: !!d.replies?.edges?.some((x) => x.node?.author?.username?.toLowerCase() === c.username.toLowerCase()) });
    }
  }
  return { items };
}
async function replyHashnode(env: Env, ch: Ch, ref: { id: string }, text: string): Promise<NetReply> {
  const c = await loadHashnodeCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c) return { ok: false, error: noSignIn('hashnode').error! };
  const r = await callHashnode<{ errors?: { message?: string }[] }>({ method: 'POST', headers: { Authorization: c.apiKey, 'User-Agent': UA }, json: { query: HN_REPLY, variables: { input: { commentId: ref.id, contentMarkdown: text } } }, timeoutMs: 20_000 });
  if (!r.ok) return { ok: false, error: 'Hashnode did not take the reply. Try again in a moment.' };
  if (r.data?.errors?.length) return { ok: false, error: `Hashnode refused the reply: ${shortMessage(r.data.errors[0], 'request rejected')}` };
  return { ok: true, url: '' };
}

// ───────────────────────── entry points ─────────────────────────
export async function syncNet(env: Env, ch: Ch): Promise<NetSync> {
  if (!env.ENCRYPTION_KEY) return { items: [], error: 'This server cannot read channel sign-ins right now.' };
  switch (ch.type) {
    case 'threads': return syncThreads(env, ch);
    case 'instagram': return syncInstagram(env, ch);
    case 'facebook': return syncFacebook(env, ch);
    case 'reddit': return syncReddit(env, ch);
    case 'devto': return syncDevto(env, ch);
    case 'hashnode': return syncHashnode(env, ch);
    default: return { items: [] };
  }
}

export async function replyNet(env: Env, ch: Ch, refJson: string, text: string): Promise<NetReply> {
  let ref: { id?: unknown };
  try { ref = JSON.parse(refJson) as { id?: unknown }; } catch { return { ok: false, error: 'This one is answered on its own site: use Open.' }; }
  if (typeof ref.id !== 'string' || !ref.id) return { ok: false, error: 'This one is answered on its own site: use Open.' };
  const r = { id: ref.id };
  switch (ch.type) {
    case 'threads': return replyThreads(env, ch, r, text);
    case 'instagram': return replyInstagram(env, ch, r, text);
    case 'facebook': return replyFacebook(env, ch, r, text);
    case 'reddit': return replyReddit(env, ch, r, text);
    case 'hashnode': return replyHashnode(env, ch, r, text);
    default: return { ok: false, error: 'This one is answered on its own site: use Open.' };
  }
}
