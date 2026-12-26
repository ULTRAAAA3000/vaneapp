/**
 * Bluesky (AT Protocol) integration.
 *
 *   validateBlueskyAccount(identifier, appPassword)  → is this a real account, and does the app password work?
 *   openBlueskySession(creds)                        → a short-lived session (the cron worker opens one per channel per run)
 *   sendBlueskyPost(session, content, mediaUrl?)     → app.bsky.feed.post, with links made clickable and one image or video
 *   loadBlueskyCreds(encrypted, encryptionKey)       → decrypts what handleAddChannel saved
 *
 * Security notes
 *  - Only an APP PASSWORD is ever accepted (Bluesky → Settings → Privacy and security → App passwords).
 *    A normal account password has a different shape and is refused, so a user can't hand us the key to their whole account by mistake.
 *    An app password cannot change the account, reach DMs or manage other app passwords, and the user can revoke it any time.
 *  - The app password is stored encrypted like every channel secret and is never logged or returned.
 *  - Only the official service (bsky.social) is called. A user-supplied server address would turn this into a request-forwarding tool.
 *  - Every call has a hard timeout so a slow Bluesky can't hang a request or the cron worker.
 *
 * This file is NOT a route: it only exports helpers (Pages ignores files without onRequest*).
 */
import { decryptToken } from '../lib/crypto';
import { mediaKindFromUrl } from '../lib/media';
import { downloadImage, downloadVideo, newWaitBudget, waitWithin, type WaitBudget } from '../lib/remoteimage';
import { videoSize } from '../lib/videoframes';
import { utf8Length } from '../lib/text';

export const BLUESKY_SERVICE = 'https://bsky.social';
export const BLUESKY_TEXT_LIMIT = 300;        // graphemes
export const BLUESKY_TEXT_MAX_BYTES = 3000;   // the protocol also caps the UTF-8 size
export const BLUESKY_IMAGE_MAX_BYTES = 1_000_000;
export const BLUESKY_VIDEO_MAX_BYTES = 100_000_000;
const VIDEO_SERVICE = 'https://video.bsky.app';

const TIMEOUT_MS = 10_000;
const IMAGE_TIMEOUT_MS = 20_000;
const VIDEO_TIMEOUT_MS = 120_000;
const VIDEO_WAIT_MS = 75_000;     // how long one post waits for Bluesky to process its video; after that it is tried again

// ───────────────────────── input validation ─────────────────────────
const APP_PASSWORD_RE = /^[a-z0-9]{4}(?:-[a-z0-9]{4}){3}$/i;
const HANDLE_RE = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const isAppPassword = (v: unknown): v is string => typeof v === 'string' && APP_PASSWORD_RE.test(v.trim());

