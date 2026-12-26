/**
 * Instagram posts for Vane Post (Instagram API with Instagram Login, host graph.instagram.com). Business and Creator accounts only.
 * The sign-in itself is the same as Studio's (../lib/instagram.ts, same Meta app, same two scopes), so one App Review covers both.
 *
 *   instagramPostBlob / loadInstagramCreds / instagramIdentity   the saved sign-in of a channel
 *   refreshInstagramToken(creds, now)                            long-lived token → another 60 days
 *   sendInstagramPost(creds, caption, mediaUrl)                  container → wait until ready → media_publish
 *
 * Instagram has no text-only posts: a post is one JPEG picture, or one video (it goes out as a Reel). Meta FETCHES the file from
 * its public https address. Creating a container is harmless to repeat, only the last call publishes, so an early retry never doubles a post.
 *
 * This file is NOT a route: it only exports helpers (Pages ignores files without onRequest*).
 */
import { decryptToken } from '../lib/crypto';
import { callJson, shortMessage, type CallErr } from '../lib/httpcall';
import type { InstagramCreds } from '../lib/instagram';
import { mediaKindFromUrl } from '../lib/media';

export const INSTAGRAM_TEXT_LIMIT = 2200;
/** Renew a token that has less than this left */
export const INSTAGRAM_RENEW_BEFORE_SECONDS = 20 * 24 * 3600;

const GRAPH = 'https://graph.instagram.com/v21.0';
// a picture is ready at once, a video takes a while: up to a minute here, then the post is tried again later
const CONTAINER_POLLS = 13;
const CONTAINER_POLL_MS = 5000;

/** Instagram takes JPEG pictures only (a video goes out as a Reel). */
export const instagramMediaOk = (url: string): boolean => {
  if (mediaKindFromUrl(url) === 'video') return true;
  try {
    return /\.jpe?g$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

export const instagramPostBlob = (c: InstagramCreds): Record<string, unknown> => ({ type: 'instagram', userId: c.userId, username: c.username, accessToken: c.accessToken, expiresAt: c.expiresAt });

export async function loadInstagramCreds(encrypted: string, encryptionKey: string | undefined): Promise<InstagramCreds | null> {
  if (!encryptionKey) return null;
  try {
    const p = JSON.parse(await decryptToken(encrypted, encryptionKey));
    if (typeof p?.accessToken !== 'string' || !p.accessToken || typeof p?.userId !== 'string' || !/^\d{3,30}$/.test(p.userId)) return null;
    return { userId: p.userId, username: typeof p.username === 'string' ? p.username : '', accessToken: p.accessToken, expiresAt: typeof p.expiresAt === 'number' ? p.expiresAt : 0 };
  } catch {
    return null;
  }
}

/** Which Instagram account a saved channel belongs to ("Reconnect" renews it instead of adding a second one). */
export const instagramIdentity = async (encrypted: string, encryptionKey: string | undefined): Promise<string | null> =>
  (await loadInstagramCreds(encrypted, encryptionKey))?.userId ?? null;

/** A fresh long-lived token (60 more days), or null (too young, expired, revoked, no answer). */
export async function refreshInstagramToken(creds: InstagramCreds, now: number): Promise<InstagramCreds | null> {
  const r = await callJson<{ access_token?: unknown; expires_in?: unknown }>(
    `https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: creds.accessToken }).toString()}`,
  );
  if (!r.ok) return null;
  const token = r.data?.access_token;
  if (typeof token !== 'string' || !token) return null;
  const life = typeof r.data.expires_in === 'number' && r.data.expires_in > 0 ? r.data.expires_in : 60 * 24 * 3600;
  return { ...creds, accessToken: token, expiresAt: now + life };
}

export type InstagramSend =
  | { ok: true; id: string; url: string }
  | { ok: false; error: string; retryable: boolean; retryAfter?: number };

const fail = (error: string, retryable: boolean, retryAfter?: number): Extract<InstagramSend, { ok: false }> => ({ ok: false, error, retryable, retryAfter });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);

function failure(e: CallErr): Extract<InstagramSend, { ok: false }> {
  const err = (e.data as { error?: { code?: unknown; error_user_msg?: unknown } } | null)?.error;
  const code = typeof err?.code === 'number' ? err.code : 0;
  if (e.network) return fail('Instagram did not answer in time.', true);
  if (e.status === 429 || RATE_LIMIT_CODES.has(code)) return fail('Instagram is rate limiting this account.', true, e.retryAfter);
  if (e.status >= 500 || code === 1 || code === 2) return fail('Instagram had a temporary error.', true);
  if (code === 190 || e.status === 401) return fail('Instagram no longer accepts the saved sign-in. Reconnect the account.', false);
  if (e.status === 403) return fail('Instagram did not allow this post. Reconnect the account and allow Vane to publish.', false);
  const human = typeof err?.error_user_msg === 'string' && err.error_user_msg ? err.error_user_msg.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200) : shortMessage(e.data, `HTTP ${e.status}`);
  return fail(`Instagram rejected the post: ${human}`, false);
}

