/**
 * Hashtags on profile posts (documentation/HASHTAGS.md): #tag in a post is a link to feed.vaneapp.dev/tag/<tag>, the posts of everybody who used
 * it, newest first, like on X or Bluesky. This file is the whole of it: what a tag is, the index, trending, suggestions, one tag's page.
 *
 * What is a tag (the same rules in public/assets/hashtags.js, which the page runs; scripts/hashtags-unit.mjs runs both on the same examples):
 *   - `#` + 1..64 letters, digits, marks or underscores (any language), with at least one LETTER: #2024 and #_ are not tags, #2024vote is.
 *   - It starts a word: after the start of the text or after anything that is not a letter, digit, mark, `_`, `&`, `/`, `#` or `@`.
 *     So `https://x.com/#top`, `a#b`, `&#39;` and `@name#x` are not tags. Addresses are never searched for tags.
 *   - It ends at the first other character; one that runs on into `#` (#a#b) or is longer than 64 is not a tag at all.
 *   - Case, width and accents of compatibility forms do not matter: #Vane, #VANE and #Ｖａｎｅ are one tag (NFKC, lower case).
 *   - Only the first MAX_TAGS_PER_POST different tags of a post count (are linked and indexed); the rest stay plain text. This is the whole
 *     defence against a post made of 200 tags.
 *
 * What is indexed: only posts on the author's own page (the 'vane' channel), when they are created. Whether a post is public (sent, its author
 * live and not hidden by the admin) is decided every time it is read, so nothing here has to be undone when a profile is switched off, hidden
 * or deleted. A tag the admin blocked disappears from trending, suggestions and its page, and the posts stay on their authors' profiles.
 */
import type { Env } from '../../../types';
import { productUrl } from './hosts';
import { withHiddenFilter } from './profilepromo';
import { clampLimit, CURSOR, LIVE, ONE_PER_GROUP, paged, POST_SELECT, type Page, type PostRow } from './profileposts';
import { siteRe } from './sitecheck';
import { isMissingTable } from './socials';

export const MAX_TAG_LENGTH = 64;
export const MAX_TAGS_PER_POST = 10;
export const NEEDS_MIGRATION = 'Hashtags are not set up yet. Run: npm run db:migrate:hashtags';

/** Letters, digits, combining marks and the underscore: what a tag is made of. */
const BODY = '\\p{L}\\p{N}\\p{M}_';
const TAG_RE = new RegExp(`(^|[^${BODY}&/#@])#([${BODY}]{1,${MAX_TAG_LENGTH}})(?![${BODY}#])`, 'gu');
const ONLY_BODY = new RegExp(`^[${BODY}]+$`, 'u');
const HAS_LETTER = /\p{L}/u;
/** The same address pattern the public page uses to make links (publicprofile.ts), so an address and a tag never overlap. */
const URL_RE = /https?:\/\/[^\s<>"']+/g;

/** `#Vane` / `Vane` → `vane`, or null when it is not a tag. The one place that decides what two spellings are the same tag. */
export function normalizeTag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/^#/, '').normalize('NFKC').toLowerCase();
  if (!t || t.length > MAX_TAG_LENGTH || !ONLY_BODY.test(t) || !HAS_LETTER.test(t)) return null;
  return t;
}

export interface Token { kind: 'text' | 'url' | 'site' | 'tag'; text: string; /** tags only: the normalised form */ tag?: string }

/** The text as pieces: plain text, addresses, and the tags that count. Putting the pieces back together gives the text exactly. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const seen = new Set<string>();
  const add = (t: Token): void => {
    const last = out[out.length - 1];
    if (t.kind === 'text' && last && last.kind === 'text') last.text += t.text;
    else if (t.text) out.push(t);
  };
  const tagsIn = (segment: string): void => {
    TAG_RE.lastIndex = 0;
    let at = 0;
    let m: RegExpExecArray | null;
    while ((m = TAG_RE.exec(segment))) {
      const tag = normalizeTag(m[2]);
      const counts = tag !== null && (seen.has(tag) || seen.size < MAX_TAGS_PER_POST);
      if (!counts || tag === null) continue;                         // stays plain text; the scan goes on after the '#'
      seen.add(tag);
      const hash = m.index + m[1].length;
      add({ kind: 'text', text: segment.slice(at, hash) });
      add({ kind: 'tag', text: `#${m[2]}`, tag });
      at = hash + 1 + m[2].length;
    }
    add({ kind: 'text', text: segment.slice(at) });
  };
  /** Addresses without https:// (lib/sitecheck.ts) are pieces of their own, so what follows a "/" in them is not a tag either. */
  const plain = (segment: string): void => {
    let at = 0;
    for (const m of segment.matchAll(siteRe())) {
      const start = (m.index ?? 0) + m[1].length;
      tagsIn(segment.slice(at, start));
      add({ kind: 'site', text: m[0].slice(m[1].length) });
      at = (m.index ?? 0) + m[0].length;
    }
    tagsIn(segment.slice(at));
  };
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    plain(text.slice(last, m.index));
    add({ kind: 'url', text: m[0] });
    last = (m.index ?? 0) + m[0].length;
  }
  plain(text.slice(last));
  return out;
}

