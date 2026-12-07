#!/usr/bin/env node
/**
 * Reposts: reposting a public post onto your own page, taking it back, the "Reposted" tab, its privacy toggle, and the route.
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
  `export * as pp from '${root}/functions/api/lib/profileposts.ts';`,
  `export * as route from '${root}/functions/api/profile/repost.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { pp, route, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const quiet = console.error; console.error = () => {};

const NOW = Math.floor(Date.now() / 1000);
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function fresh({ old = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  let schema = readFileSync('schema.sql', 'utf8');
  if (old) {
    schema = schema.split('-- ───────────────────────── Profile posts: reposts')[0]
      .replace(/,\s*show_reposted\s+INTEGER NOT NULL DEFAULT 1 CHECK \(show_reposted IN \(0, 1\)\)/, '');
  }
  db.exec(schema);
  const wrap = (sql) => { let args = []; const st = {
    bind(...a) { args = a; return st; },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
  }; return st; };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: wrap } };
  for (const id of ['alice', 'bob', 'carol']) db.prepare(`INSERT INTO users (id, email) VALUES (?, ?)`).run(id, `${id}@example.com`);
  return { db, env };
}
const addChannel = (db, user, type, o = {}) => { const id = o.id ?? uuid(); db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, ?, '{}', ?)`).run(id, user, type, o.name ?? `${type}-${user}`, o.active ?? 1); return id; };
const addProfile = (db, user, handle, o = {}) => db.prepare(`INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, ?)`).run(user, handle, o.name ?? handle.toUpperCase(), o.enabled ?? 1);
let pn = 0;
const addPost = (db, user, ch, o = {}) => {
  const id = o.id ?? uuid(); pn++;
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status, external_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, id, user, ch, o.content ?? `post ${pn}`, '[]', o.at ?? NOW - pn * 60, o.status ?? 'sent', null, (o.status ?? 'sent') === 'sent' ? (o.at ?? NOW - pn * 60) : null);
  return id;
};
/** alice: a live profile with one sent post. bob has no live channel: his posts are not public. */
function world() {
  const w = fresh();
  w.tgA = addChannel(w.db, 'alice', 'telegram'); w.vA = addChannel(w.db, 'alice', 'vane', { name: '@alice' }); addProfile(w.db, 'alice', 'alice');
  w.vB = addChannel(w.db, 'bob', 'vane', { name: '@bob' }); addProfile(w.db, 'bob', 'bob');
  w.post = addPost(w.db, 'alice', w.vA);
  w.hiddenPost = addPost(w.db, 'bob', w.vB);
  return w;
}
async function call(env, handler, { method = 'GET', path, user, body }) {
  const headers = { 'cf-connecting-ip': '203.0.113.7' };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  if (method !== 'GET') { headers.origin = 'https://vaneapp.dev'; headers['sec-fetch-site'] = 'same-origin'; headers['content-type'] = 'application/json'; }
  const req = new Request(`https://vaneapp.dev${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, data, text, headers: res.headers };
}

console.log('\nsetRepost / repostedPosts / repostCounts / repostedByViewer');
{
  const { env, post } = world();
  const r1 = await pp.setRepost(env, 'carol', post, true);
  check('reposting a public post succeeds', r1.ok && r1.reposted === true && r1.count === 1, JSON.stringify(r1));

  const r2 = await pp.setRepost(env, 'carol', post, true);
  check('reposting the same post again is a clean no-op (still one repost)', r2.ok && r2.count === 1);

  const r3 = await pp.setRepost(env, 'bob', post, true);
  check('a second account reposting bumps the count', r3.ok && r3.count === 2);

  const page = await pp.repostedPosts(env, 'carol');
  check('shows on the reposter\'s own "Reposted" tab', page.posts.length === 1 && page.posts[0].id === post);

  const counts = await pp.repostCounts(env, [post]);
  check('repostCounts reports the total', counts[post] === 2);

  const by = await pp.repostedByViewer(env, 'carol', [post]);
  check('repostedByViewer marks it for the reposter', by.has(post));
  const byBob2 = await pp.repostedByViewer(env, 'alice', [post]);
  check('…but not for somebody who has not reposted it', !byBob2.has(post));

  const undo = await pp.setRepost(env, 'carol', post, false);
  check('taking a repost back works', undo.ok && undo.reposted === false && undo.count === 1);
  const pageAfter = await pp.repostedPosts(env, 'carol');
  check('…and it leaves the Reposted tab', pageAfter.posts.length === 0);
}

console.log('\nonly a public post may be reposted');
{
  const { env, hiddenPost } = world();
  const r = await pp.setRepost(env, 'alice', hiddenPost, true);
  check('a post behind a channel with no real integration is not public', !r.ok && r.status === 404);
  const r2 = await pp.setRepost(env, 'alice', uuid(), true);
  check('a post that does not exist is not public either', !r2.ok && r2.status === 404);
}

console.log('\n"Reposted" tab privacy');
{
  const { env } = world();
  check('public by default (no row yet)', await pp.showReposted(env, 'alice'));
  await pp.setShowReposted(env, 'alice', false);
  check('can be switched off', !(await pp.showReposted(env, 'alice')));
  await pp.setShowReposted(env, 'alice', true);
  check('and back on', await pp.showReposted(env, 'alice'));
}

console.log('\na database from before the migration');
{
  const old = fresh({ old: true });
  old.vA = addChannel(old.db, 'alice', 'vane', { name: '@alice' }); old.tgA = addChannel(old.db, 'alice', 'telegram'); addProfile(old.db, 'alice', 'alice');
  const id = addPost(old.db, 'alice', old.vA);
  check('listing gives an empty page, not an error', (await pp.repostedPosts(old.env, 'alice')).posts.length === 0);
  check('counts come back zero', (await pp.repostCounts(old.env, [id]))[id] === 0);
  check('reposting fails cleanly instead of throwing', (await pp.setRepost(old.env, 'bob', id, true)).status === 503);
  check('the Reposted tab still reads as public', await pp.showReposted(old.env, 'alice'));
  check('the feature is reported missing', pp.featureMissing(new Error('no such table: profile_post_reposts')));
}

console.log('\nthe route: POST toggles, with sign-in, validation and a rate limit window');
{
  const { env, post } = world();
  const bad = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/repost', user: 'bob', body: { postId: 'not-a-uuid', reposted: true } });
  check('a bad postId is rejected', bad.status === 400);

  const badBool = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/repost', user: 'bob', body: { postId: post, reposted: 'yes' } });
  check('a non-boolean reposted is rejected', badBool.status === 400);

  const ok = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/repost', user: 'bob', body: { postId: post, reposted: true } });
  check('a good repost is recorded', ok.status === 200 && ok.data.ok && ok.data.reposted === true && ok.data.count === 1);

  const anon = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/repost', body: { postId: post, reposted: true } });
  check('signing in is required to repost', anon.status === 401);

  const undo = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/repost', user: 'bob', body: { postId: post, reposted: false } });
  check('undoing a repost through the route works', undo.status === 200 && undo.data.reposted === false && undo.data.count === 0);

  const notFound = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/repost', user: 'bob', body: { postId: uuid(), reposted: true } });
  check('reposting a post that does not exist is a clean 404', notFound.status === 404 && notFound.data.code === 'not_found');

  const wrongMethod = await call(env, route.onRequest, { method: 'GET', path: '/api/profile/repost' });
  check('any other method is rejected', wrongMethod.status === 405);
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED: ' + failed.join(', ')); process.exit(1); }
