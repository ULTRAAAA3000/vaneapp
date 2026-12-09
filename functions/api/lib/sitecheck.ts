/**
 * Addresses written without https:// in a post ("vaneapp.dev/pricing", "example.com"): what counts as one, and whether the site exists.
 *
 * What counts (the same rules in public/assets/hashtags.js, which the page runs; scripts/sitelinks-unit.mjs runs both on the same examples):
 *   - name.tld[:port][/path] with ordinary ASCII labels and a top-level domain from SITE_TLDS (a short list of the common ones: "file.js", "e.g.",
 *     "v1.2" and "Node.js" are not addresses);
 *   - it starts a word: not after a letter, digit, _ . / : # & @ or - (so e-mails, "https://a.com" and "a.b.com" parts are never cut out of something else);
 *   - the closing punctuation of a sentence stays outside the link.
 * Whether the site exists is asked of the DNS, not of the site: a name that resolves to an address (A or AAAA) is a real site, so one that
 * answers a browser with "403" or an anti-bot page still gets its link, and nobody's server is ever called from here (no SSRF). The answer
 * is cached a day (a name that does not exist: an hour). Only a name that is known to exist becomes a link; when the DNS cannot be asked,
 * the text stays as it is.
 */
import type { Env } from '../../../types';

export const SITE_TLDS = [
  'com', 'net', 'org', 'io', 'dev', 'app', 'co', 'ai', 'me', 'info', 'biz', 'xyz', 'online', 'site', 'shop', 'store', 'tech', 'cloud', 'page', 'link', 'live',
  'blog', 'news', 'club', 'pro', 'art', 'design', 'studio', 'agency', 'digital', 'media', 'world', 'life', 'today', 'space', 'fun', 'top', 'vip', 'wiki',
  'ly', 'gg', 'tv', 'fm', 'to', 'cc', 'us', 'uk', 'de', 'fr', 'es', 'it', 'nl', 'ru', 'ua', 'pl', 'cz', 'sk', 'eu', 'ca', 'au', 'in', 'jp', 'kr', 'cn', 'br',
  'mx', 'ch', 'at', 'be', 'se', 'no', 'fi', 'dk', 'pt', 'gr', 'tr', 'il', 'ae', 'sa', 'za', 'nz', 'ie', 'hu', 'ro', 'bg', 'by', 'kz', 'lt', 'lv', 'ee', 'id',
] as const;

const TLD_ALT = [...SITE_TLDS].sort((a, b) => b.length - a.length).join('|');
const LABEL = '[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?';
/** 1 = what came before (not part of the address), 2 = the name, the rest is port and path. A new RegExp each time: it carries `lastIndex`. */
export const siteRe = (): RegExp =>
  new RegExp(`(^|[^\\p{L}\\p{N}_@./:#&-])((?:${LABEL}\\.)+(?:${TLD_ALT}))(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])(?::\\d{1,5})?(?:[/?][^\\s<>"']*)?`, 'gu');

const HOST_RE = new RegExp(`^(?:${LABEL}\\.)+(?:${TLD_ALT})$`);

/** `Example.COM` → `example.com`, or null when it is not a name this module would link. */
export function siteHost(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const h = raw.trim().toLowerCase();
  return h.length <= 253 && HOST_RE.test(h) ? h : null;
}

const DOH = 'https://cloudflare-dns.com/dns-query';
const ONE_DAY = 86400;
const ONE_HOUR = 3600;

/** true: resolves to an address · false: no such name · null: could not be asked. */
async function resolves(host: string): Promise<boolean | null> {
  try {
    for (const type of ['A', 'AAAA']) {
      const res = await fetch(`${DOH}?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      const d = (await res.json()) as { Status?: number; Answer?: { type: number }[] };
      if (d.Status !== 0 && d.Status !== 3) return null;          // SERVFAIL and the like: unknown, not "no such site"
      if (d.Status === 0 && (d.Answer ?? []).some((a) => a.type === 1 || a.type === 28)) return true;
      if (d.Status === 3) return false;
    }
    return false;                                                  // the name exists but points nowhere
  } catch {
    return null;
  }
}

/** Does this site exist? Cached; null when it could not be found out. */
export async function siteExists(host: string): Promise<boolean | null> {
  const cache = typeof caches !== 'undefined' ? ((caches as unknown as { default?: Cache }).default ?? null) : null;
  const key = new Request(`https://sitecheck.invalid/${host}`);
  try {
    const hit = cache ? await cache.match(key) : undefined;
    if (hit) return (await hit.text()) === '1';
  } catch { /* no cache: ask again */ }
  const found = await resolves(host);
  if (found !== null && cache) {
    try { await cache.put(key, new Response(found ? '1' : '0', { headers: { 'Cache-Control': `public, max-age=${found ? ONE_DAY : ONE_HOUR}` } })); } catch { /* fine */ }
  }
  return found;
}

export const MAX_SITES_PER_CALL = 10;

/** The answer for GET /api/feed/site?h=a.com,b.io: { host: true|false } for every name that could be found out (unknown ones are left out). */
export async function checkSites(_env: Pick<Env, 'DB'>, list: string): Promise<Record<string, boolean>> {
  const hosts = [...new Set(list.split(',').map(siteHost).filter((h): h is string => h !== null))].slice(0, MAX_SITES_PER_CALL);
  const out: Record<string, boolean> = {};
  await Promise.all(hosts.map(async (h) => { const f = await siteExists(h); if (f !== null) out[h] = f; }));
  return out;
}
