/**
 * GET /api/posts?view=upcoming|history     (default: upcoming)
 *   upcoming → scheduled + processing, soonest first
 *   history  → sent + failed + cancelled, newest first
 *   finished → sent + failed only, newest first by the time it went out (the dashboard's results cards: cancelled posts, including the ones
 *              scheduled for later, must not push the delivered ones out of the page). Dashboard only: /api/v1 does not offer it.
 *   &limit=N → how many rows to return (a row is one post on one channel): 200 by default, at most 1000
 * The answer carries `total`: how many rows match, so a client can tell when the list is cut and ask for more.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env, PostPublic, PostStatus } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, json, UUID_RE } from '../lib/http';
import { altOf, mediaKindFromUrl } from '../lib/media';
import { postUrl } from '../lib/postlink';
import { readTelegramChatId } from '../channels/credentials';

interface Row {
  id: string; group_id: string | null; channel_id: string; channel_name: string; channel_type: PostPublic['platform'];
  content: string; media_keys: string; scheduled_at: number; status: PostStatus; attempts: number; error: string | null; sent_at: number | null;
  external_id: string | null; credentials: string; // only used to build `url`, never returned
}

function firstMediaUrl(json: string): string | null {
  try {
    const arr = JSON.parse(json);
    const v = Array.isArray(arr) ? arr[0] : null;
    return typeof v === 'string' && v.startsWith('https://') ? v : null;
  } catch {
    return null;
  }
}

const SELECT_POST = `SELECT p.id, p.group_id, p.channel_id, c.name AS channel_name, c.type AS channel_type,
              p.content, p.media_keys, p.scheduled_at, p.status, p.attempts, p.error, p.sent_at, p.external_id, c.credentials
         FROM posts p JOIN channels c ON c.id = p.channel_id`;

function toPublic(r: Row, url: string | null): PostPublic {
  const media = firstMediaUrl(r.media_keys);
  return {
    id: r.id,
    groupId: r.group_id ?? r.id,
    channelId: r.channel_id,
    channelName: r.channel_name,
    platform: r.channel_type,
    content: r.content,
    mediaUrl: media,
    mediaAlt: media ? altOf(r.media_keys) || null : null,
    mediaKind: media ? mediaKindFromUrl(media) : null,
    scheduledAt: r.scheduled_at,
    status: r.status,
    attempts: r.attempts,
    error: r.error,
    sentAt: r.sent_at,
    url,
  };
}

/**
 * Rows → public posts, each sent post with the link to open it on its network. Telegram needs the channel's chat for that, so the
 * saved credentials are decrypted once per Telegram channel in the list (a handful at most); nothing from them leaves this function.
 */
async function withLinks(env: Env, rows: Row[]): Promise<PostPublic[]> {
  const chats = new Map<string, string | null>();
  for (const r of rows) {
    if (r.channel_type === 'telegram' && r.status === 'sent' && r.external_id && !chats.has(r.channel_id)) {
      chats.set(r.channel_id, await readTelegramChatId(r.credentials, env.ENCRYPTION_KEY));
    }
  }
  return rows.map((r) => toPublic(r, r.status === 'sent' ? postUrl(r.channel_type, r.external_id, chats.get(r.channel_id)) : null));
}

const PAGE_ROWS = 200;
const MAX_ROWS = 1000;

/** The list for one user. Shared by the dashboard route and `GET /api/v1/posts`. */
export async function listPostsForUser(env: Env, userId: string, view: string, limit?: number, dashboard = false): Promise<Response> {
  if (view !== 'upcoming' && view !== 'history' && !(dashboard && view === 'finished')) return fail(400, 'view must be "upcoming" or "history"');
  const rows = Number.isFinite(limit) && (limit as number) >= 1 ? Math.min(Math.floor(limit as number), MAX_ROWS) : PAGE_ROWS;

  const [statuses, order] =
    view === 'upcoming'
      ? ["'scheduled','processing'", 'p.scheduled_at ASC']
      : view === 'finished'
        ? ["'sent','failed'", 'COALESCE(p.sent_at, p.scheduled_at) DESC']
        : ["'sent','failed','cancelled'", 'p.scheduled_at DESC'];

  // `statuses` and `order` are fixed literals chosen above, never request input.
  const { results } = await env.DB
    .prepare(`${SELECT_POST} WHERE p.user_id = ?1 AND p.status IN (${statuses}) ORDER BY ${order}, p.id LIMIT ?2`)
    .bind(userId, rows)
    .all<Row>();
  const count = await env.DB
    .prepare(`SELECT COUNT(*) AS n FROM posts p WHERE p.user_id = ?1 AND p.status IN (${statuses})`)
    .bind(userId)
    .first<{ n: number }>();

  return json({ ok: true, posts: await withLinks(env, results), total: Math.max(count?.n ?? 0, results.length) });
}

/** One post by id (mine only: someone else's id looks exactly like a missing one). */
export async function getPostForUser(env: Env, userId: string, id: string): Promise<Response> {
  if (!UUID_RE.test(id)) return fail(404, 'Post not found');
  const row = await env.DB.prepare(`${SELECT_POST} WHERE p.id = ?1 AND p.user_id = ?2`).bind(id, userId).first<Row>();
  if (!row) return fail(404, 'Post not found');
  return json({ ok: true, post: (await withLinks(env, [row]))[0] });
}

/** Every row of one post (one per channel), by the group id vane_list_posts shows. Mine only. */
export async function getPostGroupForUser(env: Env, userId: string, groupId: string): Promise<PostPublic[]> {
  if (!UUID_RE.test(groupId)) return [];
  const { results } = await env.DB
    .prepare(`${SELECT_POST} WHERE p.user_id = ?1 AND (p.group_id = ?2 OR (p.group_id IS NULL AND p.id = ?2)) ORDER BY c.name, p.id`)
    .bind(userId, groupId)
    .all<Row>();
  return withLinks(env, results);
}

/** One post in its public shape, for events sent to other systems (null when it does not exist). */
export async function loadPostPublic(env: Env, postId: string): Promise<PostPublic | null> {
  const row = await env.DB.prepare(`${SELECT_POST} WHERE p.id = ?1`).bind(postId).first<Row>();
  return row ? (await withLinks(env, [row]))[0] : null;
}

export const handleListPosts: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const limit = q.get('limit');
  return listPostsForUser(env, auth.userId, q.get('view') ?? 'upcoming', limit === null ? undefined : Number(limit), true);
};
