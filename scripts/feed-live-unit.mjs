#!/usr/bin/env node
/**
 * GET /api/feed/live: the question the feed page asks every few seconds so that new posts, likes, reposts, replies and deletions show up by
 * themselves. Real code and the real schema.sql (in-memory SQLite).   npm run test:unit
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
  `export * as live from '${root}/functions/api/feed/live.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { pp, live, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
async function call(env, { path, user, method = 'GET', cookie = true }) {
  const headers = { 'cf-connecting-ip': '203.0.113.7' };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  const req = new Request(`https://vaneapp.dev${path}`, { method, headers });
  const res = method === 'GET' ? await live.onRequestGet({ request: req, env, params: {}, waitUntil() {} }) : await live.onRequest({ request: req, env, params: {}, waitUntil() {} });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, data, headers: res.headers };
}
const like = (db, post, user) => db.prepare(`INSERT INTO profile_post_likes (post_id, user_id) VALUES (?, ?)`).run(post, user);
const repost = (db, post, user) => db.prepare(`INSERT INTO profile_post_reposts (post_id, user_id) VALUES (?, ?)`).run(post, user);
const reply = (db, post, user) => db.prepare(`INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?, ?, ?, 'hello')`).run(uuid(), post, user);

console.log('\nWhat the feed page learns every few seconds');
{
  const w = world();
  const older = w.post;                                           // alice's post
  const newer = addPost(w.db, 'alice', w.vA, { at: NOW - 5 });
  const live1 = await call(w.env, { path: `/api/feed/live?ids=${older}` });
  check('the answer is ok and has fresh, stats and gone', live1.status === 200 && live1.data.ok && Array.isArray(live1.data.fresh) && !!live1.data.stats && Array.isArray(live1.data.gone), JSON.stringify(live1.data));
  check('a post the page does not have yet comes as fresh (and the one it has does not)', live1.data.fresh.length === 1 && live1.data.fresh[0].id === newer, JSON.stringify(live1.data.fresh.map((p) => p.id)));
  check('a fresh post arrives complete, in the shape of the feed', live1.data.fresh[0].handle === 'alice' && live1.data.fresh[0].likes === 0 && live1.data.fresh[0].comments === 0 && live1.data.fresh[0].reposts === 0 && typeof live1.data.fresh[0].content === 'string');
  check('nothing fresh when the page has them all', (await call(w.env, { path: `/api/feed/live?ids=${older},${newer}` })).data.fresh.length === 0);
  check('the numbers of a post start at zero', JSON.stringify(live1.data.stats[older]) === JSON.stringify({ likes: 0, comments: 0, reposts: 0 }), JSON.stringify(live1.data.stats));
  check('a visitor gets no liked / reposted, and the answer may be cached for a moment', live1.data.stats[older].liked === undefined && /public, max-age=\d/.test(live1.headers.get('cache-control')), live1.headers.get('cache-control'));

  like(w.db, older, 'bob'); like(w.db, older, 'carol'); repost(w.db, older, 'carol'); reply(w.db, older, 'carol'); reply(w.db, older, 'bob'); reply(w.db, older, 'bob');
  const l2 = await call(w.env, { path: `/api/feed/live?ids=${older},${newer}`, user: 'bob' });
  check('likes, reposts and replies are counted (replies include the answers to replies)', JSON.stringify([l2.data.stats[older].likes, l2.data.stats[older].reposts, l2.data.stats[older].comments]) === '[2,1,3]', JSON.stringify(l2.data.stats[older]));
  check('signed in: whether you liked / reposted each post', l2.data.stats[older].liked === true && l2.data.stats[older].reposted === false && l2.data.stats[newer].liked === false);
  check('a signed-in answer is never cached', l2.headers.get('cache-control') === 'private, no-store');
  const l2c = await call(w.env, { path: `/api/feed/live?ids=${older}`, user: 'carol' });
  check('and it is about the person asking (carol reposted it, bob did not)', l2c.data.stats[older].reposted === true && l2c.data.stats[older].liked === true);

  // an unlike and a deleted reply bring the numbers down
  w.db.prepare(`DELETE FROM profile_post_likes WHERE post_id = ? AND user_id = 'bob'`).run(older);
  check('an unlike is seen too', (await call(w.env, { path: `/api/feed/live?ids=${older}` })).data.stats[older].likes === 1);

  // a new post at the top
  const newest = addPost(w.db, 'alice', w.vA, { at: NOW - 1, content: 'just posted' });
  const l3 = await call(w.env, { path: `/api/feed/live?ids=${older},${newer}` });
  check('a post made meanwhile comes first among the fresh ones', l3.data.fresh.length === 1 && l3.data.fresh[0].id === newest && l3.data.fresh[0].content === 'just posted');

  // deleted, hidden, off the air
  w.db.prepare(`DELETE FROM posts WHERE id = ?`).run(newer);
  const l4 = await call(w.env, { path: `/api/feed/live?ids=${older},${newer},${w.hiddenPost}` });
  check('a deleted post and a post of an author who is not live are reported as gone, with no numbers', JSON.stringify(l4.data.gone.sort()) === JSON.stringify([newer, w.hiddenPost].sort()) && !l4.data.stats[newer] && !l4.data.stats[w.hiddenPost] && !!l4.data.stats[older], JSON.stringify(l4.data));
  w.db.prepare(`UPDATE posts SET status = 'cancelled' WHERE id = ?`).run(older);
  check('a post that is no longer sent is gone as well', (await call(w.env, { path: `/api/feed/live?ids=${older}` })).data.gone.join() === older);
}

console.log('\nA profile page, a tab, junk');
{
  const w = world();
  const a1 = w.post, a2 = addPost(w.db, 'alice', w.vA, { at: NOW - 2 });
  const p = await call(w.env, { path: `/api/feed/live?handle=alice&ids=${a1}` });
  check('on a profile the fresh posts are that profile’s', p.data.fresh.length === 1 && p.data.fresh[0].id === a2);
  const hiddenOnly = await call(w.env, { path: `/api/feed/live?handle=bob&ids=` });
  check('a profile that is not public shows nothing to a visitor', hiddenOnly.status === 200 && hiddenOnly.data.fresh.length === 0);
  const tabLiked = await call(w.env, { path: `/api/feed/live?handle=alice&tab=liked&ids=${a1}` });
  check('the Liked tab gets numbers only, no fresh posts and no gone', tabLiked.data.fresh.length === 0 && tabLiked.data.gone.length === 0 && !!tabLiked.data.stats[a1]);

  // the owner looks at their own page before it is live: nothing of it is "gone"
  w.db.prepare(`UPDATE profiles SET enabled = 0 WHERE user_id = 'alice'`).run();
  const mine = await call(w.env, { path: `/api/feed/live?handle=alice&ids=${a1}`, user: 'alice' });
  check('the owner of a page that is not live yet still gets it, and nothing of it is reported gone', mine.data.gone.length === 0 && mine.data.fresh.length === 1 && mine.data.fresh[0].id === a2, JSON.stringify(mine.data));
  const stranger = await call(w.env, { path: `/api/feed/live?handle=alice&ids=${a1}` });
  check('a stranger gets nothing of it, and the post is gone for them', stranger.data.fresh.length === 0 && stranger.data.gone.join() === a1);

  // junk
  const junk = await call(w.env, { path: `/api/feed/live?ids=not-an-id,${a1},DROP TABLE posts` });
  check('ids that are not ids are ignored', junk.status === 200 && junk.data.ok);
  const many = Array.from({ length: 80 }, () => uuid()).join(',');
  const big = await call(w.env, { path: `/api/feed/live?ids=${many}` });
  check('at most 60 ids are looked at', big.status === 200 && big.data.gone.length === 60, String(big.data.gone.length));
  check('no ids at all is fine: only the top of the feed comes back', (await call(w.env, { path: '/api/feed/live' })).data.ok === true);
  check('only GET is allowed', (await call(w.env, { path: '/api/feed/live', method: 'POST' })).status === 405);
}

console.log('\nAn older database');
{
  const w = (() => { const x = fresh({ old: true }); x.vA = addChannel(x.db, 'alice', 'vane'); x.tg = addChannel(x.db, 'alice', 'telegram'); addProfile(x.db, 'alice', 'alice'); x.post = addPost(x.db, 'alice', x.vA); return x; })();
  const r = await call(w.env, { path: `/api/feed/live?ids=${w.post}` });
  check('without the comments tables the numbers are zero and nothing breaks', r.status === 200 && r.data.ok && r.data.stats[w.post].comments === 0, JSON.stringify(r.data));
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