export async function sendInstagramPost(creds: InstagramCreds, caption: string, mediaUrl: string | undefined, now = Math.floor(Date.now() / 1000), pollMs = CONTAINER_POLL_MS, alt = ''): Promise<InstagramSend> {
  if (creds.expiresAt && creds.expiresAt <= now) return fail('The Instagram sign-in has expired. Reconnect the account.', false);
  if (!mediaUrl) return fail('Instagram needs a picture or a video: it has no text-only posts.', false);
  if (!instagramMediaOk(mediaUrl)) return fail('Instagram takes JPEG pictures only. Attach a .jpg picture or a video.', false);
  const auth = { Authorization: `Bearer ${creds.accessToken}` };

  const form: Record<string, string> = mediaKindFromUrl(mediaUrl) === 'video'
    ? { media_type: 'REELS', video_url: mediaUrl, share_to_feed: 'true', caption }
    : { image_url: mediaUrl, caption, ...(alt ? { alt_text: alt } : {}) };   // Instagram takes a description for pictures only
  const made = await callJson<{ id?: unknown }>(`${GRAPH}/${creds.userId}/media`, { method: 'POST', headers: auth, form, timeoutMs: 30_000 });
  if (!made.ok) return failure(made);
  const container = made.data?.id;
  if (typeof container !== 'string' || !/^\d{3,40}$/.test(container)) return fail('Instagram did not accept the post.', true);

  let ready = false;
  for (let i = 0; i < CONTAINER_POLLS && !ready; i++) {
    const s = await callJson<{ status_code?: unknown; status?: unknown }>(`${GRAPH}/${container}?fields=status_code,status`, { headers: auth });
    if (s.ok) {
      const status = String(s.data?.status_code ?? '');
      if (status === 'FINISHED') ready = true;
      else if (status === 'ERROR' || status === 'EXPIRED') {
        return fail(`Instagram could not process the file${typeof s.data?.status === 'string' && s.data.status ? `: ${shortMessage({ message: s.data.status }, '')}` : '.'}`, false);
      }
    } else if (s.status >= 400 && s.status < 500 && s.status !== 429) {
      return failure(s);
    }
    if (!ready && i < CONTAINER_POLLS - 1) await sleep(pollMs);
  }
  if (!ready) return fail('Instagram is still processing the file.', true);

  const pub = await callJson<{ id?: unknown }>(`${GRAPH}/${creds.userId}/media_publish`, { method: 'POST', headers: auth, form: { creation_id: container }, timeoutMs: 30_000 });
  if (!pub.ok) return failure(pub);
  const id = pub.data?.id;
  if (typeof id !== 'string' || !id) return { ok: true, id: '', url: '' };

  // The public link; the post is already live, so a failure here is not an error.
  const link = await callJson<{ permalink?: unknown }>(`${GRAPH}/${id}?fields=permalink`, { headers: auth });
  const permalink = link.ok && typeof link.data?.permalink === 'string' ? link.data.permalink : '';
  return { ok: true, id, url: permalink };
}
