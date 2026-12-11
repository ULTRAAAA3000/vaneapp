/**
 * Link click counts. A post can carry vaneapp.dev/l/<code> instead of the real link: the code counts the click and redirects.
 * One code per link per channel (so the media kit can say which link was clicked, and on which network).
 * The link in the post is created together with the post (posts/create.ts), the redirect is functions/l/[code].ts,
 * the list for the media kit is GET /api/links. No IP address and no visitor id is stored: only a counter.
 */
import type { Env } from '../../../types';
import { tagUrl } from './utm';

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
const TRAIL_RE = /[.,;:!?)\]}]+$/;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const CODE_LEN = 7;
export const MAX_LINKS_PER_POST = 10;
const ORIGIN = 'https://vaneapp.dev';
const SHORT_RE = /^https?:\/\/(?:www\.)?vaneapp\.dev\/l\//i;

const origin = (env?: Pick<Env, 'APP_URL'>): string => (env?.APP_URL ?? ORIGIN).replace(/\/+$/, '');
export const newCode = (): string => {
  const b = crypto.getRandomValues(new Uint8Array(CODE_LEN));
  return Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join('');
};
export const shortUrl = (code: string, env?: Pick<Env, 'APP_URL'>): string => `${origin(env)}/l/${code}`;

/** the links of a text, without the full stop or bracket that ends a sentence; already-short links and duplicates are left out */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const tail = TRAIL_RE.exec(m[0])?.[0] ?? '';
    const url = tail ? m[0].slice(0, -tail.length) : m[0];
    if (url && !SHORT_RE.test(url) && !out.includes(url)) out.push(url);
  }
  return out;
}

/** swaps every link for the short one that `make(url)` gives; the text around it is untouched */
export function swapLinks(text: string, make: (url: string) => string): string {
  return text.replace(URL_RE, (match) => {
    const tail = TRAIL_RE.exec(match)?.[0] ?? '';
    const url = tail ? match.slice(0, -tail.length) : match;
    if (!url || SHORT_RE.test(url)) return match;
    return make(url) + tail;
  });
}

/** the same text with each link already as long as its short link will be, for the length check before anything is saved */
export const withShortLength = (text: string, env?: Pick<Env, 'APP_URL'>): string => swapLinks(text, () => shortUrl('x'.repeat(CODE_LEN), env));

/** the statements that store the codes of one channel's text, and the text with the short links in it (`text` is the text as written; `utm` adds utm_source=<network> to where the visitor lands) */
export function trackStatements(env: Env, userId: string, groupId: string, network: string, text: string, at: number, utm = false): { text: string; stmts: D1PreparedStatement[] } {
  const stmts: D1PreparedStatement[] = [];
  const codes = new Map<string, string>();
  const ins = env.DB.prepare('INSERT INTO link_clicks (code, user_id, group_id, network, url, target, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)');
  const out = swapLinks(text, (url) => {
    let code = codes.get(url);
    if (!code) {
      if (codes.size >= MAX_LINKS_PER_POST) return url;
      code = newCode();
      codes.set(url, code);
      stmts.push(ins.bind(code, userId, groupId, network, url, utm ? tagUrl(url, network) : url, at));
    }
    return shortUrl(code, env);
  });
  return { text: out, stmts };
}

const BOT = /bot|crawl|spider|preview|fetch|slurp|facebookexternalhit|telegram|discord|slack|whatsapp|skype|embedly|quora|pinterest|mastodon|bluesky|headless|curl|wget|python|go-http|java\//i;
export const isBot = (ua: string | null): boolean => !ua || BOT.test(ua);

/** the redirect: counts a click that looks like a person, and answers with the real link (or 404) */
export async function followLink(env: Env, request: Request, code: string): Promise<Response> {
  if (!new RegExp(`^[${ALPHABET}]{${CODE_LEN}}$`).test(code)) return new Response('Not found', { status: 404 });
  let row: { target: string } | null = null;
  try {
    row = await env.DB.prepare('SELECT target FROM link_clicks WHERE code = ?1').bind(code).first<{ target: string }>();
  } catch {
    return new Response('Not found', { status: 404 });
  }
  if (!row) return new Response('Not found', { status: 404 });
  if (request.method === 'GET' && !isBot(request.headers.get('User-Agent'))) {
    try {
      await env.DB.prepare('UPDATE link_clicks SET clicks = clicks + 1, last_click_at = ?2 WHERE code = ?1').bind(code, Math.floor(Date.now() / 1000)).run();
    } catch { /* a counter must never stop the visitor */ }
  }
  return new Response(null, { status: 302, headers: { Location: row.target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' } });
}

export interface LinkRow { url: string; clicks: number; networks: { network: string; clicks: number }[]; lastClickAt: number | null; createdAt: number }

/** one line per link (the channels added up), the most clicked first; `since` is a unix second */
export async function listLinks(env: Env, userId: string, since = 0, limit = 50): Promise<{ links: LinkRow[]; total: number }> {
  let rows: { url: string; network: string; clicks: number; last_click_at: number | null; created_at: number }[] = [];
  try {
    rows = (await env.DB.prepare('SELECT url, network, clicks, last_click_at, created_at FROM link_clicks WHERE user_id = ?1 AND created_at >= ?2 ORDER BY created_at DESC LIMIT 2000').bind(userId, since).all<typeof rows[number]>()).results ?? [];
  } catch {
    return { links: [], total: 0 };
  }
  const by = new Map<string, LinkRow>();
  for (const r of rows) {
    const l = by.get(r.url) ?? { url: r.url, clicks: 0, networks: [], lastClickAt: null, createdAt: r.created_at };
    l.clicks += r.clicks;
    if (r.clicks > 0 || r.network) {
      const n = l.networks.find((x) => x.network === r.network);
      if (n) n.clicks += r.clicks; else l.networks.push({ network: r.network, clicks: r.clicks });
    }
    if (r.last_click_at && (!l.lastClickAt || r.last_click_at > l.lastClickAt)) l.lastClickAt = r.last_click_at;
    if (r.created_at > l.createdAt) l.createdAt = r.created_at;
    by.set(r.url, l);
  }
  const links = [...by.values()].sort((a, b) => b.clicks - a.clicks || b.createdAt - a.createdAt).slice(0, limit);
  for (const l of links) l.networks.sort((a, b) => b.clicks - a.clicks);
  return { links, total: [...by.values()].reduce((s, l) => s + l.clicks, 0) };
}
