/**
 * Posts published outside Vane: in the Bluesky or Mastodon app itself. Analytics used to know only what Vane had sent, so a video posted from
 * the network's own app was missing from it. Once an hour per channel the cron reads the account's public posts (50 on Bluesky, 40 on
 * Mastodon; no replies, no reposts) with their numbers. What Vane sent itself is skipped: it is counted in `posts` already.
 *
 * Only analytics reads these rows: they are not in the post list, use no quota and are never sent anywhere.
 */
import type { CronEnv } from '../../../types';
import { loadBlueskyCreds } from '../channels/bluesky';
import { loadMastodonCreds } from '../channels/mastodon';
import { callJson } from './httpcall';
import { stageOf } from './metrics';
import { publicHttpsUrl } from './netsafe';
import { isMissingTable } from './socials';

export const OUTSIDE_EVERY = 3600;
const MIN_AGE = 600;                  // Vane may have sent it this very minute and not saved the link yet
const MAX_AGE = 365 * 86400;
const DAY = 86400;
const MAX_BYTES = 2_000_000;

export interface OutsidePost { externalId: string; aliases: string[]; content: string; media: '' | 'image' | 'video'; sentAt: number; likes: number | null; replies: number | null; reposts: number | null }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const seconds = (v: unknown): number => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? Math.floor(t / 1000) : 0; };

interface BskyItem { reason?: unknown; reply?: unknown; post?: { uri?: string; indexedAt?: string; author?: { did?: string }; record?: { text?: unknown; createdAt?: unknown; reply?: unknown }; embed?: { $type?: string; media?: { $type?: string } }; likeCount?: number; replyCount?: number; repostCount?: number; quoteCount?: number } }

