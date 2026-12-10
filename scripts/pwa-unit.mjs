#!/usr/bin/env node
/**
 * The feed as an installable app: the manifest names real icons, the feed page links the manifest and the registration script, and the
 * service worker (run here against a fake cache and fake fetch) caches static files only, answers a lost page with /offline.html, and never
 * touches the API, other hosts or anything but GET.   npm run test:unit
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import vm from 'node:vm';

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (p) => readFileSync(p, 'utf8');
const pngSize = (p) => { const b = readFileSync(p); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

console.log('\nManifest');
const m = JSON.parse(read('public/feed.webmanifest'));
check('it can be installed: name, start_url, scope, standalone display and colours', !!m.name && !!m.short_name && m.start_url === '/' && m.scope === '/' && m.display === 'standalone' && /^#[0-9a-f]{6}$/i.test(m.theme_color) && /^#[0-9a-f]{6}$/i.test(m.background_color));
check('every icon is a real PNG of the size it names', m.icons.every((i) => { const p = 'public' + i.src; if (!existsSync(p)) return false; const [w, h] = pngSize(p); return i.sizes === `${w}x${h}`; }));
check('it has 192 and 512 icons and a maskable one', [192, 512].every((s) => m.icons.some((i) => i.sizes === `${s}x${s}` && i.purpose === 'any')) && m.icons.some((i) => i.purpose === 'maskable'));
check('the theme colour matches the feed page', read('public/feed.html').includes(`name="theme-color" content="${m.theme_color}"`));

console.log('\nPage and headers');
const html = read('public/feed.html');
check('the feed links the manifest and loads the registration script', /<link rel="manifest" href="\/feed\.webmanifest"/.test(html) && /<script src="\/assets\/pwa\.js\?v=[0-9a-f]{10}"><\/script>/.test(html));
check('the registration script registers /sw.js and survives a refusal', /register\('\/sw\.js'\)\.catch/.test(read('public/assets/pwa.js')));
const headers = read('public/_headers');
check('the service worker is never cached by the browser and the manifest has its type', /\/sw\.js\n\s+Cache-Control: no-cache/.test(headers) && /\/feed\.webmanifest\n\s+Content-Type: application\/manifest\+json/.test(headers));
check('the offline page exists and is not indexed', existsSync('public/offline.html') && /noindex/.test(read('public/offline.html')) && statSync('public/offline.html').size < 4000);

console.log('\nService worker');
const listeners = {};
const store = new Map();
const caches = {
  open: async () => ({ add: async (u) => store.set(u, new Response('offline page')), match: async (r) => store.get(typeof r === 'string' ? r : new URL(r.url).pathname), put: async (r, res) => store.set(new URL(r.url).pathname, res) }),
  match: async (u) => store.get(typeof u === 'string' ? u : new URL(u.url).pathname),
  keys: async () => ['vane-static-v0', 'vane-static-v1', 'other'], delete: async () => true,
};
let online = true;
const fetched = [];
const ctx = { self: { addEventListener: (t, f) => { listeners[t] = f; }, location: { origin: 'https://feed.vaneapp.dev' }, skipWaiting: async () => {}, clients: { claim: async () => {} } }, caches, URL, Response, fetch: async (r) => { fetched.push(r.url); if (!online) throw new Error('offline'); return new Response('net ' + r.url); } };
vm.createContext(ctx);
vm.runInContext(read('public/sw.js'), ctx);
const req = (url, o = {}) => ({ url, method: 'GET', mode: 'cors', ...o });
const ask = async (r) => { let out; let called = false; listeners.fetch({ request: r, respondWith: (p) => { called = true; out = p; } }); return { called, res: out ? await out : null }; };
await listeners.install({ waitUntil: (p) => p });
check('install keeps the offline page', store.has('/offline.html'));
check('the API is left to the network', !(await ask(req('https://feed.vaneapp.dev/api/feed'))).called && !(await ask(req('https://feed.vaneapp.dev/api/auth/me'))).called);
check('a POST, and another host, are left alone', !(await ask(req('https://feed.vaneapp.dev/assets/feed.js', { method: 'POST' }))).called && !(await ask(req('https://cdn.example.com/assets/x.js'))).called);
check('a page is never taken from the cache: it goes to the network', (await (await ask(req('https://feed.vaneapp.dev/', { mode: 'navigate' }))).res.text()) === 'net https://feed.vaneapp.dev/');
online = false;
check('a page that cannot be loaded shows the offline page', (await (await ask(req('https://feed.vaneapp.dev/', { mode: 'navigate' }))).res.text()) === 'offline page');
online = true;
const first = await ask(req('https://feed.vaneapp.dev/assets/feed.js?v=abc'));
check('a static file is fetched and kept', first.called && (await first.res.text()) === 'net https://feed.vaneapp.dev/assets/feed.js?v=abc' && store.has('/assets/feed.js'));
online = false;
check('a kept static file opens without a network', (await (await ask(req('https://feed.vaneapp.dev/assets/feed.js?v=abc'))).res.text()).startsWith('net '));
check('an unknown path is not handled', !(await ask(req('https://feed.vaneapp.dev/something.json'))).called);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