/** The different tags of a post that count, normalised, in the order they first appear. */
export function tagsOf(text: string): string[] {
  const seen = new Set<string>();
  for (const t of tokenize(text)) if (t.kind === 'tag' && t.tag) seen.add(t.tag);
  return [...seen];
}

/** Where a tag lives: its page on the feed host. */
export const tagUrl = (tag: string): string => productUrl('feed', `/tag/${encodeURIComponent(tag)}`);

// ───────────────────────── the index ─────────────────────────

const CHUNK = 50;

/** Writes the tags of posts to the index (safe to repeat). `at` is when the post goes live. Returns how many rows were offered. */
export async function indexPosts(env: Env, rows: { id: string; content: string; at: number }[]): Promise<number> {
  const insert = env.DB.prepare('INSERT OR IGNORE INTO post_hashtags (post_id, tag, at) VALUES (?1, ?2, ?3)');
  const stmts = rows.flatMap((r) => tagsOf(r.content).map((tag) => insert.bind(r.id, tag, r.at)));
  for (let i = 0; i < stmts.length; i += CHUNK) await env.DB.batch(stmts.slice(i, i + CHUNK));
  return stmts.length;
}

/**
 * After a post is saved: indexes the rows that are on the author's own page. A failure never fails the post (a database without the table yet
 * simply has no hashtags, and the backfill catches up).
 */
export async function indexNewPosts(env: Env, posts: { id: string; content: string; at: number }[]): Promise<void> {
  if (!posts.length) return;
  try { await indexPosts(env, posts); } catch (err) {
    if (!isMissingTable(err)) console.error('hashtags not indexed', err instanceof Error ? err.message : 'unknown');
  }
}

/**
 * The posts that were written before hashtags existed: index `limit` of them after `after` (a post id), oldest id first. Repeat with `next`
 * until it is null. Safe to repeat or interrupt.
 */
export async function backfill(env: Env, o: { after?: string | null; limit?: number } = {}): Promise<{ scanned: number; indexed: number; next: string | null }> {
  const limit = Math.max(1, Math.min(500, Math.floor(o.limit ?? 200)));
  const { results } = await env.DB
    .prepare(
      `SELECT po.id, po.content, po.scheduled_at AS at FROM posts po JOIN channels c ON c.id = po.channel_id AND c.type = 'vane'
        WHERE po.id > ?1 AND po.status IN ('scheduled', 'sent') ORDER BY po.id LIMIT ?2`,
    )
    .bind(o.after ?? '', limit)
    .all<{ id: string; content: string; at: number }>();
  const indexed = await indexPosts(env, results);
  return { scanned: results.length, indexed, next: results.length === limit ? results[results.length - 1].id : null };
}

// ───────────────────────── reading ─────────────────────────

const NOT_BLOCKED = 'NOT EXISTS (SELECT 1 FROM hashtag_blocks hb WHERE hb.tag = h.tag)';
/** The posts a tag may show: sent, on the author's page, the author live and not hidden. `h` = post_hashtags, `po` = posts, `p` = profiles. */
const PUBLIC_FROM = `FROM post_hashtags h
  JOIN posts po ON po.id = h.post_id AND po.status = 'sent'
  JOIN channels c ON c.id = po.channel_id AND c.type = 'vane'
  JOIN profiles p ON p.user_id = po.user_id`;

export interface TagCount { tag: string; posts: number; authors: number }

/** One tag: how many public posts and authors it has, and whether the admin blocked it. Never throws for a tag nobody used (zeros). */
export async function tagStats(env: Env, tag: string): Promise<TagCount & { blocked: boolean }> {
  const blocked = !!(await env.DB.prepare('SELECT 1 AS x FROM hashtag_blocks WHERE tag = ?1').bind(tag).first());
  if (blocked) return { tag, posts: 0, authors: 0, blocked: true };
  const row = await withHiddenFilter((hidden) => env.DB
    .prepare(`SELECT COUNT(DISTINCT po.group_id) AS posts, COUNT(DISTINCT po.user_id) AS authors ${PUBLIC_FROM} WHERE h.tag = ?1 AND ${LIVE} ${hidden}`)
    .bind(tag)
    .first<{ posts: number; authors: number }>());
  return { tag, posts: row?.posts ?? 0, authors: row?.authors ?? 0, blocked: false };
}

