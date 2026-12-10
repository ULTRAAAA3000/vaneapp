#!/usr/bin/env node
/**
 * Blocking a person from the feed: PUT/GET /api/blocks and what blocking does, on the REAL code and schema.sql (in-memory SQLite). A person you
 * blocked leaves your lists, your comment threads and your post pages, and the follow between you ends; they are not told.   npm run test:unit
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
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
  `export * as post from '${root}/functions/api/feed/post.ts';`,
  `export * as blocks from '${root}/functions/api/blocks/index.ts';`,
  `export * as comments from '${root}/functions/api/profile/comments/index.ts';`,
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
const ANNA = uuid(1), BEN = uuid(2), CLEO = uuid(3);
const POST = { anna: uuid(101), ben: uuid(102) };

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
  const t = Math.floor(Date.now() / 1000) - 1000;
  let n = 10;
  for (const [id, handle, at] of [[ANNA, 'anna', t], [BEN, 'ben', t + 100], [CLEO, 'cleo', t]]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${handle}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, handle, handle.toUpperCase());
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', ?, '{}', 1)`).run(uuid(++n), id, '@' + handle);
    const vane = uuid(n);
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(uuid(++n), id);
    if (POST[handle]) db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, 'sent', ?)`).run(POST[handle], 'g' + n, id, vane, `post by ${handle}`, at, at);
  }
  return { db, env };
}

const HEAD = { 'content-type': 'application/json', origin: 'https://feed.vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
async function call(env, handler, { method = 'GET', path, body, user } = {}) {
  const h = { ...HEAD };
  if (user) h.cookie = `vane_session=${await m.session.createSession(env, new Request('https://feed.vaneapp.dev/'), user)}`;
  const res = await handler({ request: new Request(`https://feed.vaneapp.dev${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const block = (env, user, handle, on = true) => call(env, m.blocks.onRequestPut, { method: 'PUT', path: '/api/blocks', body: { handle, block: on }, user });
const lists = (env, user, q = '') => call(env, m.feed.onRequestGet, { path: `/api/feed${q}`, user });
const texts = (r) => (r.body.posts || []).map((p) => p.content);

console.log('\nBlocking and unblocking');
{
  const { env, db } = make();
  check('a guest cannot block (401)', (await block(env, null, 'anna')).status === 401);
  check('you cannot block yourself', (await block(env, CLEO, 'cleo')).status === 400);
  check('an unknown handle is a 404', (await block(env, CLEO, 'nobody')).status === 404);
  check('a body without block: true/false is refused', (await call(env, m.blocks.onRequestPut, { method: 'PUT', path: '/api/blocks', body: { handle: 'anna' }, user: CLEO })).status === 400);
  db.prepare('INSERT INTO profile_follows (follower_id, followee_id) VALUES (?, ?)').run(CLEO, ANNA);
  db.prepare('INSERT INTO profile_follows (follower_id, followee_id) VALUES (?, ?)').run(ANNA, CLEO);
  check('blocking works', (await block(env, CLEO, 'anna')).body.blocked === true);
  check('the state of the button says so', (await call(env, m.blocks.onRequestGet, { path: '/api/blocks?handle=anna', user: CLEO })).body.blocked === true);
  check('and it is not "blocked" the other way round', (await call(env, m.blocks.onRequestGet, { path: '/api/blocks?handle=cleo', user: ANNA })).body.blocked === false);
  check('the follow between them ends, both ways', db.prepare('SELECT COUNT(*) c FROM profile_follows').get().c === 0);
  check('your list shows who you blocked', JSON.stringify((await call(env, m.blocks.onRequestGet, { path: '/api/blocks', user: CLEO })).body.blocked.map((b) => b.handle)) === '["anna"]');
  check('your own page has no Block button (self)', (await call(env, m.blocks.onRequestGet, { path: '/api/blocks?handle=cleo', user: CLEO })).body.self === true);
  check('unblocking works', (await block(env, CLEO, 'anna', false)).body.blocked === false && db.prepare('SELECT COUNT(*) c FROM chat_blocks').get().c === 0);
}

console.log('\nWhat a block hides');
{
  const { env, db } = make();
  check('before the block cleo sees both posts', JSON.stringify(texts(await lists(env, CLEO)).sort()) === '["post by anna","post by ben"]');
  await block(env, CLEO, 'anna');
  check('after it, the posts of the blocked author are gone from cleo\'s feed', JSON.stringify(texts(await lists(env, CLEO))) === '["post by ben"]');
  check('and from the author\'s own page as cleo sees it', texts(await lists(env, CLEO, '?handle=anna')).length === 0);
  check('the author\'s page still opens (so the person can unblock)', (await lists(env, CLEO, '?handle=anna')).status === 200);
  check('a guest, and everybody else, still sees the post: nothing changes for them', texts(await lists(env, null)).includes('post by anna') && texts(await lists(env, BEN)).includes('post by anna'));
  check('the post page of a blocked author is not available to cleo', (await call(env, m.post.onRequestGet, { path: `/api/feed/post?id=${POST.anna}`, user: CLEO })).status === 404);
  check('and still opens for ben', (await call(env, m.post.onRequestGet, { path: `/api/feed/post?id=${POST.anna}`, user: BEN })).status === 200);
  check('the blocked person is not told: anna still sees cleo\'s side the same as before', (await lists(env, ANNA)).status === 200);
  // comments: anna comments under ben's post; cleo blocked anna
  db.prepare(`INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?, ?, ?, 'hi from anna')`).run(uuid(201), POST.ben, ANNA);
  db.prepare(`INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?, ?, ?, 'hi from ben')`).run(uuid(202), POST.ben, BEN);
  const mine = await call(env, m.comments.onRequestGet, { path: `/api/profile/comments?postId=${POST.ben}`, user: CLEO });
  check('the comments of a blocked person are not shown to the one who blocked them', JSON.stringify((mine.body.comments || []).map((c) => c.body)) === '["hi from ben"]', JSON.stringify(mine.body));
  const other = await call(env, m.comments.onRequestGet, { path: `/api/profile/comments?postId=${POST.ben}`, user: BEN });
  check('and are still there for everybody else', (other.body.comments || []).length === 2);
  await block(env, CLEO, 'anna', false);
  check('after unblocking the posts come back', texts(await lists(env, CLEO)).includes('post by anna'));
}

console.log('\nA database without the chat tables');
{
  const { env, db } = make();
  db.prepare('DROP TABLE chat_blocks').run();
  check('lists, the block state and the list of blocked people answer instead of failing', (await lists(env, CLEO)).status === 200 && (await call(env, m.blocks.onRequestGet, { path: '/api/blocks?handle=anna', user: CLEO })).status === 200 && (await call(env, m.blocks.onRequestGet, { path: '/api/blocks', user: CLEO })).status === 200);
  check('blocking says what to run (503)', (await block(env, CLEO, 'anna')).status === 503);
}

console.log('\nThe feed host and the page');
check('the feed host serves /api/blocks', /FEED_API = \[[^\]]*'\/api\/blocks'/.test(read('functions/_middleware.ts')));
const html = read('public/feed.html'), js = read('public/assets/feed.js');
check('the author page has a Block button, hidden until the script decides', /id="aBlock"[^>]*hidden/.test(html));
check('a guest pressing it gets the log-in sheet', /askLogin\('block'\)/.test(js) && /block: \{ icon: 'user'/.test(js));
check('blocking asks twice (a second tap within 4 seconds) and unblocking does not', /!BLK\.on && !BLK\.arm/.test(js) && /window\.setTimeout\(blkPaint, 4000\)/.test(js));
check('the list is reloaded after a block, so the posts vanish at once', /toast\('ok', want \? 'You blocked[\s\S]{0,160}reloadFeed\(\)/.test(js));
check('a blocked author hides the Follow button, and your own page has neither', /folBtn\.hidden = BLK\.on \|\| FOL\.self/.test(js) && /if \(r\.data\.self\) \{ blkBtn\.hidden = true/.test(js));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
