/*
 * Service worker of the feed app (the feed host, and the Play Store wrapper that opens it).
 * It does three things and nothing else:
 *   - keeps the static files (/assets, /icons, fonts) so the app opens fast;
 *   - shows /offline.html when a page cannot be loaded;
 *   - never touches /api/*, other hosts or anything that is not a GET: sign-in, posts, likes and comments always go to the network.
 * Pages themselves are not cached (they carry the signed-in state). Bump VERSION to drop the old copies.
 */
const VERSION = 'v1';
const STATIC = `vane-static-${VERSION}`;
const OFFLINE = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC).then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('vane-static-') && n !== STATIC).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const isStatic = (path) => path.startsWith('/assets/') || path.startsWith('/icons/') || path === '/favicon.svg' || path === '/favicon.ico' || path === '/apple-touch-icon.png';

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE).then((r) => r || Response.error())));
    return;
  }
  if (isStatic(url.pathname)) {
    // the copy in the cache answers at once and is refreshed in the background (files carry ?v=<hash>, so a new release is a new key)
    event.respondWith(
      caches.open(STATIC).then((cache) =>
        cache.match(req).then((hit) => {
          const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit || Response.error());
          return hit || net;
        }),
      ),
    );
  }
});
