#!/usr/bin/env node
/**
 * Replies to comments: a reply under its comment, a reply to a reply flattened to the same thread, the first replies coming with each
 * comment, paging a thread, deleting a comment together with its replies, a database from before replies, the routes, and
 * GET /api/feed/post. Real code and the real schema.sql (in-memory SQLite).   npm run test:unit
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
  `export * as one from '${root}/functions/api/feed/post.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { comments, pp, route, del, one, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const quiet = console.error; console.error = () => {};

const NOW = Math.floor(Date.now() / 1000);
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function fresh({ old = false, legacy = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  let schema = readFileSync('schema.sql', 'utf8');
  if (old) schema = schema.split('-- ───────────────────────── Profile posts: comments')[0];
  if (legacy) {   // a database from before migrations/0019-comment-replies.sql
    const before = schema;
    schema = schema.replace(/,\n\s*parent_id\s+TEXT[^\n]*\n\);/, '\n);').replace(/CREATE INDEX IF NOT EXISTS idx_post_comments_parent[^\n]*\n/, '');
    if (before === schema) throw new Error('could not build the legacy schema');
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
function world(opts = {}) {
  const w = fresh(opts);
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


const post0 = (w) => w.post;
const lastRow = (db) => db.prepare('SELECT * FROM profile_post_comments ORDER BY rowid DESC LIMIT 1').get();

console.log('\nWriting replies');
{
  const w = world(); const { env, post } = w;
  const top = await comments.addComment(env, 'carol', post, 'first!');
  check('a comment has no parent and no replies yet', top.ok && top.comment.parentId === null && top.comment.replyCount === 0 && top.comment.replies.length === 0, JSON.stringify(top));
  const r1 = await comments.addComment(env, 'alice', post, 'thanks', top.comment.id);
  check('a reply is stored under its comment', r1.ok && r1.comment.parentId === top.comment.id && r1.comment.replyCount === undefined, JSON.stringify(r1));
  check('the post count counts replies too', r1.ok && r1.count === 2);
  const r2 = await comments.addComment(env, 'bob', post, '@alice agreed', r1.comment.id);
  check('a reply to a reply goes under the same top-level comment', r2.ok && r2.comment.parentId === top.comment.id && r2.count === 3, JSON.stringify(r2));
  const other = addPost(w.db, 'alice', w.vA);
  const wrongPost = await comments.addComment(env, 'bob', other, 'hi', top.comment.id);
  check('a reply cannot point at a comment of another post', !wrongPost.ok && wrongPost.status === 404);
  const gone = await comments.addComment(env, 'bob', post, 'hi', uuid());
  check('a reply to a comment that does not exist is a clean 404', !gone.ok && gone.status === 404);
  const hidden = await comments.addComment(env, 'carol', w.hiddenPost, 'hi', top.comment.id);
  check('a post that is not public takes no reply either', !hidden.ok && hidden.status === 404);
}

console.log('\nListing: comments with their first replies');
{
  const w = world(); const { env, post } = w;
  const a = (await comments.addComment(env, 'carol', post, 'A')).comment;
  const b = (await comments.addComment(env, 'carol', post, 'B')).comment;
  for (const t of ['a1', 'a2', 'a3', 'a4']) await comments.addComment(env, 'alice', post, t, a.id);
  await comments.addComment(env, 'bob', post, 'b1', b.id);
  const page = await comments.listComments(env, post);
  check('only top-level comments are listed, newest first', page.comments.map((c) => c.body).join() === 'B,A', page.comments.map((c) => c.body).join());
  const A = page.comments.find((c) => c.body === 'A'), B = page.comments.find((c) => c.body === 'B');
  check('each comment says how many replies it has', A.replyCount === 4 && B.replyCount === 1, `${A.replyCount} ${B.replyCount}`);
  check('and brings its first two replies, oldest first', A.replies.map((r) => r.body).join() === 'a1,a2' && B.replies.map((r) => r.body).join() === 'b1');
  check('a reply knows who wrote it', A.replies[0].handle === 'alice' && B.replies[0].userId === 'bob');
  const paged = await comments.listComments(env, post, { limit: 1 });
  check('paging still works on top-level comments', paged.comments.length === 1 && paged.comments[0].body === 'B' && !!paged.next);
  const second = await comments.listComments(env, post, { limit: 1, before: paged.next });
  check('the next page is the next comment, with its replies', second.comments[0].body === 'A' && second.comments[0].replies.length === 2 && second.next === null);
}

console.log('\nPaging a thread');
{
  const w = world(); const { env, post } = w;
  const a = (await comments.addComment(env, 'carol', post, 'A')).comment;
  for (let i = 1; i <= 5; i++) await comments.addComment(env, 'alice', post, `r${i}`, a.id);
  const p1 = await comments.listReplies(env, a.id, { limit: 2 });
  check('replies come oldest first, a page at a time', p1.comments.map((c) => c.body).join() === 'r1,r2' && !!p1.next);
  const p2 = await comments.listReplies(env, a.id, { limit: 2, after: p1.next });
  const p3 = await comments.listReplies(env, a.id, { limit: 2, after: p2.next });
  check('the pages continue where the last one stopped and end with no cursor', p2.comments.map((c) => c.body).join() === 'r3,r4' && p3.comments.map((c) => c.body).join() === 'r5' && p3.next === null);
  check('a comment with no replies has an empty thread', (await comments.listReplies(env, uuid())).comments.length === 0);
}

console.log('\nDeleting');
{
  const w = world(); const { env, post, db } = w;
  const a = (await comments.addComment(env, 'carol', post, 'A')).comment;
  const r = (await comments.addComment(env, 'alice', post, 'r', a.id)).comment;
  await comments.addComment(env, 'bob', post, 'r2', a.id);
  const one = await comments.deleteComment(env, 'alice', r.id);
  check('deleting one reply removes only that reply', one.ok && one.count === 2 && db.prepare('SELECT COUNT(*) n FROM profile_post_comments WHERE parent_id = ?').get(a.id).n === 1);
  const notYours = await comments.deleteComment(env, 'bob', a.id);
  check('somebody else cannot delete the comment', !notYours.ok && notYours.status === 403);
  const all = await comments.deleteComment(env, 'carol', a.id);
  check('deleting a comment takes its replies with it', all.ok && all.count === 0 && db.prepare('SELECT COUNT(*) n FROM profile_post_comments').get().n === 0);
}

console.log('\nA database from before replies');
{
  const w = world({ legacy: true }); const { env, post } = w;
  const top = await comments.addComment(env, 'carol', post, 'old style');
  check('a comment can still be written', top.ok && top.comment.parentId === null);
  const page = await comments.listComments(env, post);
  check('the list works as before (flat, no replies)', page.comments.length === 1 && page.comments[0].body === 'old style' && page.comments[0].replyCount === undefined, JSON.stringify(page));
  let threw = null;
  try { await comments.addComment(env, 'bob', post, 'reply', top.comment.id); } catch (e) { threw = e; }
  check('a reply says the migration is missing (the route turns this into a 503)', !!threw && comments.featureMissing(threw), String(threw));
  const del = await comments.deleteComment(env, 'carol', top.comment.id);
  check('deleting still works', del.ok && del.count === 0);
  // and the shipped migration brings it up to date
  const w2 = world({ legacy: true });
  const top2 = await comments.addComment(w2.env, 'carol', w2.post, 'old');
  w2.db.exec(readFileSync('migrations/0019-comment-replies.sql', 'utf8'));
  const rep = await comments.addComment(w2.env, 'bob', w2.post, 'now it works', top2.comment.id);
  check('after migrations/0019-comment-replies.sql replies work', rep.ok && rep.comment.parentId === top2.comment.id);
  const l = await comments.listComments(w2.env, w2.post);
  check('and the old comment has its reply', l.comments[0].replyCount === 1 && l.comments[0].replies[0].body === 'now it works');
}

console.log('\nThe routes');
{
  const w = world(); const { env, post } = w;
  const noAuthReply = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', body: { postId: post, body: 'x', parentId: uuid() } });
  check('a reply needs sign-in like a comment', noAuthReply.status === 401);
  const bad = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'carol', body: { postId: post, body: 'x', parentId: 'nope' } });
  check('a parentId that is not an id is refused', bad.status === 400);
  const top = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'carol', body: { postId: post, body: 'hello' } });
  check('a comment through the route has parentId null', top.status === 200 && top.data.comment.parentId === null && top.data.comment.replyCount === 0 && top.data.comment.mine === true, top.text);
  const rep = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'bob', body: { postId: post, body: '@carol hi', parentId: top.data.comment.id } });
  check('a reply through the route says whose thread it is in and the new total', rep.status === 200 && rep.data.comment.parentId === top.data.comment.id && rep.data.count === 2, rep.text);
  const missingParent = await call(env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'bob', body: { postId: post, body: 'hi', parentId: uuid() } });
  check('a parent that is gone is a 404', missingParent.status === 404);
  const list = await call(env, route.onRequestGet, { path: `/api/profile/comments?postId=${post}`, user: 'bob' });
  check('the list carries replyCount, replies and mine', list.status === 200 && list.data.comments[0].replyCount === 1 && list.data.comments[0].replies[0].body === '@carol hi' && list.data.comments[0].replies[0].mine === true && list.data.comments[0].mine === false, list.text);
  const thread = await call(env, route.onRequestGet, { path: `/api/profile/comments?postId=${post}&parentId=${top.data.comment.id}&limit=5` });
  check('parentId lists that comment\'s replies', thread.status === 200 && thread.data.comments.length === 1 && thread.data.comments[0].parentId === top.data.comment.id && thread.data.next === null, thread.text);
  const badThread = await call(env, route.onRequestGet, { path: `/api/profile/comments?postId=${post}&parentId=zzz` });
  check('a parentId that is not an id is refused on read as well', badThread.status === 400);

  const old = world({ legacy: true });
  const t = await call(old.env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'carol', body: { postId: old.post, body: 'old' } });
  const rr = await call(old.env, route.onRequestPost, { method: 'POST', path: '/api/profile/comments', user: 'bob', body: { postId: old.post, body: 'reply', parentId: t.data.comment.id } });
  check('before the migration a reply is a clear 503 that names the command', rr.status === 503 && /db:migrate:comment-replies/.test(rr.text), rr.text);
}

console.log('\nGET /api/feed/post');
{
  const w = world(); const { env, post } = w;
  await comments.addComment(env, 'carol', post, 'c');
  const r = await call(env, one.onRequestGet, { path: `/api/feed/post?id=${post}` });
  check('a public post comes back in the feed shape, with its comment count', r.status === 200 && r.data.post.id === post && r.data.post.handle === 'alice' && r.data.post.comments === 1 && r.data.post.reposts === 0 && r.data.post.liked === undefined, r.text);
  const signed = await call(env, one.onRequestGet, { path: `/api/feed/post?id=${post}`, user: 'bob' });
  check('signed in, it also says whether you liked and reposted it', signed.status === 200 && signed.data.post.liked === false && signed.data.post.reposted === false, signed.text);
  check('a post that is not public is a 404', (await call(env, one.onRequestGet, { path: `/api/feed/post?id=${w.hiddenPost}` })).status === 404);
  check('an id that is not an id is a 400', (await call(env, one.onRequestGet, { path: '/api/feed/post?id=nope' })).status === 400);
  check('only GET', (await call(env, one.onRequest, { method: 'POST', path: '/api/feed/post?id=' + post, body: {} })).status === 405);
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
