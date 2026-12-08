#!/usr/bin/env node
/**
 * The feed's search box: authors and hashtags in one field (lib/feedsearch.ts, GET /api/feed/search), the author block of GET /api/feed?handle=,
 * the page /author/<handle> on the feed host, and the paths that reach the routing function (public/_routes.json).
 * Real code and the real schema.sql (in-memory SQLite).   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as fs from '${root}/functions/api/lib/feedsearch.ts';`,
  `export * as search from '${root}/functions/api/feed/search.ts';`,
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { fs, search, feed } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

function make(people) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', JWT_SECRET: 's'.repeat(40), DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  people.forEach((p, i) => {
    const n = i + 1, uid = id(n);
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(uid, `${p.handle}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, bio, avatar_key, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(uid, p.handle, p.name ?? '', p.bio ?? '', p.avatar ?? null, p.off ? 0 : 1, 1000 + n);
    if (!p.noChannel) db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c${n}`, uid);
    if (p.verified || p.hidden) db.prepare('INSERT INTO profile_promos (user_id, verified, hidden) VALUES (?, ?, ?)').run(uid, p.verified ? 1 : 0, p.hidden ? 1 : 0);
    if (p.star) db.prepare('INSERT INTO program_members (user_id) VALUES (?)').run(uid);
  });
  return env;
}
const PEOPLE = [
  { handle: 'anna', name: 'Anna Lee', verified: true, avatar: 'ava1', bio: 'Writes  about\nindie   products.' },   // 1
  { handle: 'annabel', name: 'Annabel Kovacs' },                                                                // 2
  { handle: 'joanna', name: 'Joanna West', star: true },                                                         // 3
  { handle: 'bob', name: 'Bob' },                                                                                // 4
  { handle: 'anya', name: 'Anya', hidden: true },                                                                // 5 hidden by the admin
  { handle: 'anton', name: 'Anton', noChannel: true },                                                           // 6 no connected channel
  { handle: 'anouk', name: 'Anouk', off: true },                                                                 // 7 profile switched off
];
for (let i = 1; i <= 8; i++) PEOPLE.push({ handle: `zed${i}`, name: `Zed ${i}` });
const env = make(PEOPLE);
const ORIGIN = 'https://feed.example.test';
const handles = (r) => r.authors.map((a) => a.handle).join(',');

console.log('what the box asks for');
{
  const p = fs.parseSearch;
  check('a plain word asks for authors and hashtags', JSON.stringify(p('anna')) === JSON.stringify({ term: 'anna', authors: true, tags: true }));
  check('"@anna" asks for authors only', JSON.stringify(p('@anna')) === JSON.stringify({ term: 'anna', authors: true, tags: false }));
  check('"#vane" asks for hashtags only', JSON.stringify(p('#vane')) === JSON.stringify({ term: 'vane', authors: false, tags: true }));
  check('spaces are trimmed and squeezed', p('  Anna    Lee ').term === 'Anna Lee' && p('@  anna ').term === 'anna');
  check('one letter looks for hashtags only (an author is searched from 2 characters)', JSON.stringify(p('a')) === JSON.stringify({ term: 'a', authors: false, tags: true }));
  check('"@a" is too short to look for anything', p('@a') === null);
  check('nothing typed, a lone sign or a non-string asks for nothing', p('') === null && p('   ') === null && p('@') === null && p('#') === null && p(undefined) === null && p(42) === null && p({}) === null);
  check('a long text is cut to 60 characters', p('x'.repeat(200)).term.length === 60);
  check('full-width characters are normalised (NFKC)', p('\uff21nna').term === 'Anna');
}

console.log('\nwho is found');
{
  const r = await fs.searchFeed(env, 'ann', ORIGIN);
  check('authors by name or handle: the checked one first, then names that start with it, then the rest', handles(r) === 'anna,annabel,joanna', handles(r));
  check('a hidden author, one without a channel and a switched-off profile are not found', !/anya|anton|anouk/.test(handles(await fs.searchFeed(env, 'an', ORIGIN))));
  const a = r.authors[0];
  check('an author has handle, name, avatar url on the site, the check mark and the star', a.handle === 'anna' && a.name === 'Anna Lee' && a.avatarUrl === `${ORIGIN}/api/media/ava1` && a.verified === true && a.star === false);
  check('no avatar is null; the star is the promotion program', r.authors[1].avatarUrl === null && r.authors.find((x) => x.handle === 'joanna').star === true);
  check('searching by a name with a space', handles(await fs.searchFeed(env, 'anna lee', ORIGIN)) === 'anna');
  check('"@" finds authors and no hashtags', handles(await fs.searchFeed(env, '@bob', ORIGIN)) === 'bob' && (await fs.searchFeed(env, '@bob', ORIGIN)).tags.length === 0);
  check('"#" finds no authors', (await fs.searchFeed(env, '#anna', ORIGIN)).authors.length === 0);
  check('% and _ are text, not wildcards', (await fs.searchFeed(env, '%%', ORIGIN)).authors.length === 0 && (await fs.searchFeed(env, 'a_n', ORIGIN)).authors.length === 0);
  check('at most 5 authors', (await fs.searchFeed(env, 'zed', ORIGIN)).authors.length === 5);
  check('nothing found is two empty lists', JSON.stringify(await fs.searchFeed(env, 'qqqq', ORIGIN)) === JSON.stringify({ authors: [], tags: [] }));
}

console.log('\nGET /api/feed/search');
{
  const call = (q, e = env, ip = '1.1.1.1') => search.onRequestGet({ request: new Request(`${ORIGIN}/api/feed/search${q}`, { headers: { 'CF-Connecting-IP': ip } }), env: e });
  const res = await call('?q=ann');
  const body = await res.json();
  check('answers { ok, authors, tags } and may be cached for a minute (it is the same for everybody)', res.status === 200 && body.ok === true && body.authors.length === 3 && Array.isArray(body.tags) && /public, max-age=60/.test(res.headers.get('cache-control')));
  check('the avatar url points at the host the question came to', (await (await call('?q=anna')).json()).authors[0].avatarUrl === `${ORIGIN}/api/media/ava1`);
  const none = await (await call('')).json();
  check('no q is an empty answer, not an error', none.ok === true && none.authors.length === 0 && none.tags.length === 0);
  check('only GET', (await search.onRequest({ request: new Request(`${ORIGIN}/api/feed/search`, { method: 'POST' }), env })).status === 405);
  let last;
  for (let i = 0; i < 121; i++) last = await call('?q=ann', env, '9.9.9.9');
  check('120 searches a minute per address, then 429 with Retry-After', last.status === 429 && !!last.headers.get('retry-after'));
  check('another address is not slowed down', (await call('?q=ann', env, '8.8.8.8')).status === 200);
  // the rate limit works, the search itself fails (the safety net in _middleware.ts turns a failure of the rate limit into the same kind of answer)
  const broken = { ...env, DB: { ...env.DB, prepare: (sql) => { if (/rate_limits/.test(sql)) return env.DB.prepare(sql); throw new Error('boom'); } } };
  check('a failing database is a sentence for the box, not a crash', (await call('?q=ann', broken)).status === 500);
}

console.log('\nGET /api/feed?handle= — the author block');
{
  const call = (q) => feed.onRequestGet({ request: new Request(`${ORIGIN}/api/feed${q}`), env });
  const res = await call('?handle=anna');
  const b = await res.json();
  check('an author\'s answer has the author: handle, name, bio on one line, avatar, the check mark', res.status === 200 && b.author && b.author.handle === 'anna' && b.author.name === 'Anna Lee'
    && b.author.bio === 'Writes about indie products.' && b.author.avatarUrl === `${ORIGIN}/api/media/ava1` && b.author.verified === true, JSON.stringify(b.author));
  const bob = (await (await call('?handle=bob')).json()).author;
  check('an author without avatar and check mark', bob.avatarUrl === null && bob.verified === false && bob.name === 'Bob');
  check('a hidden author, a switched-off profile and a wrong handle are "no such profile"', (await call('?handle=anya')).status === 404 && (await call('?handle=anouk')).status === 404 && (await call('?handle=a')).status === 404 && (await call('?handle=nobody')).status === 404);
  check('the plain feed and a tag page have no author block', (await (await call('')).json()).author === undefined && (await (await call('?tag=vane')).json()).author === undefined);
}

console.log('\nthe page /author/<handle> and the routing');
{
  const mw = read('functions/_middleware.ts');
  const m = mw.match(/const AUTHOR_PAGE = (\/.*\/);/);
  const re = m ? new RegExp(m[1].slice(1, -1)) : /^$/;
  check('the route takes /author/anna and /author/anna/, not /author, /author/, a short handle or deeper paths', re.test('/author/anna') && re.test('/author/anna/') && re.test('/author/Anna_K-2') && !re.test('/author') && !re.test('/author/') && !re.test('/author/an') && !re.test('/author/anna/x') && !re.test('/author/' + 'a'.repeat(31)));
  check('on the feed host it is the feed page; on any other host it goes to the feed host', /site !== 'feed' && \(TAG_PAGE\.test\(path\) \|\| AUTHOR_PAGE\.test\(path\)\)\) return Response\.redirect\(productUrl\('feed', path\), 308\)/.test(mw) && /if \(TAG_PAGE\.test\(path\) \|\| AUTHOR_PAGE\.test\(path\)\) \{[\s\S]{0,260}rewrite\('\/feed'\)/.test(mw));
  check('the feed host serves /api/feed/search (the /api/feed prefix)', /const FEED_API = \[[^\]]*'\/api\/feed'/.test(mw));
  const routes = JSON.parse(read('public/_routes.json')).include;
  check('only listed paths reach the function: /tag/* and /author/* are listed', routes.includes('/tag/*') && routes.includes('/author/*'), routes.join(' '));
}

console.log('\nthe page');
{
  const js = read('public/assets/feed.js'), html = read('public/feed.html');
  check('the box asks /api/feed/search and opens the author\'s page or the tag\'s page', /\/api\/feed\/search\?q=/.test(js) && /authorUrl\(a\.handle\)/.test(js) && /H\.url\(t\.tag\)/.test(js));
  check('an author\'s page loads ?handle= and shows the author block', /AUTHOR \? '&handle=' \+ encodeURIComponent\(AUTHOR\)/.test(js) && /r\.data\.author\) authorHeader/.test(js));
  check('the page reads /author/<handle> (or ?author= in development)', /\\\/author\\\/\(\[\^\\\/\]\+\)/.test(js) && /get\('author'\)/.test(js));
  check('every piece of the search is text, never HTML from the server (names go through textContent)', !/innerHTML\s*=[^;]*(a\.name|a\.handle|t\.tag|d\.authors|\.bio)/.test(js) && /nm\.textContent = a\.name/.test(js) && /sm\.textContent = '@' \+ a\.handle/.test(js));
  check('keys: "/" focuses the box, arrows move, Enter opens, Esc closes', /e\.key === '\/'/.test(js) && /ArrowDown/.test(js) && /form\.addEventListener\('submit'/.test(js) && /e\.key === 'Escape'/.test(js));
  check('the markup is an accessible combobox with a listbox', /role="combobox"/.test(html) && /role="listbox"/.test(html) && /aria-controls="sug"/.test(html) && /id="authorbar"/.test(html));
  check('the motion respects prefers-reduced-motion (the page-wide switch comes after the search styles)', html.indexOf('.sug.open') > 0 && html.indexOf('.sug.open') < html.indexOf('@media(prefers-reduced-motion:reduce)'));
}

console.log('\nthe page: one name, one meaning');
{
  // feed.js is one function: a second "function show" at its top level replaces the first, and every call of the first reaches the second.
  // That is how the search box once broke opening a post ("typed.charAt is not a function"). Names are listed per line start at 2 spaces.
  const js = read('public/assets/feed.js');
  const names = [...js.matchAll(/^ {2}(?:async )?function (\w+)\(/gm)].map((m) => m[1]).concat([...js.matchAll(/^ {2}(?:var|let|const) (\w+)\b/gm)].map((m) => m[1]));
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  check('no name is declared twice at the top of feed.js', dup.length === 0, [...new Set(dup)].join(', '));
  check('opening a post and showing the search results are different functions', /function show\(p, o\)/.test(js) && /function showFound\(typed, d, failed\)/.test(js) && !/function show\(typed/.test(js));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
