/**
 * Whose page views count as visitors. Cloudflare runs its own browsers and probes against every site behind it (Observatory and
 * Lighthouse runs, the URL scanner, Browser Rendering, health checks, Always Online). Some of them send an ordinary Chrome User-Agent,
 * so the User-Agent test in api/track.ts misses them, but they all come from Cloudflare's own networks. Those views are not people:
 * they are dropped when the beacon arrives (isNonHuman), and the same rule is applied to the rows already stored (HUMAN_VIEWS), so the
 * Overview, the funnel and the Traffic tab show people only, for the past as well as for new visits.
 *
 * One cost: WARP users also leave from AS13335, so a person on Cloudflare's own VPN is not counted either. That is a small, known loss
 * against traffic that was filling the numbers.
 */
import type { Client } from './guard';

/** Cloudflare's autonomous systems (Cloudflare, Cloudflare London, Cloudflare Asia, Cloudflare Inc.). */
export const CLOUDFLARE_ASNS: readonly number[] = [13335, 209242, 132892, 394536];

/** The probe's own name (Cloudflare-Healthchecks, Cloudflare-AlwaysOnline, CloudflareRadarURLScanner …) or the network's name. */
const CLOUDFLARE_NAME = /cloudflare/i;

/** True for a request that comes from Cloudflare's own tooling rather than from a visitor. */
export const isNonHuman = (c: Pick<Client, 'asn' | 'asOrg' | 'ua'>): boolean =>
  (c.asn !== null && CLOUDFLARE_ASNS.includes(c.asn)) || CLOUDFLARE_NAME.test(c.asOrg) || CLOUDFLARE_NAME.test(c.ua);

/** SQL for web_views that keeps the rows of people; `alias` is the table's alias when the query has one. A view with no network recorded stays in. */
export const humanViews = (alias = ''): string => `(${alias}asn IS NULL OR ${alias}asn NOT IN (${CLOUDFLARE_ASNS.join(', ')}))`;
export const HUMAN_VIEWS = humanViews();
