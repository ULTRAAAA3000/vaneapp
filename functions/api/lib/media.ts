/** The most characters a description (alt text) may have: what every network that takes one accepts. */
export const ALT_MAX = 1000;

/** What goes into posts.media_keys: the address of the file and, when there is one, its description as a second entry: ["https://…", {"alt":"…"}]. */
export const mediaKeysOf = (url: string | null, alt?: string | null): string => JSON.stringify(url ? (alt ? [url, { alt }] : [url]) : []);

export function altOf(mediaKeys: string): string {
  try {
    const e = (JSON.parse(mediaKeys) as unknown[])[1] as { alt?: unknown } | undefined;
    return typeof e?.alt === 'string' ? e.alt.slice(0, ALT_MAX) : '';
  } catch {
    return '';
  }
}

/** Shared knowledge about the kinds of media a post can carry. */
export type MediaKind = 'image' | 'video';

const VIDEO_EXT = /\.(mp4|mov|m4v)$/i;

/**
 * Decides photo vs video from the file extension in the URL path (query/fragment ignored).
 * Our own uploads always carry the right extension; for external links this is the best signal
 * we have without downloading the file.
 */
export function mediaKindFromUrl(url: string): MediaKind {
  try {
    return VIDEO_EXT.test(new URL(url).pathname) ? 'video' : 'image';
  } catch {
    return 'image';
  }
}