/** "@Alice.bsky.social", "alice.bsky.social" or a pasted bsky.app profile link → "alice.bsky.social". */
export function normalizeHandle(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase();
  const link = /^(?:https?:\/\/)?bsky\.app\/profile\/([^/?#]+)\/?$/.exec(s);
  if (link) s = link[1];
  s = s.replace(/^@/, '');
  return HANDLE_RE.test(s) ? s : null;
}

// ───────────────────────── low-level call ─────────────────────────
type BskyOk<T> = { ok: true; data: T };
type BskyErr = { ok: false; status: number; message: string; retryAfter?: number; network?: boolean; data?: unknown };

/** Seconds to wait, from the standard Retry-After header or Bluesky's ratelimit-reset (an epoch second). */
function waitFrom(res: Response): number | undefined {
  const ra = Number(res.headers.get('retry-after'));
  if (Number.isFinite(ra) && ra > 0) return Math.ceil(ra);
  const reset = Number(res.headers.get('ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return Math.max(1, Math.ceil(reset - Date.now() / 1000));
  return undefined;
}

async function xrpc<T>(
  nsid: string,
  init: { jwt?: string; json?: unknown; bytes?: ArrayBuffer; contentType?: string; /** a GET with these parameters, or a POST that has them in its address */ query?: Record<string, string>; get?: boolean; service?: string },
  timeoutMs = TIMEOUT_MS,
): Promise<BskyOk<T> | BskyErr> {
  const headers: Record<string, string> = {};
  if (init.jwt) headers.Authorization = `Bearer ${init.jwt}`;
  let body: BodyInit | undefined;
  if (init.bytes) {
    headers['Content-Type'] = init.contentType ?? 'application/octet-stream';
    body = init.bytes;
  } else if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetch(`${init.service ?? BLUESKY_SERVICE}/xrpc/${nsid}${init.query ? `?${new URLSearchParams(init.query)}` : ''}`, { method: init.get ? 'GET' : 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { ok: false, status: 0, message: timedOut ? 'Bluesky did not answer in time' : 'Network error', network: true };
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (res.ok) return { ok: true, data: data as T };
  const message = typeof (data as { message?: unknown } | null)?.message === 'string' ? (data as { message: string }).message : `HTTP ${res.status}`;
  return { ok: false, status: res.status, message: message.slice(0, 200), retryAfter: waitFrom(res), data };
}

// ───────────────────────── sessions ─────────────────────────
export interface BlueskyCreds { identifier: string; did: string; appPassword: string }
export interface BlueskySession { did: string; handle: string; jwt: string; /** the server that holds the account; the video service needs its name */ pds?: string }

function pdsHost(didDoc: unknown): string | undefined {
  const list = (didDoc as { service?: unknown } | null | undefined)?.service;
  const s = Array.isArray(list) ? (list as { id?: unknown; serviceEndpoint?: unknown }[]).find((x) => typeof x?.id === 'string' && x.id.endsWith('#atproto_pds')) : undefined;
  try { return typeof s?.serviceEndpoint === 'string' ? new URL(s.serviceEndpoint).host : undefined; } catch { return undefined; }
}

export type SessionResult =
  | { ok: true; session: BlueskySession }
  | { ok: false; code: 'bad_login' | 'rate_limited' | 'network'; error: string; retryAfter?: number };

export async function openBlueskySession(identifier: string, appPassword: string): Promise<SessionResult> {
  const r = await xrpc<{ accessJwt: string; did: string; handle: string; didDoc?: unknown }>('com.atproto.server.createSession', { json: { identifier, password: appPassword } });
  if (r.ok) return { ok: true, session: { did: r.data.did, handle: r.data.handle, jwt: r.data.accessJwt, pds: pdsHost(r.data.didDoc) } };
  if (r.network || r.status >= 500) return { ok: false, code: 'network', error: 'Could not reach Bluesky. Try again in a moment.' };
  if (r.status === 429) return { ok: false, code: 'rate_limited', error: 'Bluesky is rate limiting sign-ins. Try again shortly.', retryAfter: r.retryAfter };
  return { ok: false, code: 'bad_login', error: 'Bluesky did not accept this handle and app password.' };
}

export type BlueskyValidation =
  | { ok: true; did: string; handle: string }
  | { ok: false; code: 'bad_input' | 'bad_login' | 'rate_limited' | 'network'; error: string };

export async function validateBlueskyAccount(identifier: unknown, appPassword: unknown): Promise<BlueskyValidation> {
  const handle = normalizeHandle(identifier);
  if (!handle) return { ok: false, code: 'bad_input', error: 'Enter your Bluesky handle, like alice.bsky.social.' };
  if (!isAppPassword(appPassword)) {
    return { ok: false, code: 'bad_input', error: 'That is not an app password. Create one in Bluesky → Settings → Privacy and security → App passwords. It looks like xxxx-xxxx-xxxx-xxxx. Never use your normal password.' };
  }
  const s = await openBlueskySession(handle, appPassword.trim());
  if (!s.ok) return { ok: false, code: s.code, error: s.error };
  return { ok: true, did: s.session.did, handle: s.session.handle };
}

// ───────────────────────── credentials ─────────────────────────
export async function loadBlueskyCreds(encrypted: string, encryptionKey: string | undefined): Promise<BlueskyCreds | null> {
  if (!encryptionKey) return null;
  try {
    const p = JSON.parse(await decryptToken(encrypted, encryptionKey));
    if (typeof p?.identifier !== 'string' || typeof p?.did !== 'string' || typeof p?.appPassword !== 'string') return null;
    return { identifier: p.identifier, did: p.did, appPassword: p.appPassword };
  } catch {
    return null;
  }
}

/** Does this user already have this account connected? Returns the channel's display name, or null. */
export async function findDuplicateBlueskyChannel(db: D1Database, encryptionKey: string | undefined, userId: string, did: string): Promise<string | null> {
  const { results } = await db
    .prepare(`SELECT name, credentials FROM channels WHERE user_id = ?1 AND type = 'bluesky' LIMIT 200`)
    .bind(userId)
    .all<{ name: string; credentials: string }>();
  for (const row of results) {
    const c = await loadBlueskyCreds(row.credentials, encryptionKey);
    if (c && c.did === did) return row.name;
  }
  return null;
}

// ───────────────────────── rich text ─────────────────────────
interface Facet {
  index: { byteStart: number; byteEnd: number };
  features: ({ $type: 'app.bsky.richtext.facet#link'; uri: string } | { $type: 'app.bsky.richtext.facet#tag'; tag: string })[];
}

const enc = new TextEncoder();
const URL_RE = /https?:\/\/[^\s]+/g;
const TAG_RE = /(^|\s)#([^\s#.,;:!?'"()[\]{}<>]{1,63})/g;

/**
 * Bluesky does not turn links or #tags into links by itself: the post must say which byte ranges are links.
 * Offsets are UTF-8 BYTES, not characters (that is how the protocol counts).
 */
export function buildFacets(text: string): Facet[] {
  const facets: Facet[] = [];
  const byteOffset = (charIndex: number) => enc.encode(text.slice(0, charIndex)).length;

  for (const m of text.matchAll(URL_RE)) {
    const uri = m[0].replace(/[.,;:!?)\]}'"]+$/, '');   // a full stop after a link is not part of it
    try {
      new URL(uri);
    } catch {
      continue;
    }
    const start = m.index!;
    facets.push({ index: { byteStart: byteOffset(start), byteEnd: byteOffset(start + uri.length) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri }] });
  }
  for (const m of text.matchAll(TAG_RE)) {
    const start = m.index! + m[1].length;
    const end = start + 1 + m[2].length;
    if (facets.some((f) => f.index.byteStart < byteOffset(end) && byteOffset(start) < f.index.byteEnd)) continue;   // inside a link
    if (/^\d+$/.test(m[2])) continue;                                                                                // "#1" is a number, not a tag
    facets.push({ index: { byteStart: byteOffset(start), byteEnd: byteOffset(end) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: m[2] }] });
  }
  return facets.sort((a, b) => a.index.byteStart - b.index.byteStart);
}

// ───────────────────────── send ─────────────────────────
export type BlueskySend =
  | { ok: true; uri: string }
  | { ok: false; error: string; retryable: boolean; retryAfter?: number };

interface VideoJob { jobId?: string; state?: string; blob?: unknown; error?: string; message?: string }
const jobOf = (d: unknown): VideoJob => ((d as { jobStatus?: VideoJob } | null)?.jobStatus ?? (d as VideoJob | null) ?? {});

/**
 * A video goes through Bluesky's video service: it processes the file, stores it on the account's own server and gives back the blob to put in the
 * post. A file it has seen before (a second try of the same post) is answered with 409 and the job it already has, so nothing is processed twice.
 */
async function uploadVideo(session: BlueskySession, mediaUrl: string, budget: WaitBudget): Promise<{ ok: true; embed: Record<string, unknown> } | Extract<BlueskySend, { ok: false }>> {
  const bad = (error: string, retryable: boolean) => ({ ok: false as const, error, retryable });
  const file = await downloadVideo(mediaUrl, { maxBytes: BLUESKY_VIDEO_MAX_BYTES, label: 'Bluesky', maxLabel: '100 MB' });
  if (!file.ok) return bad(file.error, file.retryable);
  if (file.contentType !== 'video/mp4') return bad('Bluesky takes MP4 videos only.', false);
  const size = videoSize(new Uint8Array(file.bytes));

  const auth = await xrpc<{ token?: unknown }>('com.atproto.server.getServiceAuth', {
    jwt: session.jwt, get: true,
    query: { aud: `did:web:${session.pds ?? 'bsky.social'}`, lxm: 'com.atproto.repo.uploadBlob', exp: String(Math.floor(Date.now() / 1000) + 30 * 60) },
  });
  if (!auth.ok) return failure(auth);
  if (typeof auth.data?.token !== 'string') return bad('Bluesky did not allow the video upload.', true);

  const up = await xrpc<unknown>('app.bsky.video.uploadVideo', { jwt: auth.data.token, service: VIDEO_SERVICE, query: { did: session.did, name: `${crypto.randomUUID()}.mp4` }, bytes: file.bytes, contentType: 'video/mp4' }, VIDEO_TIMEOUT_MS);
  let job = jobOf(up.ok ? up.data : up.data ?? null);
  if (!up.ok && !(up.status === 409 && (job.jobId || job.blob))) {
    if (up.network || up.status === 429 || up.status >= 500) return failure(up);
    const why = job.message || job.error || up.message;
    return bad(/unconfirmed|verif|confirm/i.test(why) ? 'Bluesky takes videos only from accounts with a confirmed email. Confirm the email in Bluesky and schedule the post again.' : `Bluesky did not accept the video: ${why.slice(0, 160)}`, false);
  }
  const jobId = job.jobId;
  const own = { leftMs: VIDEO_WAIT_MS };
  while (!job.blob) {
    if (!jobId) return bad('Bluesky did not accept the video.', true);
    const s = await xrpc<unknown>('app.bsky.video.getJobStatus', { service: VIDEO_SERVICE, get: true, query: { jobId } });
    if (s.ok) job = jobOf(s.data);
    else if (!s.network && s.status < 500 && s.status !== 429) return bad(`Bluesky could not process the video: ${s.message}`, false);
    if (job.blob) break;                                          // a video it already knew is "failed: already_exists", but with its blob
    if (job.state === 'JOB_STATE_FAILED') return bad(`Bluesky could not process the video: ${(job.message || job.error || 'unknown reason').slice(0, 160)}`, false);
    if (!(await waitWithin(budget, 3000, own))) return bad('Bluesky is still processing the video.', true);
  }
  return { ok: true, embed: { $type: 'app.bsky.embed.video', video: job.blob, ...(size ? { aspectRatio: size } : {}) } };
}

export async function sendBlueskyPost(session: BlueskySession, content: string, mediaUrl?: string, budget: WaitBudget = newWaitBudget(), alt = ''): Promise<BlueskySend> {
  if (utf8Length(content) > BLUESKY_TEXT_MAX_BYTES) return { ok: false, error: 'The text is too long for Bluesky.', retryable: false };

  const record: Record<string, unknown> = { $type: 'app.bsky.feed.post', text: content, createdAt: new Date().toISOString() };
  const facets = buildFacets(content);
  if (facets.length) record.facets = facets;

  if (mediaUrl && mediaKindFromUrl(mediaUrl) === 'video') {
    const v = await uploadVideo(session, mediaUrl, budget);
    if (!v.ok) return v;
    record.embed = alt ? { ...v.embed, alt } : v.embed;
  } else if (mediaUrl) {
    const img = await downloadImage(mediaUrl, { maxBytes: BLUESKY_IMAGE_MAX_BYTES, label: 'Bluesky', maxLabel: '1 MB' });
    if (!img.ok) return { ok: false, error: img.error, retryable: img.retryable };
    const up = await xrpc<{ blob: unknown }>('com.atproto.repo.uploadBlob', { jwt: session.jwt, bytes: img.bytes, contentType: img.contentType }, IMAGE_TIMEOUT_MS);
    if (!up.ok) return failure(up);
    record.embed = { $type: 'app.bsky.embed.images', images: [{ alt, image: up.data.blob }] };
  }

  const r = await xrpc<{ uri: string }>('com.atproto.repo.createRecord', { jwt: session.jwt, json: { repo: session.did, collection: 'app.bsky.feed.post', record } });
  if (!r.ok) return failure(r);
  return { ok: true, uri: r.data.uri };
}

function failure(e: BskyErr): { ok: false; error: string; retryable: boolean; retryAfter?: number } {
  if (e.network) return { ok: false, error: e.message, retryable: true };
  if (e.status === 429) return { ok: false, error: 'Bluesky is rate limiting this account.', retryable: true, retryAfter: e.retryAfter };
  if (e.status >= 500) return { ok: false, error: 'Bluesky had a temporary error.', retryable: true };
  if (e.status === 401 || e.status === 403) return { ok: false, error: 'Bluesky refused the saved app password. Reconnect the account.', retryable: false };
  return { ok: false, error: `Bluesky rejected the post: ${e.message}`, retryable: false };
}
