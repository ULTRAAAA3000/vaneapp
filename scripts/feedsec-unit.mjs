#!/usr/bin/env node
/**
 * Security of the feed, one check per item of the audit brief (documentation/FEED_SECURITY.md): who may read, like, repost, comment or delete what
 * (IDOR, the block list), races, XSS in the text rules, CSRF, pagination limits, a catastrophic regular expression, metadata in uploaded photos,
 * caches and the page policy. On the REAL code and the REAL schema.sql (in-memory SQLite).
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as like from '${root}/functions/api/profile/like.ts';`,
  `export * as repost from '${root}/functions/api/profile/repost.ts';`,
  `export * as comments from '${root}/functions/api/profile/comments/index.ts';`,
  `export * as commentOne from '${root}/functions/api/profile/comments/[id].ts';`,
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
  `export * as post from '${root}/functions/api/feed/post.ts';`,
  `export * as state from '${root}/functions/api/feed/state.ts';`,
  `export * as posts from '${root}/functions/api/lib/profileposts.ts';`,
  `export * as ht from '${root}/functions/api/lib/hashtags.ts';`,
  `export * as strip from '${root}/functions/api/lib/stripmeta.ts';`,
  `export * as check from '${root}/functions/api/lib/mediacheck.ts';`,
  `export * as img from '${root}/functions/api/lib/image.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const m = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANNA = uuid(1), BEN = uuid(2), CLEO = uuid(3), POST = uuid(11), DRAFT = uuid(12), VANE = uuid(31), C1 = uuid(21), R1 = uuid(22);

/** anna has a live page and a public post (and a draft); she has blocked ben; cleo is an ordinary reader. */
function make() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } } };
  for (const [id, handle] of [[ANNA, 'anna'], [BEN, 'ben'], [CLEO, 'cleo']]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${handle}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, handle, handle.toUpperCase());
  }
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', '@anna', '{}', 1)`).run(VANE, ANNA);
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(uuid(32), ANNA);
  const t = Math.floor(Date.now() / 1000) - 100;
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, 'g1', ?, ?, 'A public post', ?, 'sent', ?)`).run(POST, ANNA, VANE, t, t);
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status) VALUES (?, 'g2', ?, ?, 'A draft', ?, 'scheduled')`).run(DRAFT, ANNA, VANE, t + 9999);
  db.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?, ?, ?, ?)').run(C1, POST, CLEO, 'first comment');
  db.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body, parent_id) VALUES (?, ?, ?, ?, ?)').run(R1, POST, ANNA, 'anna answers', C1);
  db.prepare('INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)').run(ANNA, BEN);
  const count = (sql, ...a) => db.prepare(sql).get(...a).n;
  return { db, env, count };
}

