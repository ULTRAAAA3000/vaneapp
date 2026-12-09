#!/usr/bin/env node
/**
 * Hashtags on profile posts (documentation/HASHTAGS.md): what a tag is (the same rules on the server and in the browser, run on the same
 * examples and on hundreds of random strings), the index and the hook that fills it when a post is created, trending, suggestions, the page
 * of one tag, blocking and the backfill, the links on the public page, and the pages. On the REAL code and the REAL schema.sql (in-memory SQLite).
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
// the real admin module, except that signing in is skipped and the audit is recorded where the test can read it
writeFileSync(join(dir, 'admin-stub.ts'), `export * from '${root}/functions/api/lib/admin.ts'; export const requireAdmin = async () => ({ ok: true }); export const audit = async (...a) => { globalThis.__audit = (globalThis.__audit || []).concat([a.slice(2)]); };`);
writeFileSync(join(dir, 'entry.ts'), [
  `export * as ht from '${root}/functions/api/lib/hashtags.ts';`,
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
  `export * as trending from '${root}/functions/api/tags/trending.ts';`,
  `export * as search from '${root}/functions/api/tags/search.ts';`,
  `export * as admin from '${root}/functions/api/admin/hashtags.ts';`,
  `export * as create from '${root}/functions/api/posts/create.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as hosts from '${root}/functions/api/lib/hosts.ts';`,
  `export * as mw from '${root}/functions/_middleware.ts';`,
].join('\n'));
const stubAdmin = { name: 'stub-admin', setup(b) { b.onResolve({ filter: /\/lib\/admin$/ }, () => ({ path: join(dir, 'admin-stub.ts') })); } };
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent', plugins: [stubAdmin] });
const { ht, feed, trending, search, admin, create, pub, mw } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const NOW = () => Math.floor(Date.now() / 1000);
const HOUR = 3600, DAY = 86400;

// ───────────────────────── a world ─────────────────────────
function world({ migrated = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!migrated) db.exec('DROP INDEX idx_post_hashtags_tag; DROP INDEX idx_post_hashtags_at; DROP TABLE post_hashtags; DROP TABLE hashtag_blocks');
  const mk = (sql) => ({ args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; } });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, async batch(stmts) { db.exec('BEGIN'); try { for (const s of stmts) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return stmts.map(() => ({ success: true })); } } };
  // u1 anna, u2 ben, u3 cleo: live. u4 dan: page switched off. u5 eve: live but hidden by the admin. u6 fay: only a 'vane' channel, so not live
  for (const [id, handle, enabled, real] of [['u1', 'anna', 1, 1], ['u2', 'ben', 1, 1], ['u3', 'cleo', 1, 1], ['u4', 'dan', 0, 1], ['u5', 'eve', 1, 1], ['u6', 'fay', 1, 0]]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${id}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, ?)').run(id, handle, handle.toUpperCase(), enabled);
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', 'Vane', 'x', 1)`).run(`cv-${id}`, id);
    if (real) db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'T', 'x', 1)`).run(`ct-${id}`, id);
  }
  db.prepare('INSERT INTO profile_promos (user_id, hidden) VALUES (?, 1)').run('u5');
  return { db, env };
}
/** A post on the author's page, in the index too (as the hook would have done). */
async function post(w, user, content, o = {}) {
  const id = randomUUID(), at = o.at ?? NOW() - 60, status = o.status ?? 'sent', group = o.group ?? randomUUID(), channel = o.channel ?? `cv-${user}`;
  w.db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, group, user, channel, content, at, status, status === 'sent' ? at : null);
  if (o.index !== false) await ht.indexPosts(w.env, [{ id, content, at }]);
  return id;
}
async function api(handler, w, query, { method = 'GET', body, cookie = false } = {}) {
  const req = new Request(`https://vaneapp.dev/api/x?${query}`, { method, headers: { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.7' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env: w.env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data, headers: res.headers };
}
const contents = (page) => page.posts.map((p) => p.content);

// the browser's copy of the rules, loaded the way the page loads it
const ctx = { window: null, URL, Vane: { productUrl: () => 'https://feed.vaneapp.dev/' }, document: { createElement: () => ({}), createTextNode: (t) => ({ t }) } };
ctx.window = ctx;
vm.runInNewContext(read('public/assets/hashtags.js'), ctx);
const B = ctx.Vane.hashtags;

console.log('\nWhat a tag is');
{
  const t = (s) => ht.tagsOf(s);
  check('a tag is # and a word, any case: the same tag', JSON.stringify(t('Launching #Vane, #VANE and #vane')) === '["vane"]');
  check('any language: Cyrillic, Japanese, Hindi with its marks, accents', JSON.stringify(t('#привет #日本語 #कृपा #café')) === JSON.stringify(['привет', '日本語', 'कृपा', 'café']));
  check('full-width letters are the same tag as plain ones (NFKC)', JSON.stringify(t('#Ｖａｎｅ #vane')) === '["vane"]');
  check('digits are fine, but a tag needs a letter: #2024 and #_ are not tags, #2024vote and #a_1 are', JSON.stringify(t('#2024 #_ #1_2 #2024vote #a_1')) === JSON.stringify(['2024vote', 'a_1']));
  check('it must start a word: a#b, an address fragment, an entity and @name#x are not tags', t('a#b https://x.com/#top &#39; @name#x').length === 0);
  check('after punctuation or a line break it is a tag', JSON.stringify(t('(#one) .#two\n#three\t#four,#five')) === JSON.stringify(['one', 'two', 'three', 'four', 'five']));
  check('it ends at the first other character', JSON.stringify(t('#tag, #tag; #tag! #tag-more')) === '["tag"]');
  check('64 characters is the longest, 65 is not a tag at all', t('#' + 'x'.repeat(64)).length === 1 && t('#' + 'x'.repeat(65)).length === 0);
  check('#a#b runs together: not tags (a post made of glued tags)', t('#a#b').length === 0 && JSON.stringify(t('#a#b #c')) === '["c"]');
  check('an address is never searched for tags', t('read https://example.com/page?x=1#frag and https://a.b/c#d').length === 0);
  const many = Array.from({ length: 14 }, (_, i) => `#t${String.fromCharCode(97 + i)}`).join(' ');
  check('only the first 10 different tags of a post count, the rest stay text', t(many).length === ht.MAX_TAGS_PER_POST && t(many + ' #ta #tb').length === 10);
  check('a tag repeated does not use up the room', t(Array.from({ length: 30 }, () => '#same').join(' ')).length === 1);
  const text = 'Hi #Vane, see https://a.com/#x and (#test)!\n#вторая';
  check('the pieces joined again are the text, exactly', ht.tokenize(text).map((x) => x.text).join('') === text && ht.tokenize(text).some((x) => x.kind === 'url'));
  check('normalizeTag: # allowed, other things refused', ht.normalizeTag('#Vane') === 'vane' && ht.normalizeTag('Vane') === 'vane' && ht.normalizeTag('a b') === null && ht.normalizeTag('123') === null && ht.normalizeTag('') === null && ht.normalizeTag(5) === null && ht.normalizeTag('x'.repeat(65)) === null);
  check('a tag\'s page is on the feed host', ht.tagUrl('vane') === 'https://feed.vaneapp.dev/tag/vane' && ht.tagUrl('привет') === `https://feed.vaneapp.dev/tag/${encodeURIComponent('привет')}`);
}

console.log('\nThe browser and the server agree');
{
  const same = (s) => JSON.stringify(ht.tokenize(s)) === JSON.stringify(B.tokenize(s).map((x) => (x.kind === 'tag' ? { kind: x.kind, text: x.text, tag: x.tag } : { kind: x.kind, text: x.text })));
  const fixtures = ['Launching #Vane today', '#2024 #2024vote #_ #a_b', 'see https://x.com/#top and #real', 'a#b &#39; @name#x (#paren) #end.', '#привет и #日本語 #कृपा', '#a#b #c', '#' + 'x'.repeat(64) + ' #' + 'x'.repeat(65), '#Ｖａｎｅ #vane #VANE', 'line1\n#tag2\n\t#tag3', 'mail me@x.com#nope', '#tag, #tag; #tag!', '', '#', '##tag', '# tag', 'https://a.com #tag', 'https://a.com/#x#y #z'];
  check('every example gives the same pieces', fixtures.every(same), fixtures.filter((f) => !same(f)).join(' | '));
  // random strings from the characters that matter, the same sequence every run
  let seed = 12345; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const alphabet = ['#', '#', '#', 'a', 'B', 'z', '1', '9', '_', ' ', ' ', '\n', '.', ',', '!', '&', '/', '@', '-', 'я', 'Ж', '日', '\u0301', 'ｔ', 'https://a.b/', 'http://x.y/p#q', '(', ')', '#vane', ' #tag '];
  const random = Array.from({ length: 600 }, () => Array.from({ length: 1 + Math.floor(rnd() * 24) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join(''));
  const bad = random.filter((s) => !same(s));
  check('and so do 600 random strings of the characters that matter', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  check('the browser\'s pieces also join back to the text', random.every((s) => B.tokenize(s).map((x) => x.text).join('') === s));
  check('normalising agrees too', ['#Vane', 'Ｖａｎｅ', '123', 'a b', 'привет', 'x'.repeat(65), '#_', 'A_1'].every((s) => B.normalize(s) === ht.normalizeTag(s)));
  check('the browser links to the feed host in production and to ?tag= while developing', B.url('vane') === 'https://feed.vaneapp.dev/tag/vane' && (() => { const c2 = { window: null, Vane: { productUrl: () => '/feed' } }; c2.window = c2; vm.runInNewContext(read('public/assets/hashtags.js'), c2); return c2.Vane.hashtags.url('x y') === '/feed?tag=x%20y'; })());
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const html = B.html('<b>#Vane</b> & "q"', esc);
  check('html() escapes everything and links the tag', html.includes('&lt;b&gt;') && html.includes('href="https://feed.vaneapp.dev/tag/vane"') && html.includes('#Vane</a>') && !html.includes('<b>'), html);

  // addresses in a post: a link that opens in a new tab (the feed stays open), https only, the same markup as the public profile page
  const addr = B.html('read https://a.com/x?y=1&z=2, then (https://b.org/p).', esc);
  check('an https address is a link that opens in a new tab and is marked as user content', addr.includes('<a href="https://a.com/x?y=1&amp;z=2" target="_blank" rel="noopener noreferrer ugc nofollow">https://a.com/x?y=1&amp;z=2</a>'), addr);
  check('the punctuation that closes a sentence stays outside the link', addr.includes('</a>, then (<a href="https://b.org/p"') && addr.endsWith('>https://b.org/p</a>).'), addr);
  const plain = B.html('http://a.com ftp://b.com javascript:alert(1) https:// https://', esc);
  check('http://, other schemes and a bare "https://" are not links', !plain.includes('<a ') && plain === esc('http://a.com ftp://b.com javascript:alert(1) https:// https://'), plain);
  check('a link text cannot break out of the markup', !B.html('https://a.com/<b>x</b>"onmouseover="x', esc).includes('<b>') && !B.html('https://a.com/"onmouseover="x', esc).includes('"onmouseover'));
  check('a #fragment of an address stays part of the link, never a tag', B.html('https://x.com/#top #real', esc).split('<a ').length === 3 && B.html('https://x.com/#top', esc).includes('href="https://x.com/#top"'));
  check('B.link: the address, what it shows and what stays outside; null when it is not https', JSON.stringify(B.link('https://a.com/b).')) === JSON.stringify({ href: 'https://a.com/b', text: 'https://a.com/b', rest: ').' }) && B.link('http://a.com') === null && B.link('https://') === null);

  // the same on both sides: html() in the browser, fill() in the browser and linkifyPost on the server give the same links for the same text
  const el = () => ({ children: [], set textContent(v) { this.children = []; this.text = v; }, get textContent() { return this.text; }, appendChild(c) { this.children.push(c); return c; } });
  const cf = { window: null, URL, Vane: { productUrl: () => 'https://feed.vaneapp.dev/' }, document: { createElement: () => el(), createTextNode: (t) => ({ text: t, isText: true }) } }; cf.window = cf;
  vm.runInNewContext(read('public/assets/hashtags.js'), cf);
  const dom = (n) => n.isText ? esc(n.text) : n.href !== undefined
    ? `<a${n.className ? ` class="${n.className}"` : ''} href="${esc(n.href)}"${n.target ? ` target="${n.target}"` : ''} rel="${n.rel}">${esc(n.text)}</a>`
    : n.children.map(dom).join('');
  const linked = ['plain text', 'see https://a.com/x.', '(https://b.org/p?q=1&r=2), then #Vane!', 'http://nope.com and https://ok.com/#frag #tag', 'https://a.com\nhttps://b.com', 'a https://x.com/<b>y</b> "q"', 'https://', '#one https://a.com/#two #three', 'https://a.com/wiki/Foo_(bar).', '', '<script>alert(1)</script> https://e.com'];
  check('fill() builds the same links html() writes', linked.every((x) => dom(cf.Vane.hashtags.fill(el(), x)) === B.html(x, esc)), linked.filter((x) => dom(cf.Vane.hashtags.fill(el(), x)) !== B.html(x, esc)).join(' | '));
  const own = (x) => B.html(x, esc), theirs = (x) => pub.linkifyPost(x);
  check('and the public profile page writes the same markup for them', linked.every((x) => own(x) === theirs(x)), linked.filter((x) => own(x) !== theirs(x)).map((x) => `${JSON.stringify(own(x))} vs ${JSON.stringify(theirs(x))}`).join(' | '));
  const links = dom(cf.Vane.hashtags.fill(el(), 'go https://a.com/x now'));
  check('in the page a link opens in a new tab without giving the feed away', links.includes('target="_blank"') && links.includes('rel="noopener noreferrer ugc nofollow"'), links);
}

console.log('\nThe index and the hook that fills it');
{
  const w = world();
  const id = await post(w, 'u1', 'Hello #Vane and #launch', { index: false });
  check('a post that was not indexed has no rows', w.db.prepare('SELECT COUNT(*) n FROM post_hashtags').get().n === 0);
  await ht.indexPosts(w.env, [{ id, content: 'Hello #Vane and #launch', at: 100 }]);
  await ht.indexPosts(w.env, [{ id, content: 'Hello #Vane and #launch', at: 100 }]);
  check('indexing writes one row per tag, normalised, and is safe to repeat', JSON.stringify(w.db.prepare('SELECT tag FROM post_hashtags ORDER BY tag').all().map((r) => r.tag)) === '["launch","vane"]');
  w.db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  check('deleting the post removes its rows', w.db.prepare('SELECT COUNT(*) n FROM post_hashtags').get().n === 0);

  // the real hook: insertPostGroup, used by the dashboard, API v1 and MCP
  const v = { content: 'Shipping #Vane #Launch today #Ship https://x.com/#no', mediaUrl: null, channels: [{ id: 'cv-u1', type: 'vane' }, { id: 'ct-u1', type: 'telegram' }], scheduledAt: NOW() + 600, now: NOW(), utm: false };
  const r = await create.insertPostGroup(w.env, 'u1', v);
  const rows = w.db.prepare('SELECT h.post_id, h.tag, h.at, po.channel_id FROM post_hashtags h JOIN posts po ON po.id = h.post_id ORDER BY h.tag').all();
  check('a post made through the real code is indexed, only the row on the author\'s own page', r.ok && rows.length === 3 && rows.every((x) => x.channel_id === 'cv-u1') && rows.map((x) => x.tag).join() === 'launch,ship,vane', JSON.stringify(rows));
  check('with the time it goes live, and not before it is sent', rows.every((x) => x.at === v.scheduledAt) && (await ht.tagStats(w.env, 'vane')).posts === 0);
  const noVane = await create.insertPostGroup(w.env, 'u1', { ...v, content: 'Only #telegram', channels: [{ id: 'ct-u1', type: 'telegram' }] });
  check('a post that is not on the author\'s page is not indexed', noVane.ok && w.db.prepare("SELECT COUNT(*) n FROM post_hashtags WHERE tag = 'telegram'").get().n === 0);

  const old = world({ migrated: false });
  const ok = await create.insertPostGroup(old.env, 'u1', { ...v, scheduledAt: NOW() + 600 });
  check('a database without the tables yet still takes the post (the index catches up with the backfill)', ok.ok === true && old.db.prepare('SELECT COUNT(*) n FROM posts').get().n === 2);
}

console.log('\nThe page of one tag');
{
  const w = world();
  const t = NOW();
  const a = await post(w, 'u1', 'first #Vane', { at: t - 300 });
  const b = await post(w, 'u2', 'second #vane', { at: t - 200 });
  const c = await post(w, 'u3', 'third #VANE #other', { at: t - 100 });
  const res = await ht.taggedPosts(w.env, 'vane');
  check('every public post with the tag, newest first, whatever the case it was written in', contents(res).join('|') === 'third #VANE #other|second #vane|first #Vane', contents(res).join('|'));
  check('the post comes with the author and the same fields as the other feeds', res.posts[0].handle === 'cleo' && res.posts[0].id === c && 'sentAt' in res.posts[0] && 'content' in res.posts[0]);

  await post(w, 'u4', 'dan is switched off #vane');
  await post(w, 'u5', 'eve is hidden #vane');
  await post(w, 'u6', 'fay has no real channel #vane');
  await post(w, 'u1', 'not sent yet #vane', { status: 'scheduled', at: t + 600 });
  await post(w, 'u1', 'cancelled #vane', { status: 'cancelled' });
  await post(w, 'u1', 'failed #vane', { status: 'failed' });
  await post(w, 'u1', 'on telegram #vane', { channel: 'ct-u1' });
  check('not shown: a switched-off, hidden or not live author, a post not sent yet, cancelled, failed, or not on the author\'s page', contents(await ht.taggedPosts(w.env, 'vane')).join('|') === 'third #VANE #other|second #vane|first #Vane');
  const s = await ht.tagStats(w.env, 'vane');
  check('the numbers are the same posts and authors', s.posts === 3 && s.authors === 3 && s.blocked === false);
  const dup = randomUUID();
  await post(w, 'u2', 'one post, two rows #dup', { group: dup }); await post(w, 'u2', 'one post, two rows #dup', { group: dup, channel: 'cv-u2' }).catch(() => {});
  check('a post written once counts once', (await ht.tagStats(w.env, 'dup')).posts === 1);
  check('a tag nobody used has zeros, not an error', JSON.stringify(await ht.tagStats(w.env, 'nobody')) === JSON.stringify({ tag: 'nobody', posts: 0, authors: 0, blocked: false }) && (await ht.taggedPosts(w.env, 'nobody')).posts.length === 0);

  // paging: 45 posts, three in the same second, walked the way the page walks them
  const w2 = world();
  for (let i = 0; i < 45; i++) await post(w2, 'u1', `p${i} #many`, { at: NOW() - 100 - Math.floor(i / 3) * 10 });
  let next = null; const got = []; let pages = 0;
  do { const p = await ht.taggedPosts(w2.env, 'many', { limit: 20, before: next }); got.push(...contents(p)); next = p.next; pages++; } while (next && pages < 10);
  check('45 posts in pages of 20: every post once, 3 pages, the last has no next', pages === 3 && got.length === 45 && new Set(got).size === 45, `${pages}/${got.length}/${new Set(got).size}`);
  const ex = world();
  for (let i = 0; i < 20; i++) await post(ex, 'u1', `q${i} #exact`);
  check('exactly one page: no "next"', (await ht.taggedPosts(ex.env, 'exact', { limit: 20 })).next === null);
  check('a cursor that is not one starts from the top', (await ht.taggedPosts(w2.env, 'many', { limit: 20, before: 'garbage' })).posts.length === 20);

  // blocking
  await ht.setTagBlocked(w.env, 'vane', true, 'spam');
  check('a blocked tag has no page, no count and no posts', (await ht.tagStats(w.env, 'vane')).blocked === true && (await ht.taggedPosts(w.env, 'vane')).posts.length === 0);
  check('and its posts stay on the profiles of their authors', w.db.prepare("SELECT COUNT(*) n FROM posts WHERE content LIKE '%#vane%' AND status = 'sent'").get().n >= 3);
  await ht.setTagBlocked(w.env, 'vane', false);
  check('unblocking brings it back', (await ht.tagStats(w.env, 'vane')).posts === 3);
}

console.log('\nTrending');
{
  const w = world();
  const t = NOW();
  // alpha: 3 authors, 1 post each. beta: 1 author, 5 posts. gamma: 2 authors
  await post(w, 'u1', '#alpha', { at: t - HOUR }); await post(w, 'u2', '#alpha', { at: t - HOUR }); await post(w, 'u3', '#alpha', { at: t - HOUR });
  for (let i = 0; i < 5; i++) await post(w, 'u1', `#beta ${i}`, { at: t - HOUR });
  await post(w, 'u1', '#gamma', { at: t - HOUR }); await post(w, 'u2', '#gamma', { at: t - HOUR });
  const r = await ht.trendingTags(w.env, { limit: 10 });
  check('ranked by different authors, then posts: one account repeating a tag cannot trend it alone', r.tags.map((x) => x.tag).join() === 'alpha,gamma,beta', JSON.stringify(r.tags));
  check('with the numbers, and the day as the window', r.tags[0].authors === 3 && r.tags[2].posts === 5 && r.tags[2].authors === 1 && r.windowHours === 24);
  check('limit', (await ht.trendingTags(w.env, { limit: 2 })).tags.length === 2);

  await post(w, 'u4', '#hiddenone #alpha'); await post(w, 'u5', '#hiddenone #alpha'); await post(w, 'u6', '#hiddenone');
  await post(w, 'u1', '#future', { status: 'scheduled', at: t + HOUR });
  const r2 = await ht.trendingTags(w.env, { limit: 10 });
  check('what is not public does not count: switched off, hidden, not live, not sent', !r2.tags.some((x) => x.tag === 'hiddenone' || x.tag === 'future') && r2.tags[0].authors === 3);
  await ht.setTagBlocked(w.env, 'alpha', true);
  check('a blocked tag leaves trending', !(await ht.trendingTags(w.env, {})).tags.some((x) => x.tag === 'alpha'));

  const quiet = world();
  await post(quiet, 'u1', '#old', { at: t - 3 * DAY }); await post(quiet, 'u2', '#old', { at: t - 3 * DAY });
  const week = await ht.trendingTags(quiet.env, {});
  check('a quiet day widens the window to a week, and says so', week.tags.length === 1 && week.windowHours === 168, JSON.stringify(week));
  await post(quiet, 'u1', '#older', { at: t - 20 * DAY });
  check('and to a month when the week is quiet too', (await ht.trendingTags(quiet.env, { limit: 10 })).windowHours === 720);
  const some = world();
  await post(some, 'u1', '#a1 #a2 #a3', { at: t - HOUR }); await post(some, 'u2', '#old', { at: t - 3 * DAY });
  const stay = await ht.trendingTags(some.env, {});
  check('three tags today are enough: it stays on "today" and ignores the older ones', stay.windowHours === 24 && stay.tags.length === 3 && !stay.tags.some((x) => x.tag === 'old'));
  check('nothing at all: empty, not an error', (await ht.trendingTags(world().env, {})).tags.length === 0);
}

console.log('\nSuggestions');
{
  const w = world();
  await post(w, 'u1', '#vane'); await post(w, 'u2', '#vane #vanilla'); await post(w, 'u3', '#vane #vacation'); await post(w, 'u1', '#vacation');
  await post(w, 'u1', '#привет'); await post(w, 'u5', '#vaporwave');
  const s = (q) => ht.searchTags(w.env, q).then((r) => r.map((x) => x.tag).join());
  check('tags that start with what was typed, the most used first', (await s('va')) === 'vane,vacation,vanilla', await s('va'));
  check('a # in front is fine, and so is any case', (await s('#VA')) === 'vane,vacation,vanilla');
  check('the counts come with it', (await ht.searchTags(w.env, 'van'))[0].posts === 3);
  check('any language', (await s('при')) === 'привет');
  check('hidden authors\' tags are not suggested', !(await s('va')).includes('vaporwave'));
  check('nothing typed, something that is not a tag, or too long: no suggestions', (await s('')) === '' && (await s('a b')) === '' && (await s('x'.repeat(65))) === '' && (await ht.searchTags(w.env, 7)).length === 0);
  await ht.setTagBlocked(w.env, 'vacation', true);
  check('a blocked tag is not suggested', !(await s('va')).includes('vacation'));
  check('limit', (await ht.searchTags(w.env, 'va', 1)).length === 1);
}

console.log('\nThe feed API');
{
  const w = world();
  await post(w, 'u1', 'one #Vane'); await post(w, 'u2', 'two #vane'); await post(w, 'u3', 'other');
  const r = await api(feed.onRequestGet, w, 'tag=vane');
  check('/api/feed?tag= answers with the posts and the tag\'s numbers', r.status === 200 && r.data.posts.length === 2 && r.data.tag.name === 'vane' && r.data.tag.posts === 2 && r.data.tag.authors === 2, JSON.stringify(r.data).slice(0, 200));
  check('written in any case, # and all', (await api(feed.onRequestGet, w, `tag=${encodeURIComponent('#VANE')}`)).data.posts.length === 2);
  check('the whole feed has no tag field', (await api(feed.onRequestGet, w, 'limit=5')).data.tag === undefined);
  check('a tag nobody used: 200, no posts, zeros', (await api(feed.onRequestGet, w, 'tag=nobody')).data.tag.posts === 0);
  check('something that is not a tag: 404', (await api(feed.onRequestGet, w, 'tag=123')).status === 404 && (await api(feed.onRequestGet, w, 'tag=a%20b')).status === 404);
  await ht.setTagBlocked(w.env, 'vane', true);
  check('a blocked tag: 404', (await api(feed.onRequestGet, w, 'tag=vane')).status === 404);
  await ht.setTagBlocked(w.env, 'vane', false);
  const page = await api(feed.onRequestGet, w, 'tag=vane&limit=1');
  const page2 = await api(feed.onRequestGet, w, `tag=vane&limit=1&before=${encodeURIComponent(page.data.next)}`);
  check('paging by `next` works for a tag too', page.data.posts.length === 1 && page2.data.posts.length === 1 && page.data.posts[0].id !== page2.data.posts[0].id && page2.data.next === null);
  const old = world({ migrated: false });
  const missing = await api(feed.onRequestGet, old, 'tag=vane');
  check('before the migration: an empty page, not an error', missing.status === 200 && missing.data.posts.length === 0);

  const tr = await api(trending.onRequestGet, w, 'limit=5');
  check('/api/tags/trending needs no sign-in and is cached for a minute', tr.status === 200 && tr.data.tags[0].tag === 'vane' && /max-age=60/.test(tr.headers.get('cache-control')));
  const se = await api(search.onRequestGet, w, 'q=%23va');
  check('/api/tags/search too', se.status === 200 && se.data.tags[0].tag === 'vane' && /max-age=60/.test(se.headers.get('cache-control')));
  check('with nothing typed: an empty list', (await api(search.onRequestGet, w, '')).data.tags.length === 0);
  const t0 = await api(trending.onRequestGet, old, ''); const s0 = await api(search.onRequestGet, old, 'q=a');
  check('before the migration both answer an empty list (the feed page keeps working)', t0.status === 200 && t0.data.tags.length === 0 && s0.status === 200 && s0.data.tags.length === 0);
  check('only GET', (await api(trending.onRequest, w, '', { method: 'POST', body: {} })).status === 405);
}

console.log('\nThe admin: blocking and the backfill');
{
  const w = world();
  const id1 = await post(w, 'u1', 'old post #Backfill #one', { index: false });
  await post(w, 'u2', 'cancelled #nope', { status: 'cancelled', index: false });
  await post(w, 'u1', 'on telegram #nope', { channel: 'ct-u1', index: false });
  const id3 = await post(w, 'u2', 'scheduled #soon', { status: 'scheduled', at: NOW() + 3600, index: false });
  const r = await api(admin.onRequestPost, w, '', { method: 'POST', body: {} });
  check('the backfill indexes the old posts on the authors\' pages (sent and scheduled), not cancelled ones or other channels', r.status === 200 && r.data.indexed === 3 && r.data.next === null && JSON.stringify(w.db.prepare('SELECT tag FROM post_hashtags ORDER BY tag').all().map((x) => x.tag)) === '["backfill","one","soon"]', JSON.stringify(r.data));
  const again = await api(admin.onRequestPost, w, '', { method: 'POST', body: {} });
  check('safe to run again: nothing doubles', again.status === 200 && w.db.prepare('SELECT COUNT(*) n FROM post_hashtags').get().n === 3);
  const big = world();
  for (let i = 0; i < 7; i++) await post(big, 'u1', `bulk ${i} #bulk`, { index: false });
  let after = null, rounds = 0, scanned = 0;
  do { const x = await api(admin.onRequestPost, big, '', { method: 'POST', body: { after, limit: 3 } }); scanned += x.data.scanned; after = x.data.next; rounds++; } while (after && rounds < 10);
  check('in rounds of 3: 7 posts in 3 rounds, each once', rounds === 3 && scanned === 7 && big.db.prepare('SELECT COUNT(*) n FROM post_hashtags').get().n === 7);
  check('bad input is refused', (await api(admin.onRequestPost, w, '', { method: 'POST', body: { after: 5 } })).status === 400 && (await api(admin.onRequestPost, w, '', { method: 'POST', body: { limit: 'x' } })).status === 400);

  globalThis.__audit = [];
  const blk = await api(admin.onRequestPut, w, '', { method: 'PUT', body: { tag: '#Backfill', blocked: true, reason: 'test' } });
  check('block a tag (any spelling), with a reason, and it is audited', blk.status === 200 && blk.data.tag === 'backfill' && (await ht.tagStats(w.env, 'backfill')).blocked === true && globalThis.__audit.length === 1);
  const ov = await api(admin.onRequestGet, w, '');
  check('the overview: the index, what trends, and the blocked list', ov.status === 200 && ov.data.index.tags === 3 && ov.data.blocked[0].tag === 'backfill' && ov.data.blocked[0].reason === 'test');
  check('unblock', (await api(admin.onRequestPut, w, '', { method: 'PUT', body: { tag: 'backfill', blocked: false } })).status === 200 && (await ht.blockedTags(w.env)).length === 0);
  check('bad input to PUT is refused', (await api(admin.onRequestPut, w, '', { method: 'PUT', body: { tag: '123', blocked: true } })).status === 400 && (await api(admin.onRequestPut, w, '', { method: 'PUT', body: { tag: 'a', blocked: 'yes' } })).status === 400);
  const old = world({ migrated: false });
  check('before the migration: 503 with the command to run', /db:migrate:hashtags/.test((await api(admin.onRequestGet, old, '')).data.error) && (await api(admin.onRequestGet, old, '')).status === 503);
  check('the admin route is behind the admin sign-in', /requireAdmin\(request, env\)/.test(read('functions/api/admin/hashtags.ts')) && (read('functions/api/admin/hashtags.ts').match(/requireAdmin\(request, env\)/g) || []).length === 3);
}

console.log('\nThe links on the public page');
{
  const html = pub.linkifyPost('Hello #Vane, see https://example.com/page#frag and <b>#x</b> #2024');
  check('a tag is a link to its page on the feed', html.includes('<a class="tag" href="https://feed.vaneapp.dev/tag/vane" rel="ugc">#Vane</a>'), html);
  check('an address keeps its own link and is not turned into a tag', html.includes('href="https://example.com/page#frag"') && !html.includes('tag/frag'));
  check('a number is not a link, and everything else is escaped', !html.includes('tag/2024') && html.includes('&lt;b&gt;') && html.includes('>#x</a>'));
  check('rel makes search engines treat it as user content', /rel="ugc"/.test(html));
  const page = pub.renderProfile({ handle: 'a', name: 'A', bio: '', avatar: null, background: null, similar: [], site: 'https://vaneapp.dev', links: [], followers: 0, feed: { tab: 'posts', posts: [{ id: 'p1', handle: 'a', name: 'A', avatar: null, content: 'Hi #Vane', image: null, sentAt: NOW(), likes: 0 }], next: null, paged: false, likedTab: false, scriptHash: 'sha256-x' } });
  check('a whole page carries the link', /<a class="tag" href="https:\/\/feed\.vaneapp\.dev\/tag\/vane"/.test(page));
}

console.log('\nThe pages and the routes');
{
  const mw = read('functions/_middleware.ts'), fh = read('public/feed.html'), fj = read('public/assets/feed.js'), pj = read('public/assets/profile.js'), ins = read('public/assets/insights.js');
  check('/tag/<tag> on the feed host is the feed page; on any other host it goes to the feed host', /const TAG_PAGE = /.test(mw) && /site !== 'feed' && \(TAG_PAGE\.test\(path\) \|\| AUTHOR_PAGE\.test\(path\)\)\) return Response\.redirect\(productUrl\('feed', path\), 308\)/.test(mw) && /if \(TAG_PAGE\.test\(path\) \|\| AUTHOR_PAGE\.test\(path\)\) \{[\s\S]{0,260}rewrite\('\/feed'\)/.test(mw));
  check('the feed host serves the tags API', /FEED_API = \[[^\]]*'\/api\/tags'/.test(mw));
  const re = /^\/tag\/[^/]{1,200}\/?$/;
  check('the route takes /tag/x and /tag/x/, not /tag, /tag/ or deeper paths', re.test('/tag/vane') && re.test('/tag/vane/') && re.test('/tag/' + encodeURIComponent('привет')) && !re.test('/tag') && !re.test('/tag/') && !re.test('/tag/a/b'));
  check('the feed page has the search box, the tag bar, trending and loads the shared module first', ['id="tagSearch"', 'id="q"', 'id="sug"', 'id="tagbar"', 'id="trending"'].every((x) => fh.includes(x)) && fh.indexOf('/assets/hashtags.js') > 0 && fh.indexOf('/assets/hashtags.js') < fh.indexOf('/assets/feed.js'));
  check('anything hidden by the attribute is hidden (the "Show more" fault)', /\[hidden\]\{display:none!important\}/.test(fh));
  check('the feed script reads the tag, asks for it, and puts links (not HTML) in the text', /\/api\/feed\?limit=20' \+ \(TAG \? '&tag='/.test(fj) && /H\.fill\(art\.querySelector\('\.txt'\), p\.content\)/.test(fj) && !/innerHTML = p\.content/.test(fj));
  check('an address in a post opens in a new tab: the card and the open post both use it, a click on a link does not open the post, and the page styles it', /H\.fill\(dBody\.querySelector\('\.dtxt'\), p\.content\)/.test(fj) && /card && !t\.closest\('a, button, textarea, input(, video)?'\)/.test(fj) && /\.txt a:not\(\.tag\),\.dtxt a:not\(\.tag\)\{/.test(fh));
  check('the search box: suggestions as you type, arrows and Enter, the newest keystroke wins', /\/api\/feed\/search\?q=/.test(fj) && /ArrowDown/.test(fj) && /if \(mine !== seq\) return/.test(fj) && /role', 'option'/.test(fj));
  check('trending is on the home page only', /if \(TAG !== null\) tagHeader\(\); else if \(AUTHOR !== null\) authorHeader\(null\); else trending\(\);/.test(fj));
  check('a page that is not a hashtag says so and asks for nothing', /TAG === false/.test(fj) && /Not a hashtag/.test(fj));
  check('your own posts on /profile link their tags, and the module is loaded before the page script', /Vane\.hashtags\.tokenize\(text\)/.test(pj) && read('public/profile.html').indexOf('/assets/hashtags.js') < read('public/profile.html').indexOf('/assets/profile.js'));
  check('the feed is not indexed by search engines, so neither are the tag pages', /noindex/.test(fh));
}

console.log('\nThe routes, with the real middleware');
{
  const db = { prepare: () => ({ bind() { return this; }, async first() { return null; }, async all() { return { results: [] }; }, async run() { return { success: true, meta: {} }; } }), batch: async () => [] };
  async function visit(url) {
    let seen = null;
    const asset = async (r) => { seen = new URL(typeof r === 'string' ? r : r.url).pathname; return new Response('page', { status: 200 }); };
    const env = { DB: db, ASSETS: { fetch: asset } };
    const res = await mw.onRequest({ request: new Request(url), env, next: async (r) => (r ? asset(r) : (seen = 'next', new Response('page', { status: 200 }))), waitUntil() {}, params: {} });
    return { res, seen };
  }
  const t1 = await visit('https://feed.vaneapp.dev/tag/vane');
  check('feed.vaneapp.dev/tag/<tag> serves the feed page', t1.res.status === 200 && t1.seen === '/feed', `${t1.res.status} ${t1.seen}`);
  const t2 = await visit('https://feed.vaneapp.dev/tag/' + encodeURIComponent('привет') + '/');
  check('also a Cyrillic tag, and a slash at the end', t2.res.status === 200 && t2.seen === '/feed');
  const home = await visit('https://feed.vaneapp.dev/');
  check('the feed home is as before', home.res.status === 200 && home.seen === '/feed');
  for (const host of ['vaneapp.dev', 'post.vaneapp.dev', 'studio.vaneapp.dev', 'analytics.vaneapp.dev']) {
    const r = await visit(`https://${host}/tag/vane`);
    check(`${host}/tag/vane goes to the feed host (308)`, r.res.status === 308 && r.res.headers.get('location') === 'https://feed.vaneapp.dev/tag/vane', `${r.res.status} ${r.res.headers.get('location')}`);
  }
  const api1 = await visit('https://feed.vaneapp.dev/api/tags/trending');
  check('the tags API is served on the feed host', api1.res.status === 200 && api1.seen !== null);
  const api2 = await visit('https://feed.vaneapp.dev/api/posts/create');
  check('and the feed host still serves nothing else of the API', api2.res.status !== 200 || api2.seen === null, `${api2.res.status}`);
  const bare = await visit('https://feed.vaneapp.dev/tag');
  check('/tag with no tag is not a tag page', !(bare.res.status === 200 && bare.seen === '/feed'), `${bare.res.status} ${bare.seen}`);
  const local = await visit('http://localhost:8788/tag/vane');
  check('local development is untouched', local.res.status === 200 && local.seen !== '/feed' && !local.res.headers.get('location'));
}

console.log('\nThe composer');
{
  const cx = { window: null, Vane: { esc: (s) => String(s) } }; cx.window = cx; vm.runInNewContext(read('public/assets/insights.js'), cx);
  const T = cx.Vane.tags;
  const crowd = [{ key: 'vane', tag: 'vane', count: 9, crowd: true }, { key: 'vanilla', tag: 'vanilla', count: 4, crowd: true }, { key: 'vacation', tag: 'vacation', count: 2, crowd: true }, { key: 'va', tag: 'va', count: 1, crowd: true }];
  const own = [{ key: 'vane', tag: 'Vane', count: 3, last: 1 }];
  check('other authors\' tags come after yours, and not the ones you already have', T.crowdFor(crowd, own, {}, 'va', 8).map((x) => x.tag).join() === 'vanilla,vacation');
  check('not one already in the draft, and not the word just typed', T.crowdFor(crowd, [], { vanilla: 1 }, 'va', 8).map((x) => x.tag).join() === 'vane,vacation');
  check('at most `room`', T.crowdFor(crowd, [], {}, '', 2).length === 2 && T.crowdFor(crowd, [], {}, '', 0).length === 0 && T.crowdFor(null, [], {}, '', 3).length === 0);
  check('your own tags follow the same rules as the server: a letter is needed, marks belong to a word', JSON.stringify(T.extract('#2024 #Vane #कृपा @name#x #x_1')) === JSON.stringify(['Vane', 'कृपा', 'x_1']) && T.tokenAt('go #cafe', 8).prefix === 'cafe');
  const ia = read('public/assets/insights.js');
  check('the assist asks the server once per prefix for five minutes and paints the other authors\' tags as a second group', /\/api\/tags\/search\?q=/.test(ia) && /\/api\/tags\/trending\?limit=6/.test(ia) && /CROWD_TTL = 5 \* 60 \* 1000/.test(ia) && /'On Vane'/.test(ia) && /Trending on Vane/.test(ia));
  check('one assist, not two: the composer has no second suggestion list', !/hashtag-suggest/.test(read('public/app.html')));
}

console.log('\nThe tables');
{
  const mig = read('migrations/0019-hashtags.sql');
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON'); db.exec(read('schema.sql'));
  let twice = true; try { db.exec(mig); db.exec(mig); } catch { twice = false; }
  check('the migration runs on the current schema, twice', twice);
  const old = new DatabaseSync(':memory:'); old.exec('PRAGMA foreign_keys = ON'); old.exec('CREATE TABLE posts (id TEXT PRIMARY KEY)');
  let alone = true; try { old.exec(mig); } catch { alone = false; }
  const cols = (d, t) => d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).join();
  check('and on a database that only has posts; schema.sql makes the same tables', alone && ['post_hashtags', 'hashtag_blocks'].every((t) => cols(db, t) === cols(old, t)));
  check('the check script, the npm script and the docs know it', /post_hashtags/.test(read('scripts/db-check.sql')) && /db:migrate:hashtags.*0019-hashtags\.sql/.test(read('package.json')) && read('documentation/HASHTAGS.md').includes('db:migrate:hashtags'));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
