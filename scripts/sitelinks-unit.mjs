#!/usr/bin/env node
/**
 * Addresses written without https:// in a post (documentation/HASHTAGS.md): what counts as one (the same rules on the server and in the browser),
 * how the existence of a site is decided (DNS, so a site behind an anti-bot page still counts), the endpoint, and the browser turning the text into
 * a link only after the answer. The DNS is replaced by a fake; nothing goes to the network.
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as ht from '${root}/functions/api/lib/hashtags.ts';`,
  `export * as sc from '${root}/functions/api/lib/sitecheck.ts';`,
  `export * as ep from '${root}/functions/api/feed/site.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ht, sc, ep } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

/** the browser module, in a fake page that records what is asked of the server */
function page(answers) {
  const calls = [];
  const spans = [];
  const ctx = {
    console, setTimeout: (f) => { f(); return 1; }, URL, encodeURIComponent,
    MutationObserver: class { observe() {} },
    fetch: async (u) => { calls.push(u); const h = new URL(u, 'https://x.test').searchParams.get('h').split(','); const sites = {}; for (const x of h) if (x in answers) sites[x] = answers[x]; return { json: async () => ({ ok: true, sites }) }; },
    window: null, Vane: {},
    document: {
      documentElement: {},
      createElement: (tag) => { const el = { tag, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? null; }, removeAttribute(k) { delete this.attrs[k]; }, appendChild(c) { (this.kids ??= []).push(c); c.parentNode = this; }, replaceChild(n, o) { this.kids[this.kids.indexOf(o)] = n; n.parentNode = this; o.parentNode = null; } }; Object.defineProperty(el, 'href', { get() { return this._h; }, set(v) { this._h = v; this.protocol = new URL(v, 'https://x.test').protocol; } }); if (tag === 'span') spans.push(el); return el; },
      createTextNode: (t) => ({ text: t, textContent: t }),
      querySelectorAll: () => spans.filter((s) => s.parentNode && s.getAttribute('data-host')),
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(read('public/assets/hashtags.js'), ctx);
  return { B: ctx.Vane.hashtags, ctx, calls, spans };
}
const sites = (s) => ht.tokenize(s).filter((t) => t.kind === 'site').map((t) => t.text);
const B0 = page({}).B;

console.log('\nWhat counts as an address');
{
  check('a bare name', JSON.stringify(sites('go to example.com now')) === '["example.com"]');
  check('with a path, a port and a query', JSON.stringify(sites('see vaneapp.dev/pricing and site.io:8080/a?b=1')) === '["vaneapp.dev/pricing","site.io:8080/a?b=1"]');
  check('a name with several labels', JSON.stringify(sites('www.shop.example.co.uk')) === '["www.shop.example.co.uk"]');
  check('the closing punctuation belongs to the text, not to the address', B0.siteLink('example.com.').text === 'example.com' && B0.siteLink('example.com.').rest === '.' && B0.siteLink('a.io/x),').rest === '),');
  check('not file names, versions or abbreviations', sites('file.js Node.js v1.2 e.g. i.e. 3.14 notes.md install.sh').length === 0);
  check('not an e-mail address', sites('write to anna@example.com please').length === 0);
  check('not a word that merely starts like a zone', sites('example.community and a.company').length === 0);
  check('https:// stays an ordinary link, not a site', sites('https://example.com/x').length === 0 && ht.tokenize('https://example.com/x').some((t) => t.kind === 'url'));
  check('a "#" after a slash is not a tag', ht.tokenize('example.com/#top and #vane').filter((t) => t.kind === 'tag').map((t) => t.tag).join() === 'vane');
  check('the pieces joined again are the text', (() => { const s = 'a example.com/x, #tag b.io. https://c.com d@e.com'; return ht.tokenize(s).map((t) => t.text).join('') === s; })());
  check('the host is lower-cased and checked', sc.siteHost(' Example.COM ') === 'example.com' && sc.siteHost('example.js') === null && sc.siteHost('a b.com') === null && sc.siteHost('localhost') === null && sc.siteHost('127.0.0.1') === null && sc.siteHost(5) === null);
}

console.log('\nThe browser and the server agree');
{
  const tidy = (x) => (x.kind === 'tag' ? { kind: x.kind, text: x.text, tag: x.tag } : { kind: x.kind, text: x.text });
  const examples = ['example.com', 'a vaneapp.dev/x #t b.io.', 'node.js x.co/#y #z', 'mail me@a.com or b.com', 'https://a.com c.org d.net/q?x=1', 'ÄÖ.com 日本.jp', 'www.a.b.c.ua:443/p', 'a..com', '-a.com', 'a-.com', 'x.com.', '(y.io)'];
  const letters = 'ab.com/# @:-_é日 ';
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const random = Array.from({ length: 600 }, () => Array.from({ length: 1 + Math.floor(rnd() * 24) }, () => letters[Math.floor(rnd() * letters.length)]).join(''));
  check('the same pieces on the examples and on 600 random strings', [...examples, ...random].every((s) => JSON.stringify(ht.tokenize(s)) === JSON.stringify(B0.tokenize(s).map(tidy))));
  check('the same list of zones', JSON.stringify([...sc.SITE_TLDS]) === JSON.stringify(B0.SITE_TLDS));
}

console.log('\nDoes the site exist (the DNS, not the site)');
{
  const asked = [];
  const real = globalThis.fetch;
  const dns = { 'exists.com': { A: [{ type: 1 }] }, 'v6only.com': { A: [], AAAA: [{ type: 28 }] }, 'parked.com': { A: [], AAAA: [] }, 'cname.com': { A: [{ type: 5 }, { type: 1 }] } };
  globalThis.fetch = async (u) => {
    const url = new URL(u); const name = url.searchParams.get('name'), type = url.searchParams.get('type'); asked.push(`${url.origin}${url.pathname} ${name} ${type}`);
    if (name === 'broken.com') return { ok: false, json: async () => ({}) };
    if (name === 'servfail.com') return { ok: true, json: async () => ({ Status: 2 }) };
    const z = dns[name];
    return { ok: true, json: async () => (z ? { Status: 0, Answer: z[type] ?? [] } : { Status: 3 }) };
  };
  try {
    check('a name with an address exists', (await sc.siteExists('exists.com')) === true && (await sc.siteExists('cname.com')) === true);
    check('an IPv6-only name exists', (await sc.siteExists('v6only.com')) === true);
    check('a name without any address is not a site', (await sc.siteExists('parked.com')) === false);
    check('NXDOMAIN: no such site', (await sc.siteExists('nothere.com')) === false);
    check('a DNS failure is "unknown", not "no such site"', (await sc.siteExists('servfail.com')) === null && (await sc.siteExists('broken.com')) === null);
    check('only the DNS is called, never the site itself', asked.length > 0 && asked.every((a) => a.startsWith('https://cloudflare-dns.com/dns-query ')));
    const all = await sc.checkSites({}, 'Exists.com,nothere.com,servfail.com,file.js,exists.com,localhost');
    check('a list: answers for the names that could be checked, invalid and duplicate ones dropped', JSON.stringify(all) === '{"exists.com":true,"nothere.com":false}', JSON.stringify(all));
    asked.length = 0;
    await sc.checkSites({}, Array.from({ length: 30 }, (_, i) => `n${i}.com`).join(','));
    check('at most 10 names per call', new Set(asked.map((a) => a.split(' ')[1])).size === 10);
  } finally { globalThis.fetch = real; }
}

console.log('\nThe endpoint');
{
  const rows = new Map();
  const mk = (sql) => ({ bind(...a) { const c = mk(sql); c.args = a; return c; }, async first() { const r = rows.get(this.args[0]); return r ? { count: r.count, reset_at: r.reset } : null; }, async run() { const r = rows.get(this.args[0]); rows.set(this.args[0], { count: (r?.count ?? 0) + 1, reset: Math.floor(Date.now() / 1000) + 60 }); return { success: true }; }, args: [] });
  const env = { DB: { prepare: mk } };
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ Status: 0, Answer: [{ type: 1 }] }) });
  try {
    const get = async (q) => { const r = await ep.onRequestGet({ request: new Request(`https://feed.vaneapp.dev/api/feed/site${q}`, { headers: { 'cf-connecting-ip': '203.0.113.5' } }), env, params: {}, waitUntil() {} }); return { status: r.status, body: await r.json() }; };
    const ok = await get('?h=example.com');
    check('answers { ok, sites }', ok.status === 200 && ok.body.ok && ok.body.sites['example.com'] === true);
    check('no names: 400', (await get('')).status === 400 && (await get('?h=' + 'a'.repeat(1001))).status === 400);
    let last = 200; for (let i = 0; i < 62; i++) last = (await get('?h=example.com')).status;
    check('60 calls a minute per address, then 429', last === 429);
    check('POST is refused', (await ep.onRequest({ request: new Request('https://x/api/feed/site', { method: 'POST' }), env, params: {}, waitUntil() {} })).status === 405);
  } finally { globalThis.fetch = real; }
  const mw = read('functions/_middleware.ts');
  check('the feed host lets the call through (it starts with /api/feed)', /'\/api\/feed'/.test(mw));
}

