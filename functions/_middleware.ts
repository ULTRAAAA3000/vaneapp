/**
 * Host routing: which product a request belongs to is decided by the host (see api/lib/hosts.ts).
 *
 *   post.vaneapp.dev     /  → the posting dashboard (public/app.html).  /app → /.  The video API is not served here.
 *   studio.vaneapp.dev   /  → the video dashboard (public/studio.html). /studio → /.  Only the video API, sign-in and keys are served here.
 *   analytics.vaneapp.dev /  → the Analytics page (public/analytics.html). Only sign-in and the waitlist are served here for now.
 *   feed.vaneapp.dev     /  → the public posts feed (public/feed.html), /tag/<tag> → the same page showing one hashtag, /author/<handle> → the same page
 *                        showing one author's posts. Only the feed API (with its search), the tags API, likes, sign-in and the activity toasts (/api/activity/new) are served here.
 *   vaneapp.dev          the landing page; /app, /studio and /feed forward to the product hosts.  The API keeps working (existing integrations).
 *   localhost, *.pages.dev   untouched.
 *
 * Why also gate the API per host: the two dashboards are independent products. A page on studio. has no business
 * calling the posting endpoints and the other way round, so the host that does not own a route answers 404.
 * (The sign-in cookie is shared across both hosts, see lib/session.ts, so one login covers both.)
 *
 * public/_routes.json lists the only paths that reach this function, so plain static files never invoke it.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../types';
import { fail, failCode } from './api/lib/http';
import { betaModuleBlock } from './api/lib/beta';
import { guestModuleBlock } from './api/lib/guest';
import { moduleOfPath } from './api/lib/modules';
import { moduleOffFor } from './api/lib/moduleexceptions';
import { productUrl, ROOT_DOMAIN, siteOf } from './api/lib/hosts';
import { clientOf } from './api/lib/guard';
import { adminHidden, isAdminPath } from './api/lib/admin';
import { shieldAfter, shieldBefore, withApiHeaders } from './api/lib/shield';
import { profilePage } from './api/lib/publicprofile';
import { creatorPage } from './api/lib/creatorpages';

const VIDEO_API = ['/api/video/', '/api/v1/video/'];

/** What studio. may call: the video API, sign-in/out, and API keys (the video dashboard creates cvid_ keys). */
const STUDIO_API = [...VIDEO_API, '/api/auth/', '/api/search', '/api/keys', '/api/billing/plan', '/api/cowork/inbox'];

const ANALYTICS_API = ['/api/auth/', '/api/search', '/api/waitlist', '/api/groups', '/api/analytics/', '/api/cowork/inbox'];

/** What workspace. may call: sign-in, the whole Cowork API, the media files of posts and the plan state. */
const WORKSPACE_API = ['/api/auth/', '/api/search', '/api/cowork/', '/api/media/', '/api/billing/plan', '/api/analytics/'];

/** What creator. may call: sign-in, Creator's own API, the drafts and posts its weekly coach makes, link clicks and uploads. */
const CREATOR_API = ['/api/auth/', '/api/search', '/api/creator', '/api/drafts', '/api/posts', '/api/links', '/api/media/', '/api/billing/plan', '/api/modules'];
/** What inbox. may call: sign-in and the Inbox API. */
const INBOX_API = ['/api/auth/', '/api/search', '/api/groups', '/api/inbox', '/api/modules'];
/** What chat. may call: sign-in, the messages, follows and the activity it marks seen, and the media of attachments. */
const CHAT_API = ['/api/auth/', '/api/search', '/api/messages', '/api/activity', '/api/follows', '/api/media/', '/api/modules'];

const FEED_API = ['/api/auth/', '/api/search', '/api/feed', '/api/profile/like', '/api/profile/comments', '/api/profile/repost', '/api/follows', '/api/blocks', '/api/tags', '/api/activity/new'];

/** The page of one hashtag: /tag/<tag>. What counts as a tag is decided by the page and the API (a wrong one shows "not a hashtag"). */
const TAG_PAGE = /^\/tag\/[^/]{1,200}\/?$/;

