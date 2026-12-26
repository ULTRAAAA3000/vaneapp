/**
 * Create + schedule a post.   POST /api/posts   (route file: ./index.ts)
 *
 * Body:
 *   {
 *     "content":     "Hello world",                       // required
 *     "mediaAlt":    "A cup of coffee on a table",        // optional: what the picture or video shows, for people who cannot see it (up to 1000 characters)
 *     "mediaUrl":    "https://example.com/photo.jpg",     // optional, https only
 *     "channelIds":  ["<uuid>", "<uuid>"],                // 1..20, must be MY active channels
 *     "scheduledAt": "2026-10-20T09:00:00Z"               // ISO-8601 WITH timezone, or unix seconds
 *   }
 *
 * One row per channel is written to `posts` (status 'scheduled'), all sharing one group_id.
 * Rows are inserted in a single D1 batch, so it's all-or-nothing.
 * The cron worker (next stage) picks them up via idx_posts_due (status, scheduled_at).
 *
 * `media_keys` holds either R2 object keys or external https URLs; the sender tells them
 * apart by the "https://" prefix.
 */
import { tagLinks } from '../lib/utm';
import { trackStatements, withShortLength } from '../lib/linkclicks';
import { betaNetworkBlock } from '../lib/beta';
import { networkInfo, pausedNetworks } from '../lib/networks';
import type { D1PreparedStatement, PagesFunction } from '@cloudflare/workers-types';
import type { ChannelRow, ChannelType, Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, readJson, UUID_RE } from '../lib/http';
import { ownMediaMissing } from '../lib/library';
import { ALT_MAX, mediaKeysOf, mediaKindFromUrl } from '../lib/media';
import { postUnits } from '../lib/plans';
import { getSettings } from '../lib/settings';
import { graphemeLength, mastodonLength, threadsLength, utf8Length } from '../lib/text';
import { gateUiPost } from '../lib/postgate';
import { nowSeconds, releaseApiPost, usageLogStatement, type Reservation } from '../lib/usage';
import { BLUESKY_TEXT_LIMIT, BLUESKY_TEXT_MAX_BYTES } from '../channels/bluesky';
import { indexNewPosts } from '../lib/hashtags';
import { MASTODON_TEXT_LIMIT } from '../channels/mastodon';
import { isValidMediaUrl, TELEGRAM_CAPTION_LIMIT } from '../channels/telegram';
import { mediaUrlProblem } from '../lib/mediaurl';
import { textProblem } from '../lib/moderation';
import { isOwnImageUrl, POST_LIMIT } from '../lib/profileposts';
import { INSTAGRAM_TEXT_LIMIT, instagramMediaOk } from '../channels/instagram';
import { BLOCKED_MESSAGE, feedBlocked } from '../lib/postmoderation';

const MAX_CHANNELS = 20;
const MAX_HORIZON_SECONDS = 366 * 24 * 3600;

/** Per-platform text limits (same numbers the landing-page demo shows). */
export const CONTENT_LIMIT: Record<ChannelType, number> = {
  telegram: 4096,
  x: 280,
  linkedin: 3000,
  webhook: 10_000,
  bluesky: BLUESKY_TEXT_LIMIT,   // counted in graphemes, see below
  mastodon: MASTODON_TEXT_LIMIT,   // links count as 23 characters, see below
  threads: 500,
  discord: 2000,   // a webhook message
  devto: 10_000,   // an article: its title is the first line
  reddit: 10_000,  // a text post: its title (up to 300 characters) is the first line
  facebook: 5000,
  slack: 3000,     // a webhook message (the text of one section block)
  hashnode: 10_000, // an article: its title is the first line
  vane: POST_LIMIT, // a post on the author's own public profile
  instagram: INSTAGRAM_TEXT_LIMIT, // the caption of a picture or video
  pinterest: 900,  // a pin: its title (up to 100 characters) is the first line, the description follows
};
const ABSOLUTE_MAX_CONTENT = 10_000;

const ISO_WITH_TZ = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Returns unix seconds, or null if the value isn't a usable timestamp. */
export function parseScheduledAt(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) {
    return Math.floor(v > 1e11 ? v / 1000 : v); // tolerate milliseconds
  }
  if (typeof v === 'string' && ISO_WITH_TZ.test(v)) {
    // The timezone is mandatory: "2026-10-20T09:00" is ambiguous and would silently mean server time.
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
  }
  return null;
}