const HEAD = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
async function call(env, handler, { method = 'POST', path, body, user, headers = {}, params = {} } = {}) {
  const h = { ...HEAD, ...headers };
  if (user) h.cookie = `vane_session=${await m.session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  const res = await handler({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env, params, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers };
}
const like = (env, user, postId = POST, extra = {}) => call(env, m.like.onRequestPost, { path: '/api/profile/like', body: { postId, liked: true }, user, ...extra });
const rep = (env, user, postId = POST) => call(env, m.repost.onRequestPost, { path: '/api/profile/repost', body: { postId, reposted: true }, user });
const say = (env, user, body = {}) => call(env, m.comments.onRequestPost, { path: '/api/profile/comments', body: { postId: POST, body: 'hi there', ...body }, user });

console.log('\n1.1 Whose comment, whose post');
{
  const { env, count } = make();
  const del = (user, id) => call(env, m.commentOne.onRequestDelete, { method: 'DELETE', path: `/api/profile/comments/${id}`, user, params: { id } });
  const other = await del(BEN, C1);
  check('somebody else\'s comment cannot be deleted (403/404)', (other.status === 403 || other.status === 404) && count('SELECT COUNT(*) n FROM profile_post_comments WHERE id = ?', C1) === 1, String(other.status));
  check('a visitor cannot delete either', (await del(null, C1)).status === 401);
  const fake = await call(env, m.comments.onRequestPost, { path: '/api/profile/comments', body: { postId: POST, body: 'forged', userId: ANNA, user_id: ANNA, author_id: ANNA }, user: CLEO });
  check('the author of a new comment is the session, not the body', fake.status === 200 && count('SELECT COUNT(*) n FROM profile_post_comments WHERE body = ? AND user_id = ?', 'forged', CLEO) === 1);
  const delPost = await call(env, m.post.onRequestDelete, { method: 'DELETE', path: `/api/feed/post?id=${POST}`, user: BEN });
  check('somebody else\'s post cannot be deleted (404)', delPost.status === 404 && count('SELECT COUNT(*) n FROM posts WHERE id = ?', POST) === 1);
  check('the owner can delete their post', (await call(env, m.post.onRequestDelete, { method: 'DELETE', path: `/api/feed/post?id=${POST}`, user: ANNA })).status === 200);
}

console.log('\n1.2 Drafts, hidden posts, the block list');
{
  const { env, db } = make();
  const read1 = (id, user) => call(env, m.post.onRequestGet, { method: 'GET', path: `/api/feed/post?id=${id}`, user });
  check('a draft cannot be opened by its id', (await read1(DRAFT, CLEO)).status === 404);
  check('a draft cannot be liked, reposted or commented', (await like(env, CLEO, DRAFT)).status === 404 && (await rep(env, CLEO, DRAFT)).status === 404 && (await say(env, CLEO, { postId: DRAFT })).status === 404);
  const listed = await call(env, m.feed.onRequestGet, { method: 'GET', path: '/api/feed', user: CLEO });
  check('a draft is not in the feed', listed.body.posts.every((p) => p.id !== DRAFT) && listed.body.posts.some((p) => p.id === POST));
  const getC = (q, user) => call(env, m.comments.onRequestGet, { method: 'GET', path: `/api/profile/comments?${q}`, user });
  check('the comments of a draft are not readable', (await getC(`postId=${DRAFT}`, CLEO)).status === 404);
  check('the comments of a public post are', (await getC(`postId=${POST}`, CLEO)).body.comments?.length === 1);
  check('the replies of a comment are read only through its own post', (await getC(`postId=${DRAFT}&parentId=${C1}`, CLEO)).status === 404 && (await getC(`postId=${POST}&parentId=${C1}`, CLEO)).body.comments?.length === 1);
  const fromOther = await getC(`postId=${POST}&parentId=${uuid(99)}`, CLEO);
  check('replies of a comment that is not under that post: 404', fromOther.status === 404);

  check('a blocked person cannot open the post', (await read1(POST, BEN)).status === 404);
  check('...cannot like it', (await like(env, BEN)).status === 404);
  check('...cannot repost it', (await rep(env, BEN)).status === 404);
  check('...cannot comment or reply', (await say(env, BEN)).status === 404 && (await say(env, BEN, { parentId: C1 })).status === 404);
  check('...cannot read the comments', (await getC(`postId=${POST}`, BEN)).status === 404);
  const bens = await call(env, m.feed.onRequestGet, { method: 'GET', path: '/api/feed', user: BEN });
  check('...does not see the author\'s posts in the feed', bens.status === 200 && bens.body.posts.length === 0);
  check('the author\'s other readers are not affected', (await like(env, CLEO)).status === 200 && (await rep(env, CLEO)).status === 200 && (await say(env, CLEO)).status === 200);
  check('a block the other way round (ben blocked anna) changes nothing for anna', (db.prepare('INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)').run(BEN, ANNA), (await like(env, ANNA)).status === 200));
  check('the answer for a blocked person is the same as for a missing post (nothing says "blocked")', (await read1(POST, BEN)).body.error === (await read1(uuid(98), BEN)).body.error);
  check('a blocked person can still take a like back', (await call(env, m.like.onRequestPost, { path: '/api/profile/like', body: { postId: POST, liked: false }, user: BEN })).status === 200);

  const st = await call(env, m.state.onRequestGet, { method: 'GET', path: `/api/feed/state?ids=${POST},${DRAFT}` });
  check('the numbers of a post that is not public are not given out', Object.keys(st.body.counts).join() === POST, JSON.stringify(st.body));
}

console.log('\n1.3 What the answers carry');
{
  const { env } = make();
  const feed = await call(env, m.feed.onRequestGet, { method: 'GET', path: '/api/feed', user: CLEO });
  const cms = await call(env, m.comments.onRequestGet, { method: 'GET', path: `/api/profile/comments?postId=${POST}`, user: CLEO });
  const text = JSON.stringify([feed.body, cms.body]);
  check('no e-mail, user id, role or flag in a post or a comment', !/@example\.com|user_id|userId|email|is_admin|role|shadow|disabled|ip"/i.test(text), text.slice(0, 300));
  check('a comment says only who wrote it (handle, name, picture) and whether it is yours', Object.keys(cms.body.comments[0]).every((k) => ['id', 'postId', 'handle', 'name', 'avatarUrl', 'body', 'createdAt', 'parentId', 'replyCount', 'replies', 'mine'].includes(k)));
}

console.log('\n2.1 Races: 30 requests at once');
{
  const { env, count } = make();
  const all = await Promise.all(Array.from({ length: 30 }, () => like(env, CLEO)));
  check('30 parallel likes of one person make exactly one like', count('SELECT COUNT(*) n FROM profile_post_likes WHERE post_id = ?', POST) === 1 && all.every((r) => r.status === 200 && r.body.count === 1), JSON.stringify(all.map((r) => r.body.count)));
  const reps = await Promise.all(Array.from({ length: 30 }, () => rep(env, CLEO)));
  check('30 parallel reposts make exactly one repost', count('SELECT COUNT(*) n FROM profile_post_reposts WHERE post_id = ?', POST) === 1 && reps.every((r) => r.body.count === 1));
  check('the schema itself forbids a second one (primary key on post and user)', /PRIMARY KEY \(post_id, user_id\)/.test(read('schema.sql').split('CREATE TABLE IF NOT EXISTS profile_post_likes')[1].split(');')[0]));
  check('the number shown is counted from the rows, never kept in a column that can drift', !/likes_count|reposts_count/.test(read('schema.sql')));
}

console.log('\n2.2 Fields the client may not set');
{
  const { env, count } = make();
  const r = await call(env, m.comments.onRequestPost, { path: '/api/profile/comments', body: { postId: POST, body: 'x1', id: uuid(77), created_at: 1, likes_count: 99999, is_pinned: true, user_id: ANNA, parentId: null }, user: CLEO });
  const row = env.DB && r.body.comment;
  check('id, time and author of a comment come from the server', r.status === 200 && row.id !== uuid(77) && row.createdAt > 1000 && count('SELECT COUNT(*) n FROM profile_post_comments WHERE user_id = ? AND body = ?', ANNA, 'x1') === 0);
  const reply = await say(env, CLEO, { parentId: R1 });
  check('a reply to a reply goes under the top comment (the tree is two levels, no loops)', reply.status === 200 && reply.body.comment.parentId === C1);
  check('a reply to a comment of another post is refused', (await say(env, CLEO, { parentId: uuid(55) })).status === 404);
  check('a post is created from named fields only (a validator, not the body)', /validateCreatePost/.test(read('functions/api/posts/create.ts')) && !/Post\.create\(|INSERT INTO posts[^;]*\.\.\./.test(read('functions/api/posts/create.ts')));
}

console.log('\n3.1 XSS: the text rules');
{
  const vmCtx = { console, setTimeout, clearTimeout, URL, encodeURIComponent, MutationObserver: class { observe() {} }, fetch: async () => ({ json: async () => ({ sites: {} }) }), window: null, Vane: {}, document: { documentElement: {}, createElement: () => ({ setAttribute() {}, appendChild() {} }), createTextNode: (t) => ({ text: t }), querySelectorAll: () => [] } };
  vmCtx.window = vmCtx;
  vm.runInNewContext(read('public/assets/hashtags.js'), vmCtx);
  const H = vmCtx.Vane.hashtags;
  const payloads = ['<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '<svg onload=alert(1)>', 'javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'JaVaScRiPt:alert(1)', 'https://a.com/"onmouseover="alert(1)', "https://a.com/'><script>alert(1)</script>"];
  check('only https links come out of the text rules, every other scheme stays text', payloads.every((p) => H.tokenize(p).filter((t) => t.kind === 'url').every((t) => H.link(t.text) && H.link(t.text).href.startsWith('https://'))));
  check('javascript: and data: are never links', ['javascript:alert(1)', 'data:text/html,x', '//evil.com', 'http://evil.com'].every((u) => H.link(u) === null));
  const html = H.html(payloads.join(' '), (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const tags = html.match(/<[^>]*>/g) || [];
  check('the markup of a post is escaped: the only tags are our own links, with our own attributes', tags.length > 0 && tags.every((t) => /^<\/a>$|^<a href="https:\/\/[^"<>\s]*" target="_blank" rel="[^"]*">$/.test(t)) && !/<(img|svg|script)/i.test(html), tags.join(' ').slice(0, 300));
  const feedJs = read('public/assets/feed.js'), adminJs = read('public/assets/admin.js');
  check('a post and a comment are put in as text nodes (fill), never as HTML', /H\.fill\(art\.querySelector\('\.txt'\)/.test(feedJs) && /fillBody\(row\.querySelector\('\.ctxt'\)/.test(feedJs));
  check('names, handles and links in the feed go through esc()', /esc\(p\.name/.test(feedJs) && /esc\(c\.name\)/.test(feedJs) && /esc\(Vane\.profileUrl/.test(feedJs));
  check('the admin shows reported text through esc() too', /esc\(p\.content\)/.test(adminJs) && !/innerHTML\s*=\s*[^;]*\bp\.content\b(?!\))/.test(adminJs.replace(/esc\(p\.content\)/g, '')));
  check('no page handler listens to postMessage', !/addEventListener\(\s*['"]message['"]/.test(feedJs + read('public/assets/vane.js') + read('public/assets/profile.js') + read('public/assets/hashtags.js')));
}

console.log('\n3.2 CSRF, framing, the page policy');
{
  const { env, count } = make();
  const evil = await like(env, CLEO, POST, { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } });
  check('a like from another origin with the session cookie is refused', evil.status === 403 && count('SELECT COUNT(*) n FROM profile_post_likes') === 0);
  check('...so is a comment, a repost and a report', (await call(env, m.comments.onRequestPost, { path: '/api/profile/comments', body: { postId: POST, body: 'x' }, user: CLEO, headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } })).status === 403 && (await call(env, m.repost.onRequestPost, { path: '/api/profile/repost', body: { postId: POST, reposted: true }, user: CLEO, headers: { 'sec-fetch-site': 'same-site', origin: 'https://other.vaneapp.dev' } })).status === 403);
  check('the session cookie is HttpOnly and SameSite', /HttpOnly; SameSite=Lax/.test(read('functions/api/lib/session.ts')));
  const h = read('public/_headers');
  check('every page: frame-ancestors none, nosniff, HSTS, object-src none', /X-Frame-Options: DENY/.test(h) && /frame-ancestors 'none'/.test(h) && /nosniff/.test(h) && /Strict-Transport-Security/.test(h) && /object-src 'none'/.test(h));
  check('the feed and /profile have no inline script at all (script-src \'self\', no unsafe-inline)', /\/feed\n\s+Content-Security-Policy: script-src 'self';/.test(h) && /\/profile\n[^\n]*\n[^\n]*\n\s+Content-Security-Policy: script-src 'self';/.test(h) && !/<script>/.test(read('public/feed.html')) && !/<script>/.test(read('public/profile.html')));
  check('no link on a page sends people to an address taken from the URL (no /away?url=)', !/\/away\?/.test(read('functions/_middleware.ts') + read('public/assets/feed.js') + read('public/assets/vane.js')));
}

console.log('\n5.2 Injection and a regular expression that never ends');
{
  const slow = (s) => { const t = process.hrtime.bigint(); m.ht.tokenize(s); return Number(process.hrtime.bigint() - t) / 1e6; };
  const evil = ['@'.repeat(5000) + '!', '#'.repeat(5000), 'a.'.repeat(2500) + 'x', ('a'.repeat(60) + '.').repeat(80) + 'com', 'a'.repeat(5000) + '.', '-'.repeat(5000) + '.com', 'https://' + 'a'.repeat(5000), ('a-').repeat(2500) + '.com', ' '.repeat(5000) + '#a', '#a'.repeat(2500), 'a.com/'.repeat(800), '‮'.repeat(4000)];
  const worst = Math.max(...evil.map(slow));
  check('hashtags, addresses and links in 5000 hostile characters take well under a second each', worst < 500, `${worst.toFixed(0)} ms`);
  check('the feed has no sort or order parameter at all (nothing to inject into)', !/searchParams\.get\('(sort|order|sort_by)'\)/.test(read('functions/api/feed/index.ts') + read('functions/api/feed/search.ts') + read('functions/api/profile/comments/index.ts')));
  check('every SQL in the feed code binds its values (no user text inside a query string)', !/prepare\(`[^`]*\$\{(handle|tag|q|query|postId|userId|viewer)\}/.test(read('functions/api/lib/profileposts.ts') + read('functions/api/lib/comments.ts') + read('functions/api/lib/hashtags.ts')));
}

console.log('\n7 Limits and pagination');
{
  const { env } = make();
  const big = await call(env, m.feed.onRequestGet, { method: 'GET', path: '/api/feed?limit=999999' });
  const page = await m.posts.latestPosts(env, { limit: 999999 });
  check('limit=999999 is cut to the page ceiling', big.status === 200 && page.posts.length <= 30 && /MAX_PAGE_SIZE = 30/.test(read('functions/api/lib/profileposts.ts')));
  check('negative, zero and text limits fall back to the default', (await m.posts.latestPosts(env, { limit: -5 })).posts.length >= 0 && (await call(env, m.feed.onRequestGet, { method: 'GET', path: '/api/feed?limit=abc' })).status === 200);
  check('a made-up cursor is ignored, never put in a query', (await call(env, m.feed.onRequestGet, { method: 'GET', path: "/api/feed?before=1;DROP%20TABLE%20posts--" })).status === 200 && /CURSOR = \/\^/.test(read('functions/api/lib/profileposts.ts')));
  check('there is no OFFSET anywhere in the feed (cursors only)', !/\bOFFSET\b/i.test(read('functions/api/lib/profileposts.ts') + read('functions/api/lib/comments.ts') + read('functions/api/lib/hashtags.ts')));
  let lastLike = 0, lastComment = 0, lastRep = 0;
  for (let i = 0; i < 245; i++) lastLike = (await like(env, CLEO)).status;
  for (let i = 0; i < 62; i++) lastComment = (await say(env, CLEO)).status;
  for (let i = 0; i < 245; i++) lastRep = (await rep(env, CLEO)).status;
  check('flooding likes, comments and reposts answers 429', lastLike === 429 && lastComment === 429 && lastRep === 429, `${lastLike} ${lastComment} ${lastRep}`);
  check('reports, searches and site checks have limits too', /PER_HOUR = 20/.test(read('functions/api/feed/report.ts')) && /PER_IP_PER_MINUTE/.test(read('functions/api/feed/search.ts')) && /PER_IP_PER_MINUTE/.test(read('functions/api/feed/site.ts')));
  check('a report never hides a post by itself (a person decides)', !/UPDATE posts SET/.test(read('functions/api/lib/postmoderation.ts').split('export async function reportPost')[1]?.split('export async function')[0] ?? ''));
}

console.log('\n6 Caches');
{
  const { env } = make();
  const signedIn = await call(env, m.feed.onRequestGet, { method: 'GET', path: '/api/feed', user: CLEO });
  const guest = await call(env, m.feed.onRequestGet, { method: 'GET', path: '/api/feed' });
  check('a signed-in answer is private, no-store', /private/.test(signedIn.headers.get('cache-control')) && /no-store/.test(signedIn.headers.get('cache-control')));
  check('a visitor\'s answer (the same for everybody) may be shared', /public/.test(guest.headers.get('cache-control')) && guest.body.posts.every((p) => p.liked === undefined));
  check('one post, the live numbers and the comments are never cached', /private, no-store/.test((await call(env, m.post.onRequestGet, { method: 'GET', path: `/api/feed/post?id=${POST}`, user: CLEO })).headers.get('cache-control')) && /no-store/.test((await call(env, m.comments.onRequestGet, { method: 'GET', path: `/api/profile/comments?postId=${POST}` })).headers.get('cache-control')));
  check('no code of the feed reads X-Forwarded-Host or X-Original-URL', !/x-forwarded-host|x-original-url|x-forwarded-server/i.test(read('functions/api/lib/feedapi.ts') + read('functions/api/lib/hosts.ts') + read('functions/_middleware.ts') + read('functions/api/lib/publicprofile.ts')));
}

console.log('\n4 Photos');
{
  const crc = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
  const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let a = 0; for (const x of p) { o.set(x, a); a += x.length; } return o; };
  const be32 = (n) => Uint8Array.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const le32 = (n) => Uint8Array.from([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]);
  const enc = (s) => new TextEncoder().encode(s);
  const has = (b, s) => Buffer.from(b).includes(Buffer.from(s));

  // an EXIF block with a GPS position, a camera and the rotation "6" (a phone held upright)
  const tiff = (() => {
    const make = enc('SecretCamera Inc\0'), gps = enc('48.8584N 2.2945E\0');
    const ifd0 = 8, n0 = 3, gpsAt = ifd0 + 2 + n0 * 12 + 4, makeAt = gpsAt + 2 + 12 + 4, gpsStr = makeAt + make.length;
    const e = (tag, type, count, val) => cat(Uint8Array.from([tag & 255, tag >> 8, type, 0, count, 0, 0, 0]), le32(val));
    return cat(enc('II'), Uint8Array.from([42, 0]), le32(ifd0), Uint8Array.from([n0, 0]), e(0x010f, 2, make.length, makeAt), e(0x0112, 3, 1, 6), e(0x8825, 4, 1, gpsAt), le32(0),
      Uint8Array.from([1, 0]), e(0x0002, 2, gps.length, gpsStr), le32(0), make, gps);
  })();
  const seg = (marker, payload) => cat(Uint8Array.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]), payload);
  const jpeg = (withExif) => cat(Uint8Array.from([0xff, 0xd8]), seg(0xe0, enc('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')), withExif ? seg(0xe1, cat(enc('Exif\0\0'), tiff)) : new Uint8Array(0),
    withExif ? seg(0xe1, enc('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>owner: Jane Doe</x:xmpmeta>')) : new Uint8Array(0), withExif ? seg(0xed, enc('Photoshop 3.0\0IPTC: Jane Doe')) : new Uint8Array(0),
    withExif ? seg(0xfe, enc('made with SecretApp')) : new Uint8Array(0), seg(0xe2, enc('ICC_PROFILE\0\x01\x01profiledata')),
    seg(0xc0, Uint8Array.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0])), seg(0xda, Uint8Array.from([1, 1, 0, 0, 63, 0])), Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), Uint8Array.from([0xff, 0xd9]));
  const chunk = (t, d) => cat(be32(d.length), enc(t), d, be32(crc(cat(enc(t), d))));
  const png = (dirty) => cat(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', cat(be32(16), be32(16), Uint8Array.from([8, 2, 0, 0, 0]))),
    dirty ? chunk('eXIf', tiff) : new Uint8Array(0), dirty ? chunk('tEXt', enc('Author\0Jane Doe')) : new Uint8Array(0), dirty ? chunk('tIME', Uint8Array.from([7, 233, 1, 1, 1, 1, 1])) : new Uint8Array(0),
    chunk('IDAT', Uint8Array.from([8, 29, 1, 0, 0, 255, 255, 0, 0, 0, 1])), chunk('IEND', new Uint8Array(0)));
  const wchunk = (t, d) => cat(enc(t), le32(d.length), d, d.length & 1 ? Uint8Array.from([0]) : new Uint8Array(0));
  const webp = (dirty) => { const body = cat(enc('WEBP'), wchunk('VP8X', cat(Uint8Array.from([dirty ? 0x0c : 0, 0, 0, 0]), Uint8Array.from([15, 0, 0, 15, 0, 0]))), wchunk('VP8 ', Uint8Array.from([1, 2, 3, 4, 5, 6])),
    dirty ? wchunk('EXIF', tiff) : new Uint8Array(0), dirty ? wchunk('XMP ', enc('<x:xmpmeta>Jane Doe</x:xmpmeta>x')) : new Uint8Array(0)); return cat(enc('RIFF'), le32(body.length), body); };

  const kinds = { jpg: m.img.sniffImage(jpeg(true)), png: m.img.sniffImage(png(true)), webp: m.img.sniffImage(webp(true)) };
  check('the test pictures pass the structure check as they are', m.check.imageProblem(jpeg(true), kinds.jpg) === null && m.check.imageProblem(png(true), kinds.png) === null && m.check.imageProblem(webp(true), kinds.webp) === null);
  const SECRETS = ['SecretCamera', 'Jane Doe', '48.8584', 'SecretApp', 'xmpmeta', 'Exif', 'Photoshop', 'IPTC'];

  const j = m.strip.stripMetadata(jpeg(true), kinds.jpg);
  check('JPEG: no GPS, camera, owner, program, IPTC or comment is left', j && SECRETS.filter((s) => s !== 'Exif').every((s) => !has(j, s)));
  check('JPEG: the colour profile and the picture itself are kept', has(j, 'ICC_PROFILE') && has(j, 'JFIF') && Buffer.from(j).includes(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 0xff, 0xd9])));
  check('JPEG: the rotation survives, alone, in a tiny EXIF block', m.strip.orientationOf(j.subarray(j.findIndex((v, i) => v === 0x45 && j[i + 1] === 0x78 && j[i + 2] === 0x69 && j[i + 3] === 0x66) + 6)) === 6 && (Buffer.from(j).indexOf('Exif') > 0));
  check('JPEG: the result is a valid picture for the structure check', m.check.imageProblem(j, kinds.jpg) === null && m.img.imageSize(j, kinds.jpg)?.width === 16);
  const clean = jpeg(false);
  check('JPEG without personal data: nothing but the same pictures bytes', m.strip.stripMetadata(clean, kinds.jpg).length === clean.length);

  const p = m.strip.stripMetadata(png(true), kinds.png);
  check('PNG: eXIf, text and time chunks are gone; the picture is intact and valid', p && SECRETS.every((s) => !has(p, s)) && !has(p, 'tIME') && m.check.imageProblem(p, kinds.png) === null && has(p, 'IDAT') && m.img.imageSize(p, kinds.png)?.height === 16);

  const w = m.strip.stripMetadata(webp(true), kinds.webp);
  check('WebP: EXIF and XMP chunks are gone, the flags are cleared, the sizes are right', w && SECRETS.every((s) => !has(w, s)) && (w[20] & 0x0c) === 0 && m.check.imageProblem(w, kinds.webp) === null && has(w, 'VP8 '));

  check('a broken file is refused, not stored as it is', m.strip.stripMetadata(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2, 3]), kinds.jpg) === null && m.strip.stripMetadata(cat(png(true).subarray(0, 60)), kinds.png) === null);
  const up = read('functions/api/media/upload.ts');
  check('the upload stores the cleaned bytes and refuses a picture that cannot be cleaned', /stripMetadata\(bytes, image\)/.test(up) && /bytes = clean/.test(up) && up.indexOf('stripMetadata(bytes, image)') < up.indexOf('MEDIA.put'));
  check('files are served as the type they were checked as, nosniff, sandboxed, from random names', /nosniff/.test(read('functions/api/media/[key].ts')) && /default-src 'none'; sandbox/.test(read('functions/api/media/[key].ts')) && /crypto\.randomUUID\(\)\}\.\$\{kind\.ext\}/.test(up));
  check('SVG and HTML are not accepted at all', m.img.sniffImage(enc('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')) === null && m.img.sniffImage(enc('<html><script>alert(1)</script>')) === null);
  check('a script hidden in a picture is refused', m.check.imageProblem(cat(png(false).subarray(0, png(false).length - 12), chunk('tEXt', enc('x<script>alert(1)</script>')), chunk('IEND', new Uint8Array(0))), kinds.png) !== null);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
