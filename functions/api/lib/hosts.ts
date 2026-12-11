/**
 * The hosts Vane runs on. One Pages project answers on all of them; the host decides WHICH product a visitor gets
 * (ECONOMY_AND_FINANCE.md §1: Vane Post = post.vaneapp.dev, Vane Studio = studio.vaneapp.dev).
 *
 *   vaneapp.dev / www   the site (landing page, sign-in). Its old /app and /studio links forward to the products' own hosts.
 *   post.vaneapp.dev    Vane Post: the posting dashboard
 *   studio.vaneapp.dev  Vane Studio: the video dashboard
 *   analytics.vaneapp.dev  Vane Analytics: results of your posts across networks (coming soon)
 *   workspace.vaneapp.dev  the Cowork workspace: boards, ideas, plan and team of a Cowork account
 *   feed.vaneapp.dev    Vane Feed: every author's public posts, one stream, newest first
 *   creator.vaneapp.dev Vane Creator: media kit, deals, weekly coach (its public pages /kit and /deal stay on vaneapp.dev)
 *   chat.vaneapp.dev    Vane Chat: messages between authors (the page /messages)
 *   inbox.vaneapp.dev   Vane Inbox: replies and mentions from your channels, answered from one list
 *   anything else       local dev (localhost) and *.pages.dev previews: nothing is rewritten, /app and /studio both work
 */
export const ROOT_DOMAIN = 'vaneapp.dev';

export type Site = 'apex' | 'post' | 'studio' | 'analytics' | 'workspace' | 'feed' | 'creator' | 'inbox' | 'chat' | 'other';

export function siteOf(hostname: string): Site {
  const h = hostname.toLowerCase();
  if (h === ROOT_DOMAIN || h === `www.${ROOT_DOMAIN}`) return 'apex';
  if (h === `post.${ROOT_DOMAIN}`) return 'post';
  if (h === `studio.${ROOT_DOMAIN}`) return 'studio';
  if (h === `analytics.${ROOT_DOMAIN}`) return 'analytics';
  if (h === `workspace.${ROOT_DOMAIN}`) return 'workspace';
  if (h === `feed.${ROOT_DOMAIN}`) return 'feed';
  if (h === `creator.${ROOT_DOMAIN}`) return 'creator';
  if (h === `inbox.${ROOT_DOMAIN}`) return 'inbox';
  if (h === `chat.${ROOT_DOMAIN}`) return 'chat';
  return 'other';
}

/** Absolute address of a product's own host. */
export const productUrl = (product: 'post' | 'studio' | 'analytics' | 'workspace' | 'feed' | 'creator' | 'inbox' | 'chat', path = '/'): string => `https://${product}.${ROOT_DOMAIN}${path}`;

/**
 * Where public video links live: Vane Studio's own host in production (even when the request came through the main site),
 * the request's own origin in local dev and previews.
 */
export const studioOrigin = (request: Request): string => {
  const url = new URL(request.url);
  return siteOf(url.hostname) === 'other' ? url.origin : `https://studio.${ROOT_DOMAIN}`;
};

/**
 * `; Domain=vaneapp.dev` on our own hosts, so ONE sign-in covers post. and studio. (they are the same site, so SameSite=Lax
 * still applies). Empty on local dev, where a host-only cookie is what works.
 */
export const cookieDomain = (hostname: string): string => (siteOf(hostname) === 'other' ? '' : `; Domain=${ROOT_DOMAIN}`);