console.log('\nIn the browser: text first, a link after the answer');
{
  const { B, calls, spans } = page({ 'exists.com': true, 'gone.com': false });
  const el = (() => { const e = { kids: [], textContent: '', appendChild(c) { this.kids.push(c); c.parentNode = this; }, replaceChild(n, o) { this.kids[this.kids.indexOf(o)] = n; n.parentNode = this; o.parentNode = null; } }; return e; })();
  B.fill(el, 'try exists.com/x, or gone.com. #tag');
  await new Promise((r) => setTimeout(r, 0));
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  B.scan();
  await new Promise((r) => setImmediate(r)); B.scan();
  const links = el.kids.filter((k) => k.tag === 'a' && k.target === '_blank');
  check('it asks the server once, for both names', calls.length === 1 && /h=exists\.com%2Cgone\.com/.test(calls[0]), JSON.stringify(calls));
  check('the existing site became an https link in a new tab, without opener or referrer', links.length === 1 && links[0].href === 'https://exists.com/x' && /noopener/.test(links[0].rel) && /noreferrer/.test(links[0].rel) && /nofollow/.test(links[0].rel));
  check('the link shows what the author wrote, the comma stays outside', links[0]?.textContent === 'exists.com/x' && el.kids.some((k) => k.text === ','));
  check('the site that does not exist stays text', spans.filter((s) => s.parentNode && s.getAttribute('data-host')).length === 0 && el.kids.some((k) => k.tag === 'span' && k.textContent === 'gone.com'));
  check('the html string carries the same pieces, escaped', /<span class="site" data-host="exists\.com" data-href="https:\/\/exists\.com\/x">exists\.com\/x<\/span>,/.test(B.html('exists.com/x,', (s) => String(s).replace(/&/g, '&amp;'))));
  const second = page({ 'exists.com': true });
  const box = () => ({ kids: [], textContent: '', appendChild(c) { this.kids.push(c); c.parentNode = this; }, replaceChild(n, o) { this.kids[this.kids.indexOf(o)] = n; n.parentNode = this; o.parentNode = null; } });
  second.B.fill(box(), 'exists.com'); await new Promise((r) => setImmediate(r));
  second.B.fill(box(), 'exists.com again exists.com'); second.B.scan(); await new Promise((r) => setImmediate(r));
  check('a name is asked about once, not on every post', second.calls.length === 1, JSON.stringify(second.calls));
}

console.log('\nThe pages');
{
  const pj = read('public/assets/profile.js'), hs = read('public/assets/hashtags.js'), pub = read('functions/api/lib/publicprofile.ts');
  check('your own posts on /profile use it', /kind === 'site'/.test(pj) && /siteLink/.test(pj));
  check('only an https link can come out of it', /protocol !== 'https:'\) return/.test(hs));
  check('the page without JS shows the text as it is', !/kind === 'site'/.test(pub));
  check('the call and the rules are described', /api\/feed\/site/.test(read('documentation/HASHTAGS.md')) && /DNS/.test(read('documentation/HASHTAGS.md')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
