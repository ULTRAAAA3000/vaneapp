/**
 * Downloads an image or a video for a network that wants the bytes itself (Bluesky, Mastodon, Discord). Telegram fetches the link on its side, so it does not use this.
 *
 * The link is a Vane upload or any public https URL, so: https only, no redirects, a hard timeout, and a hard size cap
 * (the body is read in pieces and dropped as soon as it passes the cap).
 */
import { isValidMediaUrl } from '../channels/telegram';

const TIMEOUT_MS = 20_000;
const VIDEO_TIMEOUT_MS = 60_000;
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];

export type ImageResult =
  | { ok: true; bytes: ArrayBuffer; contentType: string }
  | { ok: false; error: string; retryable: boolean };

type Limits = { maxBytes: number; label: string; maxLabel: string };
export const downloadImage = (url: string, opts: Limits): Promise<ImageResult> => download(url, opts, 'image');
export const downloadVideo = (url: string, opts: Limits): Promise<ImageResult> => download(url, opts, 'video');

async function download(url: string, opts: Limits, kind: 'image' | 'video'): Promise<ImageResult> {
  if (!isValidMediaUrl(url)) return { ok: false, error: `The attached ${kind} link is invalid.`, retryable: false };
  let res: Response;
  try {
    res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(kind === 'video' ? VIDEO_TIMEOUT_MS : TIMEOUT_MS) });   // Workers have no redirect: 'error'; a 3xx is refused below
  } catch {
    return { ok: false, error: `Could not download the attached ${kind}.`, retryable: true };
  }
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => undefined);
    return { ok: false, error: `The attached ${kind} link redirects to another address. Use the direct link to the ${kind}.`, retryable: false };
  }
  if (!res.ok) return { ok: false, error: `The attached ${kind} could not be downloaded (HTTP ${res.status}).`, retryable: res.status >= 500 || res.status === 429 };
  const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!(kind === 'video' ? VIDEO_TYPES : TYPES).includes(contentType)) return { ok: false, error: kind === 'video' ? `${opts.label} takes MP4 or MOV videos.` : `${opts.label} takes JPEG, PNG, WebP or GIF images.`, retryable: false };
  const tooBig = { ok: false as const, error: `The ${kind} is larger than ${opts.label} allows (${opts.maxLabel}). Use a smaller ${kind}.`, retryable: false };
  if (Number(res.headers.get('content-length')) > opts.maxBytes) return tooBig;

  const reader = res.body?.getReader();
  if (!reader) return { ok: false, error: `Could not download the attached ${kind}.`, retryable: true };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > opts.maxBytes) {
        await reader.cancel();
        return tooBig;
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, error: `Could not download the attached ${kind}.`, retryable: true };
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return { ok: true, bytes: bytes.buffer, contentType };
}

/**
 * A network needs some seconds to process a video before it can be posted. One run of the sender shares this allowance between all its posts,
 * so a few videos can never hold the run past the ten minutes after which a post counts as stuck. When it is used up, the post is simply tried again.
 */
export interface WaitBudget { leftMs: number }
export const newWaitBudget = (): WaitBudget => ({ leftMs: 240_000 });
/** Waits `ms` if the allowance (and this post's own share, `until`) has room for it. */
export async function waitWithin(budget: WaitBudget, ms: number, own: { leftMs: number }): Promise<boolean> {
  if (budget.leftMs < ms || own.leftMs < ms) return false;
  budget.leftMs -= ms; own.leftMs -= ms;
  await new Promise((r) => setTimeout(r, ms));
  return true;
}