/** A request that passed every check. */
export interface ValidatedPost {
  content: string;
  mediaUrl: string | null;
  /** what the picture or video shows (alt text); empty = none */
  mediaAlt?: string;
  /** the channels it will be delivered to: all of them are mine and active */
  channels: Pick<ChannelRow, 'id' | 'type'>[];
  /** unix seconds, in the future */
  scheduledAt: number;
  now: number;
  /** add utm_source=<network> to every link, per channel */
  utm: boolean;
  /** swap every link for a vaneapp.dev/l/<code> link that counts the clicks (lib/linkclicks.ts) */
  track?: boolean;
}

export const contentFor = (v: Pick<ValidatedPost, 'content' | 'utm'>, type: string): string => (v.utm ? tagLinks(v.content, type) : v.content);

export type ValidationResult = { ok: true; v: ValidatedPost } | { ok: false; response: Response };

/**
 * Everything that can be wrong with a "create post" body, shared by the dashboard route and the public API
 * (`POST /api/v1/posts`), so both always accept and reject exactly the same things.
 */
export async function validateCreatePost(env: Env, userId: string, body: unknown): Promise<ValidationResult> {
  const bad = (response: Response): ValidationResult => ({ ok: false, response });
  if (!isRecord(body)) return bad(fail(400, 'Body must be a JSON object'));

  // ── content
  const contentRaw = typeof body.content === 'string' ? body.content.trim() : '';
  const content = contentRaw;
  if (!content) return bad(fail(400, 'content is required'));
  if (content.length > ABSOLUTE_MAX_CONTENT) return bad(fail(400, `content is too long (max ${ABSOLUTE_MAX_CONTENT})`));

  // ── mediaUrl (optional)
  let mediaUrl: string | null = null;
  if (body.mediaUrl !== undefined && body.mediaUrl !== null && body.mediaUrl !== '') {
    if (!isValidMediaUrl(body.mediaUrl)) return bad(fail(400, 'mediaUrl must be a public https URL'));
    mediaUrl = body.mediaUrl;
    if (await ownMediaMissing(env, mediaUrl)) return bad(fail(400, 'The attached file is no longer stored on Vane. Attach it again, or choose another file.'));
  }

  let mediaAlt = '';
  if (body.mediaAlt !== undefined && body.mediaAlt !== null) {
    if (typeof body.mediaAlt !== 'string') return bad(fail(400, 'mediaAlt must be a string'));
    mediaAlt = mediaUrl ? body.mediaAlt.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim() : '';
    if (mediaAlt.length > ALT_MAX) return bad(fail(400, `The description of the picture or video is too long: ${mediaAlt.length}/${ALT_MAX} characters`));
  }

  // ── content rules: no obscene language, no 18+ or graphic-violence pictures (see lib/moderation.ts)
  const dirty = textProblem(env, content) ?? (mediaAlt ? textProblem(env, mediaAlt) : null);
  if (dirty) return bad(failCode(422, 'profanity', dirty));
  if (mediaUrl) {
    const m = await mediaUrlProblem(env, mediaUrl);
    if (m) return bad(failCode(422, m.code, m.message));
  }

  // ── channelIds
  if (!Array.isArray(body.channelIds) || body.channelIds.length === 0) {
    return bad(fail(400, 'channelIds must be a non-empty array'));
  }
  const channelIds = [...new Set(body.channelIds)];
  if (channelIds.length > MAX_CHANNELS) return bad(fail(400, `You can target at most ${MAX_CHANNELS} channels at once`));
  if (!channelIds.every((x): x is string => typeof x === 'string' && UUID_RE.test(x))) {
    return bad(fail(400, 'channelIds must contain channel ids (uuid)'));
  }

  // ── scheduledAt: must be in the future
  const scheduledAt = parseScheduledAt(body.scheduledAt);
  if (scheduledAt === null) {
    return bad(fail(400, 'scheduledAt must be an ISO-8601 time with a timezone (e.g. 2026-10-20T09:00:00Z) or unix seconds'));
  }
  const now = Math.floor(Date.now() / 1000);
  if (scheduledAt <= now) return bad(fail(400, 'scheduledAt must be in the future'));
  if (scheduledAt > now + MAX_HORIZON_SECONDS) return bad(fail(400, 'scheduledAt can be at most one year ahead'));

  // ── ownership: every channel must be MINE and active (one query, no per-id round trips)
  const placeholders = channelIds.map((_, i) => `?${i + 2}`).join(',');
  const { results: owned } = await env.DB
    .prepare(`SELECT id, type FROM channels WHERE user_id = ?1 AND is_active = 1 AND id IN (${placeholders})`)
    .bind(userId, ...channelIds)
    .all<Pick<ChannelRow, 'id' | 'type'>>();

  // Foreign, inactive and non-existent ids all produce the same answer: no id probing.
  if (owned.length !== channelIds.length) return bad(fail(404, 'One or more channels were not found'));

  // ── a switched-off network takes no new posts (those already scheduled just wait; see lib/networks.ts)
  const paused = new Set(await pausedNetworks(env));   // only what the admin switched off; networks without code keep behaving as before
  for (const ch of owned) {
    if (paused.has(ch.type)) return bad(failCode(409, 'network_disabled', `${networkInfo(ch.type)?.name ?? ch.type} is switched off right now, so nothing can be scheduled to it. Try again later.`));
  }
  for (const type of new Set(owned.map((ch) => ch.type))) {
    const locked = await betaNetworkBlock(env, userId, type);   // locked for Beta accounts in /admin → Beta
    if (locked) return bad(locked);
  }

  // ── an author moderation blocked from the feed cannot post to their own page (lib/postmoderation.ts)
  if (owned.some((ch) => ch.type === 'vane') && (await feedBlocked(env, userId))) return bad(failCode(403, 'feed_blocked', BLOCKED_MESSAGE));

  // ── per-platform limits
  const utm = body.utm === true;
  const track = body.track_links === true || body.trackLinks === true;
  for (const ch of owned) {
    const tagged = utm ? tagLinks(contentRaw, ch.type) : contentRaw;
    const content = track ? withShortLength(tagged, env) : tagged;
    const limit = ch.type === 'telegram' && mediaUrl ? TELEGRAM_CAPTION_LIMIT : CONTENT_LIMIT[ch.type];
    // Bluesky counts what a person sees (an emoji is 1); Mastodon counts every link as 23 characters
    // Threads counts an emoji as the bytes it takes; LinkedIn counts UTF-16 units, which is what `.length` is
    const length = ch.type === 'bluesky' ? graphemeLength(content) : ch.type === 'mastodon' ? mastodonLength(content) : ch.type === 'threads' ? threadsLength(content) : content.length;
    if (length > limit) {
      const why = ch.type === 'telegram' && mediaUrl ? ' when the post has an image' : '';
      return bad(fail(400, `Text is too long for ${ch.type}${why}: ${length}/${limit} characters`));
    }
    if (ch.type === 'bluesky') {
      if (utf8Length(content) > BLUESKY_TEXT_MAX_BYTES) return bad(fail(400, 'Text is too long for bluesky: too many emoji or symbols'));
      if (mediaUrl && mediaKindFromUrl(mediaUrl) === 'video' && !/\.(mp4|m4v)$/i.test(new URL(mediaUrl).pathname)) return bad(fail(400, 'Bluesky takes MP4 videos only. Export the video as MP4 or remove Bluesky from the channels.'));
    }
    if (ch.type === 'linkedin' && mediaUrl && mediaKindFromUrl(mediaUrl) === 'video') {
      return bad(fail(400, 'LinkedIn posts with video are not supported yet. Attach an image or remove the media.'));
    }
    if ((ch.type === 'devto' || ch.type === 'slack' || ch.type === 'hashnode') && mediaUrl && mediaKindFromUrl(mediaUrl) === 'video') {
      return bad(fail(400, `${{ devto: 'Dev.to', slack: 'Slack', hashnode: 'Hashnode' }[ch.type]} posts with video are not supported yet. Attach an image or remove the media.`));
    }
    if (ch.type === 'reddit' && (content.replace(/\r\n/g, '\n').trim().split('\n')[0] ?? '').replace(/^#+\s*/, '').trim().length > 300) {
      return bad(fail(400, 'For Reddit the first line is the post title and can be at most 300 characters.'));
    }
    if (ch.type === 'instagram') {
      if (!mediaUrl) return bad(fail(400, 'Instagram needs a picture or a video: it has no text-only posts. Attach one or remove Instagram from the channels.'));
      if (!instagramMediaOk(mediaUrl)) return bad(fail(400, 'Instagram takes JPEG pictures only. Attach a .jpg picture or a video.'));
    }
    if (ch.type === 'pinterest') {
      if (!mediaUrl) return bad(fail(400, 'A Pinterest pin needs a picture. Attach an image or remove Pinterest from the channels.'));
      if (mediaKindFromUrl(mediaUrl) === 'video') return bad(fail(400, 'Pinterest pins with video are not supported yet. Attach an image.'));
      if ((content.replace(/\r\n/g, '\n').trim().split('\n')[0] ?? '').replace(/^#+\s*/, '').trim().length > 100) return bad(fail(400, 'For Pinterest the first line is the pin title and can be at most 100 characters.'));
    }
    if (ch.type === 'vane' && mediaUrl && !isOwnImageUrl(mediaUrl)) {
      return bad(fail(400, 'A post on your Vane profile can carry one picture from your Library. Upload the picture there, or remove it.'));
    }
  }

  return { ok: true, v: { content: contentRaw, mediaUrl, mediaAlt, channels: owned, scheduledAt, now, utm, track } };
}

export type InsertResult =
  | { ok: true; groupId: string; posts: { id: string; channelId: string; status: 'scheduled' }[] }
  | { ok: false };

/**
 * Writes one row per channel (all sharing a group_id) in a single D1 batch: all-or-nothing.
 * `extra` builds statements that must succeed or fail together with the posts (the usage log row, the stored
 * Idempotency-Key answer); it is given the group id and the posts it will be written next to.
 */
export async function insertPostGroup(
  env: Env,
  userId: string,
  v: ValidatedPost,
  extra: (groupId: string, posts: { id: string; channelId: string; status: 'scheduled' }[]) => D1PreparedStatement[] = () => [],
): Promise<InsertResult> {
  const groupId = crypto.randomUUID();
  const mediaKeys = mediaKeysOf(v.mediaUrl, v.mediaAlt);
  const insert = env.DB.prepare(
    `INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'scheduled', ?8, ?8)`,
  );
  const posts = v.channels.map((ch) => ({ id: crypto.randomUUID(), channelId: ch.id, status: 'scheduled' as const }));

  const linkStmts: D1PreparedStatement[] = [];
  const rows = posts.map((p) => {
    const type = v.channels.find((c) => c.id === p.channelId)?.type ?? '';
    let text = contentFor(v, type);
    if (v.track) {
      const t = trackStatements(env, userId, groupId, type, v.content, v.now, v.utm);
      text = t.text;
      linkStmts.push(...t.stmts);
    }
    return insert.bind(p.id, groupId, userId, p.channelId, text, mediaKeys, v.scheduledAt, v.now);
  });

  try {
    await env.DB.batch([...linkStmts, ...rows, ...extra(groupId, posts)]);
  } catch (err) {
    console.error('post insert failed', err instanceof Error ? err.message : 'unknown');
    return { ok: false };
  }
  // hashtags: the rows that are on the author's own page go to the tag index (never fails the post; the backfill catches up)
  await indexNewPosts(env, posts.filter((p) => v.channels.find((c) => c.id === p.channelId)?.type === 'vane').map((p) => ({ id: p.id, content: contentFor(v, 'vane'), at: v.scheduledAt })));
  return { ok: true, groupId, posts };
}

/**
 * The plan's dashboard quota for a post made in a dashboard (also used by "announce this video"): a HARD stop. Past the quota nothing is
 * created: 402 quota_exceeded with the reset date and where to add funds; or, when the account switched paying for extra use on and
 * the prepaid balance covers the price, the price is taken from the balance. Taken BEFORE saving, in one statement, so two parallel
 * posts cannot both use the last unit or spend the same money. The rules and the SQL are in lib/usage.ts (reservePosts) and lib/postgate.ts.
 */
export async function takeUiQuota(env: Env, userId: string, units: number): Promise<{ ok: true; reservation: Extract<Reservation, { ok: true }> | null } | { ok: false; response: Response }> {
  const gate = await gateUiPost(env, userId, nowSeconds(), units);
  return gate.ok ? { ok: true, reservation: gate.reservation } : { ok: false, response: gate.response };
}

/** The audit row of an extra dashboard post (it is what a refund is looked up by); nothing for a post inside the quota. */
export function uiChargeLog(env: Env, userId: string, reservation: Extract<Reservation, { ok: true }> | null, units: number): (groupId: string) => D1PreparedStatement[] {
  return (groupId) =>
    reservation && reservation.overage
      ? [usageLogStatement(env, { userId, keyId: null, units, overage: true, costMicro: reservation.costMicro, ref: groupId, now: nowSeconds(), source: 'ui' })]
      : [];
}

/** After saving: a post that was not saved gives its unit (and its money, if it was paid for) back. */
export async function settleUiQuota(env: Env, userId: string, reservation: Extract<Reservation, { ok: true }> | null, units: number, saved: boolean): Promise<void> {
  if (!saved && reservation) await releaseApiPost(env, userId, reservation, units);
}

export const handleCreatePost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;

  const checked = await validateCreatePost(env, auth.userId, parsed.data);
  if (!checked.ok) return checked.response;
  const v = checked.v;

  const units = postUnits(v.channels.length);
  const quota = await takeUiQuota(env, auth.userId, units);
  if (!quota.ok) return quota.response;

  const saved = await insertPostGroup(env, auth.userId, v, uiChargeLog(env, auth.userId, quota.reservation, units));
  await settleUiQuota(env, auth.userId, quota.reservation, units, saved.ok);
  if (!saved.ok) return fail(500, 'Could not schedule the post. Please try again.');

  return json({ ok: true, groupId: saved.groupId, scheduledAt: v.scheduledAt, posts: saved.posts }, 201);
};