/** The page of one author: /author/<handle> (a handle is 3 to 30 of a-z 0-9 _ -; the page and the API tell a wrong or hidden one: "not available"). */
const AUTHOR_PAGE = /^\/author\/[A-Za-z0-9_-]{3,30}\/?$/;

const startsWithAny = (path: string, prefixes: string[]): boolean => prefixes.some((p) => path === p.replace(/\/$/, '') || path.startsWith(p.endsWith('/') ? p : `${p}/`));

const route: PagesFunction<Env> = async ({ request, env, next }) => {
  const url = new URL(request.url);
  const site = siteOf(url.hostname);
  if (site === 'other') return next();

  const path = url.pathname;
  const page = request.method === 'GET' || request.method === 'HEAD';
  const here = (p: string): string => new URL(p, url).toString();
  const keepQuery = (target: string): string => target + url.search;   // /app?connect=mastodon&status=ok must survive the forward
  const rewrite = (p: string): Promise<Response> => env.ASSETS.fetch(new Request(here(p), request));

  // ── API: each host serves only what belongs to its product
  if (path.startsWith('/api/')) {
    if (site === 'post' && startsWithAny(path, VIDEO_API)) return fail(404, 'Not found');
    if (site === 'studio' && !startsWithAny(path, STUDIO_API)) return fail(404, 'Not found');
    if (site === 'analytics' && !startsWithAny(path, ANALYTICS_API)) return fail(404, 'Not found');
    if (site === 'workspace' && !startsWithAny(path, WORKSPACE_API)) return fail(404, 'Not found');
    if (site === 'feed' && !startsWithAny(path, FEED_API)) return fail(404, 'Not found');
    if (site === 'creator' && !startsWithAny(path, CREATOR_API)) return fail(404, 'Not found');
    if (site === 'inbox' && !startsWithAny(path, INBOX_API)) return fail(404, 'Not found');
    if (site === 'chat' && !startsWithAny(path, CHAT_API)) return fail(404, 'Not found');
    return next();
  }

  // ── pages
  if (!page) return next();
  // A profile page lives on the main site only. Opened on a product host (a relative link from the dashboard, a pasted address) it would
  // fall through to the landing page, so it goes to the main site instead; the module switch and the 404s are decided there.
  // Creator, Inbox and Chat live on their own hosts: /creator, /inbox and /messages anywhere else go there (their own host serves them at /)
  if (site !== 'creator' && path === '/creator') return Response.redirect(keepQuery(productUrl('creator')), 308);
  if (site !== 'inbox' && path === '/inbox') return Response.redirect(keepQuery(productUrl('inbox')), 308);
  if (site !== 'chat' && path === '/messages') return Response.redirect(keepQuery(productUrl('chat')), 308);   // the chat lives on chat.
  if (site === 'creator' || site === 'inbox' || site === 'chat') {
    const own = site === 'chat' ? '/messages' : `/${site}`;
    if (path === '/') return rewrite(own);
    if (path === own) return Response.redirect(keepQuery(here('/')), 308);
    if (/^\/(kit|deal)\//.test(path)) return Response.redirect(`https://${ROOT_DOMAIN}${path}${url.search}`, 308);   // the public media kit and deal pages stay on the main site
    if (path === '/app') return Response.redirect(keepQuery(productUrl('post')), 308);
    if (path === '/studio') return Response.redirect(keepQuery(productUrl('studio')), 308);
    if (path === '/analytics') return Response.redirect(productUrl('analytics'), 308);
    if (path === '/workspace') return Response.redirect(productUrl('workspace'), 308);
    if (path === '/feed') return Response.redirect(productUrl('feed'), 308);
    return next();
  }
  if (site !== 'apex' && path.length > 1 && path.charCodeAt(1) === 64) return Response.redirect(`https://${ROOT_DOMAIN}${path}${url.search}`, 302);   // charCodeAt(1) === 64: '@'
  if (site !== 'feed' && (TAG_PAGE.test(path) || AUTHOR_PAGE.test(path))) return Response.redirect(productUrl('feed', path), 308);
  if (site === 'post') {
    if (path === '/') return rewrite('/app');
    if (path === '/app') return Response.redirect(keepQuery(here('/')), 308);
    if (path === '/studio') return Response.redirect(keepQuery(productUrl('studio')), 308);
    if (path === '/analytics') return Response.redirect(productUrl('analytics'), 308);
    if (path === '/feed') return Response.redirect(productUrl('feed'), 308);
    if (path === '/workspace') return Response.redirect(productUrl('workspace'), 308);
  } else if (site === 'studio') {
    if (path === '/') return rewrite('/studio');
    if (path === '/studio') return Response.redirect(keepQuery(here('/')), 308);
    if (path === '/app') return Response.redirect(keepQuery(productUrl('post')), 308);
    if (path === '/analytics') return Response.redirect(productUrl('analytics'), 308);
    if (path === '/feed') return Response.redirect(productUrl('feed'), 308);
    if (path === '/workspace') return Response.redirect(productUrl('workspace'), 308);
  } else if (site === 'analytics') {
    if (path === '/') return rewrite('/analytics');
    if (path === '/analytics') return Response.redirect(here('/'), 308);
    if (path === '/app') return Response.redirect(keepQuery(productUrl('post')), 308);
    if (path === '/studio') return Response.redirect(keepQuery(productUrl('studio')), 308);
    if (path === '/feed') return Response.redirect(productUrl('feed'), 308);
    if (path === '/workspace') return Response.redirect(productUrl('workspace'), 308);
  } else if (site === 'feed') {
    if (path === '/') {
      if (await moduleOffFor(env, request, 'profile')) return fail(404, 'The feed is not available right now.');
      return rewrite('/feed');
    }
    if (TAG_PAGE.test(path) || AUTHOR_PAGE.test(path)) {
      if (await moduleOffFor(env, request, 'profile')) return fail(404, 'The feed is not available right now.');
      return rewrite('/feed');   // the page reads the tag or the author from its own address
    }
    if (path === '/feed') return Response.redirect(keepQuery(here('/')), 308);
    if (path === '/app') return Response.redirect(keepQuery(productUrl('post')), 308);
    if (path === '/studio') return Response.redirect(keepQuery(productUrl('studio')), 308);
    if (path === '/analytics') return Response.redirect(productUrl('analytics'), 308);
    if (path === '/workspace') return Response.redirect(productUrl('workspace'), 308);
  } else if (site === 'workspace') {
    if (path === '/') return rewrite('/workspace');
    if (path === '/workspace') return Response.redirect(keepQuery(here('/')), 308);
    if (path === '/app') return Response.redirect(keepQuery(productUrl('post')), 308);
    if (path === '/studio') return Response.redirect(keepQuery(productUrl('studio')), 308);
    if (path === '/analytics') return Response.redirect(productUrl('analytics'), 308);
    if (path === '/feed') return Response.redirect(productUrl('feed'), 308);
  } else {
    if (path.length > 1 && path.charCodeAt(1) === 64 && !(await moduleOffFor(env, request, 'profile'))) return profilePage(env, path.slice(2), url.search);   // charCodeAt(1) === 64: '@'
    const pub = /^\/(kit|deal)\/([A-Za-z0-9-]{3,64})\/?$/.exec(path);   // Creator's public pages (lib/creatorpages.ts): the media kit and the brand's status page
    if (pub) return creatorPage(env, request, pub[1] as 'kit' | 'deal', pub[2]);
    if (path === '/analytics') return Response.redirect(productUrl('analytics'), 308);
    if (path === '/app') return Response.redirect(keepQuery(productUrl('post')), 308);
    if (path === '/studio') return Response.redirect(keepQuery(productUrl('studio')), 308);
    if (path === '/feed') return Response.redirect(productUrl('feed'), 308);
    if (path === '/workspace') return Response.redirect(productUrl('workspace'), 308);
  }
  return next();
};

/**
 * Safety net for the API: anything a route throws (a missing table, a failing network call nobody caught) becomes a JSON answer with
 * a sentence the page can show, instead of the platform's own HTML error page ("Request failed (502)" in the dashboard). The real
 * reason goes to the log (Cloudflare → Pages → Functions → Real-time logs). Pages (non-API) keep their normal behaviour.
 */
/** Pages of the workspace, the analytics, the client approval and the client report run no inline script, so the browser is told to run none: a missed escape can then never become a stolen session. */
const STRICT_PATHS = ['/creator', '/inbox', '/workspace', '/approve', '/client-report', '/analytics', '/messages'];
function strictPages(res: Response, site: string, path: string): Response {
  const page = ((site === 'workspace' || site === 'analytics' || site === 'creator' || site === 'inbox' || site === 'chat') && path === '/') || STRICT_PATHS.some((p) => path === p || path === `${p}.html`);
  if (!page || !(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  const out = new Response(res.body, res);
  out.headers.append('Content-Security-Policy', "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  return out;
}

/**
 * Every product has its own host, and a browser caches each host's files apart, so switching product used to download the same
 * stylesheets again. On the product hosts the page's stylesheets and pictures are therefore taken from vaneapp.dev itself: fetched
 * once (immutable, versioned), they are already there when you open the next product. Scripts stay on the page's own host, so the
 * strict pages keep `script-src 'self'`.
 */
const SHARED_HOSTS = new Set(['post', 'studio', 'analytics', 'workspace', 'feed', 'creator', 'inbox', 'chat']);
function sharedAssets(res: Response, site: string): Response {
  if (!SHARED_HOSTS.has(site) || !(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  const abs = (v: string | null): string | null => (v && v.startsWith('/assets/') ? `https://${ROOT_DOMAIN}${v}` : null);
  return new HTMLRewriter()
    .on('link[rel="stylesheet"][href^="/assets/"]', { element(el) { const v = abs(el.getAttribute('href')); if (v) el.setAttribute('href', v); } })
    .on('link[rel~="icon"][href^="/"], link[rel="apple-touch-icon"]', { element(el) { const h = el.getAttribute('href'); if (h && h.startsWith('/')) el.setAttribute('href', `https://${ROOT_DOMAIN}${h}`); } })
    .on('img[src^="/assets/"]', { element(el) { const v = abs(el.getAttribute('src')); if (v) el.setAttribute('src', v); } })
    .transform(res);
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url);
  const isApi = url.pathname.startsWith('/api/');
  const client = clientOf(context.request);
  try {
    if (isAdminPath(url.pathname)) {
      const hidden = await adminHidden(context.env, context.request, url.pathname);
      if (hidden) {
        context.waitUntil(shieldAfter(context.env, context.request, url.pathname, 404, client));   // probing the admin counts as a strike
        return isApi ? withApiHeaders(hidden) : hidden;
      }
    }
    if (isApi) {
      // The shield (functions/api/lib/shield.ts): cheap refusals before any route code runs.
      const refused = await shieldBefore(context.env, context.request, url.pathname, client);
      if (refused) return withApiHeaders(refused);
      const module = moduleOfPath(url.pathname);
      if (module && (await moduleOffFor(context.env, context.request, module))) {   // off in /admin → Modules, unless this account is on the exceptions list
        return withApiHeaders(failCode(503, 'module_disabled', 'This module is not available right now. Please check back later.', { module }));
      }
      if (module) {
        const locked = await betaModuleBlock(context.env, context.request, module);   // locked for Beta accounts in /admin → Beta
        if (locked) return withApiHeaders(locked);
        const guestLocked = await guestModuleBlock(context.env, context.request, module);   // locked for Guest accounts in /admin → Guests
        if (guestLocked) return withApiHeaders(guestLocked);
      }
    }
    const res = await route(context);
    if (!isApi) { const site = siteOf(url.hostname); return strictPages(sharedAssets(res, site), site, url.pathname); }
    // probes leave errors behind: count them (after the answer is on its way)
    context.waitUntil(shieldAfter(context.env, context.request, url.pathname, res.status, client));
    return withApiHeaders(res);
  } catch (err) {
    const pathname = url.pathname;
    if (!isApi) throw err;
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error';
    console.error(`unhandled error in ${context.request.method} ${pathname}: ${msg}`);
    // A table or column the code expects is not in the database yet: the schema has not been applied (npm run db:remote).
    if (/no such (table|column)/i.test(msg)) return withApiHeaders(fail(503, 'The server database needs one update (npm run db:remote). Please try again later.'));
    return withApiHeaders(fail(500, 'Something went wrong on our side. Please try again in a moment.'));
  }
};