/** The public posts with a tag, newest first. `before` is the `next` of the previous page. */
export async function taggedPosts(env: Env, tag: string, o: { limit?: number; before?: string | null } = {}): Promise<Page> {
  const limit = clampLimit(o.limit);
  const c = o.before ? CURSOR.exec(o.before) : null;
  const args: unknown[] = [tag];
  let cursor = '';
  if (c) { args.push(Number(c[1]), c[2]); cursor = 'AND (h.at < ?2 OR (h.at = ?2 AND po.id < ?3))'; }
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `${POST_SELECT}, h.at AS cur ${PUBLIC_FROM}
        WHERE h.tag = ?1 AND ${NOT_BLOCKED} AND ${LIVE} ${hidden} ${ONE_PER_GROUP} ${cursor}
        ORDER BY h.at DESC, po.id DESC LIMIT ${limit + 1}`,
    )
    .bind(...args)
    .all<PostRow>());
  return paged(results, limit);
}

const HOUR = 3600;
/** A window shows at least this many tags (or `limit`, if that is fewer) before the next, longer one is tried: a young site has few posts a day. */
const MIN_TRENDING = 3;
/** The windows (day, week, month), tried in turn. */
const WINDOWS = [24 * HOUR, 7 * 24 * HOUR, 30 * 24 * HOUR];

/**
 * What people are tagging now: the tags with the most DIFFERENT authors in the last day (then the most posts), so one account repeating a tag
 * cannot trend it alone. When the last day gives fewer than three tags, the window widens to a week, then a month. `windowHours` says which.
 */
export async function trendingTags(env: Env, o: { limit?: number; now?: number } = {}): Promise<{ tags: TagCount[]; windowHours: number }> {
  const limit = Math.max(1, Math.min(30, Math.floor(o.limit ?? 10)));
  const now = o.now ?? Math.floor(Date.now() / 1000);
  let best: { tags: TagCount[]; windowHours: number } = { tags: [], windowHours: WINDOWS[0] / HOUR };
  for (const w of WINDOWS) {
    const { results } = await withHiddenFilter((hidden) => env.DB
      .prepare(
        `SELECT h.tag AS tag, COUNT(DISTINCT po.group_id) AS posts, COUNT(DISTINCT po.user_id) AS authors ${PUBLIC_FROM}
          WHERE h.at > ?1 AND ${NOT_BLOCKED} AND ${LIVE} ${hidden}
          GROUP BY h.tag ORDER BY authors DESC, posts DESC, h.tag LIMIT ?2`,
      )
      .bind(now - w, limit)
      .all<TagCount>());
    // the windows are nested: a longer one that finds no more tags shows the same tags, so the SHORTEST window that found them is the one named
    if (results.length > best.tags.length) best = { tags: results, windowHours: w / HOUR };
    if (results.length >= Math.min(limit, MIN_TRENDING)) break;
  }
  return best;
}

/** Tags that start with what was typed (the composer's and the search box's suggestions), the most used first. Typing a `#` is allowed. */
export async function searchTags(env: Env, q: unknown, limit = 8): Promise<TagCount[]> {
  const t = typeof q === 'string' ? q.replace(/^#/, '').normalize('NFKC').toLowerCase() : '';
  if (!t || t.length > MAX_TAG_LENGTH || !ONLY_BODY.test(t)) return [];
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `SELECT h.tag AS tag, COUNT(DISTINCT po.group_id) AS posts, COUNT(DISTINCT po.user_id) AS authors ${PUBLIC_FROM}
        WHERE h.tag >= ?1 AND h.tag < ?2 AND ${NOT_BLOCKED} AND ${LIVE} ${hidden}
        GROUP BY h.tag ORDER BY posts DESC, h.tag LIMIT ?3`,
    )
    .bind(t, `${t}\uffff`, Math.max(1, Math.min(20, Math.floor(limit))))
    .all<TagCount>());
  return results;
}

// ───────────────────────── the admin's list ─────────────────────────

export async function blockedTags(env: Env): Promise<{ tag: string; reason: string; createdAt: number }[]> {
  const { results } = await env.DB.prepare('SELECT tag, reason, created_at FROM hashtag_blocks ORDER BY created_at DESC, tag LIMIT 500').all<{ tag: string; reason: string; created_at: number }>();
  return results.map((r) => ({ tag: r.tag, reason: r.reason, createdAt: r.created_at }));
}

export async function setTagBlocked(env: Env, tag: string, blocked: boolean, reason = ''): Promise<void> {
  if (blocked) {
    await env.DB
      .prepare('INSERT INTO hashtag_blocks (tag, reason) VALUES (?1, ?2) ON CONFLICT(tag) DO UPDATE SET reason = ?2')
      .bind(tag, reason.slice(0, 200))
      .run();
  } else await env.DB.prepare('DELETE FROM hashtag_blocks WHERE tag = ?1').bind(tag).run();
}

/** How much is indexed: for the admin's overview and for knowing whether the backfill has been run. */
export async function indexSize(env: Env): Promise<{ rows: number; tags: number; posts: number }> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS rows, COUNT(DISTINCT tag) AS tags, COUNT(DISTINCT post_id) AS posts FROM post_hashtags').first<{ rows: number; tags: number; posts: number }>();
  return { rows: row?.rows ?? 0, tags: row?.tags ?? 0, posts: row?.posts ?? 0 };
}