export function fromBluesky(data: { feed?: BskyItem[] } | null, did: string): OutsidePost[] {
  const out: OutsidePost[] = [];
  for (const it of data?.feed ?? []) {
    const p = it.post;
    if (!p?.uri || it.reason || p.record?.reply || p.author?.did !== did) continue;      // a repost, an answer, or someone else's post
    const kind = `${p.embed?.$type ?? ''} ${p.embed?.media?.$type ?? ''}`;
    const q = num(p.quoteCount), r = num(p.repostCount);
    out.push({
      externalId: p.uri, aliases: [p.uri], content: typeof p.record?.text === 'string' ? p.record.text.slice(0, 3000) : '',
      media: /embed\.video/.test(kind) ? 'video' : /embed\.images/.test(kind) ? 'image' : '',
      sentAt: seconds(p.record?.createdAt) || seconds(p.indexedAt),
      likes: num(p.likeCount), replies: num(p.replyCount), reposts: q === null && r === null ? null : (q ?? 0) + (r ?? 0),
    });
  }
  return out;
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
/** Mastodon gives a post as HTML; analytics shows it as plain text. */
export const plainText = (html: string): string =>
  html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<[^>]*>/g, '').replace(/&(#39|[a-z]+);/gi, (m, e: string) => ENT[e.toLowerCase()] ?? m).trim();

interface MastoStatus { url?: unknown; uri?: unknown; content?: unknown; created_at?: unknown; reblog?: unknown; in_reply_to_id?: unknown; media_attachments?: { type?: string }[]; favourites_count?: number; replies_count?: number; reblogs_count?: number }

export function fromMastodon(data: MastoStatus[] | null): OutsidePost[] {
  const out: OutsidePost[] = [];
  for (const s of Array.isArray(data) ? data : []) {
    const url = typeof s.url === 'string' ? publicHttpsUrl(s.url) : null;
    if (!url || s.reblog || s.in_reply_to_id) continue;
    const types = (s.media_attachments ?? []).map((m) => m.type);
    out.push({
      externalId: String(s.url), aliases: [String(s.url), ...(typeof s.uri === 'string' ? [s.uri] : [])], content: typeof s.content === 'string' ? plainText(s.content).slice(0, 3000) : '',
      media: types.some((t) => t === 'video' || t === 'gifv') ? 'video' : types.includes('image') ? 'image' : '',
      sentAt: seconds(s.created_at), likes: num(s.favourites_count), replies: num(s.replies_count), reposts: num(s.reblogs_count),
    });
  }
  return out;
}

async function read(env: CronEnv, ch: { type: string; credentials: string }): Promise<OutsidePost[]> {
  if (ch.type === 'bluesky') {
    const c = await loadBlueskyCreds(ch.credentials, env.ENCRYPTION_KEY);
    if (!c) return [];
    const r = await callJson<{ feed?: BskyItem[] }>(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(c.did)}&filter=posts_no_replies&limit=50`, { maxBytes: MAX_BYTES });
    return r.ok ? fromBluesky(r.data, c.did) : [];
  }
  const c = await loadMastodonCreds(ch.credentials, env.ENCRYPTION_KEY);
  if (!c || !/^\d{1,25}$/.test(c.accountId)) return [];
  const r = await callJson<MastoStatus[]>(`https://${c.instance}/api/v1/accounts/${c.accountId}/statuses?limit=40&exclude_replies=true&exclude_reblogs=true`, { headers: { 'User-Agent': 'Vane/1.0 (+https://vaneapp.dev)' }, maxBytes: MAX_BYTES });
  return r.ok ? fromMastodon(r.data) : [];
}

export async function collectOutsidePosts(env: CronEnv, now: number, limit = 12): Promise<number> {
  let channels: { id: string; user_id: string; type: string; credentials: string }[];
  try {
    channels = (await env.DB
      .prepare(
        `SELECT c.id, c.user_id, c.type, c.credentials FROM channels c LEFT JOIN outside_sync s ON s.channel_id = c.id
          WHERE c.is_active = 1 AND c.type IN ('bluesky', 'mastodon') AND COALESCE(s.checked_at, 0) <= ?1
          ORDER BY COALESCE(s.checked_at, 0) LIMIT ?2`,
      )
      .bind(now - OUTSIDE_EVERY, limit)
      .all<(typeof channels)[number]>()).results;
  } catch (err) {
    if (isMissingTable(err)) return 0;   // migration 0055 has not been run yet
    throw err;
  }
  let saved = 0;
  for (const ch of channels) {
    await env.DB.prepare('INSERT INTO outside_sync (channel_id, checked_at) VALUES (?1, ?2) ON CONFLICT(channel_id) DO UPDATE SET checked_at = ?2').bind(ch.id, now).run();
    const found = (await read(env, ch).catch(() => [])).filter((p) => p.sentAt > now - MAX_AGE && p.sentAt <= now - MIN_AGE);
    if (!found.length) continue;
    const oldest = Math.min(...found.map((p) => p.sentAt)) - DAY;
    const { results } = await env.DB.prepare(`SELECT external_id FROM posts WHERE channel_id = ?1 AND status = 'sent' AND sent_at >= ?2 AND external_id <> ''`).bind(ch.id, oldest).all<{ external_id: string }>();
    const ours = new Set(results.map((r) => r.external_id));
    const fresh = found.filter((p) => !p.aliases.some((a) => ours.has(a)));
    if (!fresh.length) continue;
    const put = env.DB.prepare(
      `INSERT INTO outside_posts (id, user_id, channel_id, external_id, content, media, sent_at, stage, taken_at, likes, replies, reposts, day_likes, day_replies, day_reposts)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
       ON CONFLICT(channel_id, external_id) DO UPDATE SET content = excluded.content, stage = excluded.stage, taken_at = excluded.taken_at,
         likes = excluded.likes, replies = excluded.replies, reposts = excluded.reposts,
         day_likes = COALESCE(day_likes, excluded.day_likes), day_replies = COALESCE(day_replies, excluded.day_replies), day_reposts = COALESCE(day_reposts, excluded.day_reposts)`,
    );
    await env.DB.batch(fresh.map((p) => {
      const age = now - p.sentAt, day = age >= DAY && age < 2 * DAY;   // the day-old snapshot: only when it is really about a day old
      return put.bind(crypto.randomUUID(), ch.user_id, ch.id, p.externalId, p.content, p.media, p.sentAt, stageOf(age), now, p.likes, p.replies, p.reposts, day ? p.likes : null, day ? p.replies : null, day ? p.reposts : null);
    }));
    saved += fresh.length;
  }
  return saved;
}

export async function purgeOutsidePosts(env: CronEnv, now: number): Promise<void> {
  try {
    await env.DB.prepare('DELETE FROM outside_posts WHERE sent_at < ?1 OR channel_id NOT IN (SELECT id FROM channels)').bind(now - 400 * DAY).run();
    await env.DB.prepare('DELETE FROM outside_sync WHERE channel_id NOT IN (SELECT id FROM channels)').run();
  } catch (err) {
    if (!isMissingTable(err)) throw err;
  }
}
