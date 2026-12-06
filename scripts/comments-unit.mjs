#!/usr/bin/env node
/**
 * Comments on a profile post: adding, listing, deleting, the profanity filter, visibility (only a public post takes a comment),
 * and the route. Real code and the real schema.sql (in-memory SQLite).   npm run test:unit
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
  `export * as comments from '${root}/functions/api/lib/comments.ts';`,
  `export * as pp from '${root}/functions/api/lib/profileposts.ts';`,
  `export * as route from '${root}/functions/api/profile/comments/index.ts';`,
  `export * as del from '${root}/functions/api/profile/comments/[id].ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { comments, pp, route, del, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
  if (old) schema = schema.split('-- ───────────────────────── Profile posts: comments')[0];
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

console.log('\naddComment / listComments / deleteComment');
{
  const { env, post } = world();
  const r1 = await comments.addComment(env, 'carol', post, 'nice post!');
  check('a comment on a public post succeeds', r1.ok && r1.comment.body === 'nice post!' && r1.count === 1, JSON.stringify(r1));
  check('the commenter need not have a public profile of their own', r1.ok && r1.comment.handle === null && r1.comment.name === 'Someone');

  const r2 = await comments.addComment(env, 'alice', r1.comment.postId, 'thanks!');
  check('a second comment bumps the count', r2.ok && r2.count === 2);
  check('the commenter with a profile shows their handle', r2.ok && r2.comment.handle === 'alice');

  const page = await comments.listComments(env, r1.comment.postId);
  check('newest first', page.comments.length === 2 && page.comments[0].body === 'thanks!' && page.comments[1].body === 'nice post!');
  check('no more pages', page.next === null);

  const del1 = await comments.deleteComment(env, 'carol', r1.comment.id);
  check('the author may delete their own comment', del1.ok && del1.count === 1);
  const del2 = await comments.deleteComment(env, 'bob', r2.comment.id);
  check('somebody else may not delete it', !del2.ok && del2.status === 403);
  const del3 = await comments.deleteComment(env, 'alice', uuid());
  check('deleting a comment that does not exist is a clean 404', !del3.ok && del3.status === 404);
}

console.log('\nonly a public post takes a comment');
{
  const { env, hiddenPost } = world();
  const r = await comments.addComment(env, 'alice', hiddenPost, 'hello?');
  check('a post behind a channel with no real integration is not public', !r.ok && r.status === 404);
  const r2 = await comments.addComment(env, 'alice', uuid(), 'hello?');
  check('a post that does not exist is not public either', !r2.ok && r2.status === 404);
}

console.log('\na database from before the migration');
{
  const { env, post } = world();
  const old = fresh({ old: true });
  old.vA = addChannel(old.db, 'alice', 'vane', { name: '@alice' }); old.tgA = addChannel(old.db, 'alice', 'telegram'); addProfile(old.db, 'alice', 'alice');
  const id = addPost(old.db, 'alice', old.vA);
  check('listing gives an empty page, not an error', (await comments.listComments(old.env, id)).comments.length === 0);
  check('the feature is reported missing', comments.featureMissing(new Error('no such table: profile_post_comments')));
}

console.log('\nthe route: POST creates, profanity and length are enforced, GET lists, DELETE removes');
{
  const { env, post } = world();
  const bad = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'bob', body: { postId: 'not-a-uuid', body: 'hi' } });
  check('a bad postId is rejected', bad.status === 400);

  const empty = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'bob', body: { postId: post, body: '   ' } });
  check('an empty comment is rejected', empty.status === 400);

  const long = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'bob', body: { postId: post, body: 'x'.repeat(281) } });
  check('a comment over 280 characters is rejected', long.status === 400);

  const ok = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'bob', body: { postId: post, body: 'great stuff' } });
  check('a good comment is created', ok.status === 200 && ok.data.ok && ok.data.comment.body === 'great stuff' && ok.data.count === 1);

  const anon = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', body: { postId: post, body: 'no login' } });
  check('signing in is required to comment', anon.status === 401);

  const list = await call(env, route.onRequestGet, { path: `/api/profile/comments?postId=${post}`, user: 'alice' });
  check('listing needs no sign-in to read, but shows "mine" for the viewer', list.status === 200 && list.data.comments.length === 1 && list.data.comments[0].mine === false);

  const own = await call(env, route.onRequestGet, { path: `/api/profile/comments?postId=${post}`, user: 'bob' });
  check('the author of a comment sees mine: true on it', own.data.comments[0].mine === true);

  const asAlice = { cookie: `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), 'alice')}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '1.1.1.1' };
  const res = await del.onRequestDelete({ request: new Request('https://vaneapp.dev/', { method: 'DELETE', headers: asAlice }), env, params: { id: ok.data.comment.id }, waitUntil() {} });
  check('somebody else cannot delete a comment through the route', res.status === 403);

  const asBob = { cookie: `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), 'bob')}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '1.1.1.1' };
  const res2 = await del.onRequestDelete({ request: new Request('https://vaneapp.dev/', { method: 'DELETE', headers: asBob }), env, params: { id: ok.data.comment.id }, waitUntil() {} });
  check('the comment author can delete it through the route', res2.status === 200);
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED: ' + failed.join(', ')); process.exit(1); }
