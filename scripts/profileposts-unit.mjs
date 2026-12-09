#!/usr/bin/env node
/**
 * Profile posts: the 'vane' channel, its delivery in the cron worker, what is public, likes, the Liked tab and its privacy, the JSON feed,
 * the like route, the profile page (tabs, escaping, the hash-pinned script) and the behaviour on a database without the migration.
 * Real code and the real schema.sql (in-memory SQLite).   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as pp from '${root}/functions/api/lib/profileposts.ts';`,
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
  `export * as page from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
  `export * as counts from '${root}/functions/api/feed/counts.ts';`,
  `export * as state from '${root}/functions/api/feed/state.ts';`,
  `export * as like from '${root}/functions/api/profile/like.ts';`,
  `export * as profileApi from '${root}/functions/api/profile/index.ts';`,
  `export * as channels from '${root}/functions/api/channels/index.ts';`,
  `export * as create from '${root}/functions/api/posts/create.ts';`,
  `export * as catalog from '${root}/functions/api/lib/catalog.ts';`,
  `export * as dispatch from '${root}/worker/src/dispatch.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { pp, profiles, page, feed, counts, state, like, profileApi, channels, create, catalog, dispatch, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const quiet = console.error; console.error = () => {};

const NOW = Math.floor(Date.now() / 1000);
const H = 3600;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const OWN = (n = 1) => `https://vaneapp.dev/api/media/aaaaaaaa-aaaa-4aaa-8aaa-00000000000${n}.jpg`;

function fresh({ old = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  let schema = readFileSync('schema.sql', 'utf8');
  if (old) schema = schema.replace(", 'hashnode', 'vane')", ", 'hashnode')").split('-- ───────────────────────── Profile posts: likes')[0];
  db.exec(schema);
  const wrap = (sql) => { let args = []; const st = {
    bind(...a) { args = a; return st; },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    _exec() { return db.prepare(sql).run(...args); },
  }; return st; };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: wrap, async batch(l) { db.exec('BEGIN'); try { for (const s of l) s._exec(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return []; } } };
  for (const [id, em] of [['alice', 'alice@example.com'], ['bob', 'bob@example.com'], ['carol', 'carol@example.com'], ['dave', 'dave@example.com']]) {
    db.prepare(`INSERT INTO users (id, email) VALUES (?, ?)`).run(id, em);
    db.prepare(`INSERT INTO subscriptions (user_id, plan) VALUES (?, 'free')`).run(id);
  }
  return { db, env };
}
const addChannel = (db, user, type, o = {}) => { const id = o.id ?? uuid(); db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, ?, '{}', ?)`).run(id, user, type, o.name ?? `${type}-${user}`, o.active ?? 1); return id; };
const addProfile = (db, user, handle, o = {}) => db.prepare(`INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, ?)`).run(user, handle, o.name ?? handle.toUpperCase(), o.enabled ?? 1);
let pn = 0;
const addPost = (db, user, ch, o = {}) => {
  const id = o.id ?? uuid(); pn++;
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status, external_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, id, user, ch, o.content ?? `post ${pn}`, JSON.stringify(o.media ?? []), o.at ?? NOW - pn * 60, o.status ?? 'sent', null, (o.status ?? 'sent') === 'sent' ? (o.at ?? NOW - pn * 60) : null);
  return id;
};
/** alice: a live profile (a real Telegram channel + her profile channel). */
function world() {
  const w = fresh();
  w.tgA = addChannel(w.db, 'alice', 'telegram'); w.vA = addChannel(w.db, 'alice', 'vane', { name: '@alice' }); addProfile(w.db, 'alice', 'alice');
  w.vB = addChannel(w.db, 'bob', 'vane', { name: '@bob' }); addProfile(w.db, 'bob', 'bob');          // bob has no real channel: not live
  w.tgC = addChannel(w.db, 'carol', 'telegram'); w.vC = addChannel(w.db, 'carol', 'vane', { name: '@carol' }); addProfile(w.db, 'carol', 'carol');
  w.db.prepare(`INSERT INTO profile_promos (user_id, hidden) VALUES ('carol', 1)`).run();             // carol is hidden by the admin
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

console.log('\nThe profile channel follows the profile');
{
  const { db, env } = fresh();
  const id = await pp.syncProfileChannel(env, 'alice', 'alice', true);
  const row = () => db.prepare(`SELECT * FROM channels WHERE user_id = 'alice' AND type = 'vane'`).all();
  check('switching the profile on creates the channel, named @handle', !!id && row().length === 1 && row()[0].name === '@alice' && row()[0].is_active === 1);
  check('doing it again does not make a second one', (await pp.syncProfileChannel(env, 'alice', 'alice', true)) === id && row().length === 1);
  await pp.syncProfileChannel(env, 'alice', 'alicia', true);
  check('a new handle renames the channel', row()[0].name === '@alicia');
  await pp.syncProfileChannel(env, 'alice', 'alicia', false);
  check('switching off keeps the row (and its posts) but turns it off', row().length === 1 && row()[0].is_active === 0);
  check('switching on again brings back the same channel', (await pp.syncProfileChannel(env, 'alice', 'alicia', true)) === id && row()[0].is_active === 1);
  check('a profile that is off and has no channel creates nothing', (await pp.syncProfileChannel(env, 'bob', 'bob', false)) === null && db.prepare(`SELECT COUNT(*) n FROM channels WHERE user_id = 'bob'`).get().n === 0);
  const o = fresh({ old: true });
  check('a database from before the migration refuses the type: no error, the profile keeps working', (await pp.syncProfileChannel(o.env, 'alice', 'alice', true)) === null);
}

console.log('\nThe profile channel is not a "connected channel"');
{
  const { db, env } = fresh();
  addChannel(db, 'alice', 'vane');
  check('a profile with only its own channel is not publishable', (await profiles.hasConnectedChannel(env, 'alice')) === false);
  addChannel(db, 'alice', 'telegram');
  check('with a real channel it is', (await profiles.hasConnectedChannel(env, 'alice')) === true);
  const q = fresh();
  addChannel(q.db, 'bob', 'vane');
  await q.env.DB.prepare(`UPDATE subscriptions SET plan = 'free' WHERE user_id = 'bob'`).run();
  const cat = await catalog.checkChannelQuota(q.env, 'bob');
  check('the profile channel does not use up the plan’s channel limit', cat === null);
  check('the networks of a profile leave it out', !(await profiles.connectedNetworks(env, 'alice')).some((n) => n === 'vane' || n.id === 'vane'));
}

console.log('\nDelivery: the cron worker marks a profile post sent, nothing leaves Vane');
{
  const { db, env } = world();
  const id = addPost(db, 'alice', (await env.DB.prepare(`SELECT 1`).first(), world.vA ?? db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id), { status: 'scheduled', at: NOW - 30 });
  const r = await dispatch.runDuePosts(env, NOW, { lane: 'all', housekeeping: false });
  const p = db.prepare(`SELECT status, external_id, attempts, error FROM posts WHERE id = ?`).get(id);
  check('the due post is sent on the first run', p.status === 'sent' && r.sent === 1, JSON.stringify([p, r]));
  check('its external id is the post itself', p.external_id === id);
  const off = db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id;
  db.prepare(`UPDATE channels SET is_active = 0 WHERE id = ?`).run(off);
  const id2 = addPost(db, 'alice', off, { status: 'scheduled', at: NOW - 30 });
  await dispatch.runDuePosts(env, NOW, { lane: 'all', housekeeping: false });
  check('a post for a switched-off profile is not published', db.prepare(`SELECT status FROM posts WHERE id = ?`).get(id2).status !== 'sent');
}

console.log('\nWhat is public');
{
  const { db, env } = world();
  const vA = db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id;
  const a1 = addPost(db, 'alice', vA, { at: NOW - 300, content: 'oldest' });
  const a2 = addPost(db, 'alice', vA, { at: NOW - 200, content: 'middle', media: [OWN(1)] });
  const a3 = addPost(db, 'alice', vA, { at: NOW - 100, content: 'newest', media: ['https://tracker.example/pixel.png'] });
  addPost(db, 'alice', vA, { status: 'scheduled', at: NOW + H, content: 'later' });
  addPost(db, 'alice', vA, { status: 'failed', at: NOW - 50, content: 'failed' });
  addPost(db, 'alice', db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='telegram'`).get().id, { content: 'telegram only' });
  addPost(db, 'bob', db.prepare(`SELECT id FROM channels WHERE user_id='bob' AND type='vane'`).get().id, { content: 'bob not live' });
  addPost(db, 'carol', db.prepare(`SELECT id FROM channels WHERE user_id='carol' AND type='vane'`).get().id, { content: 'carol hidden' });
  const mine = await pp.profilePosts(env, 'alice');
  check('a profile shows its sent posts, newest first, and nothing else (not scheduled, failed, or sent elsewhere)', mine.posts.map((p) => p.content).join('|') === 'newest|middle|oldest', mine.posts.map((p) => p.content).join('|'));
  check('a picture from the Library is kept, an outside address is dropped', mine.posts[1].image === OWN(1) && mine.posts[0].image === null);
  const p1 = await pp.profilePosts(env, 'alice', { limit: 2 });
  const p2 = await pp.profilePosts(env, 'alice', { limit: 2, before: p1.next });
  check('paging: 2 + 1, the cursor leads on without a gap or a repeat', p1.posts.length === 2 && p1.next && p2.posts.length === 1 && p2.posts[0].content === 'oldest' && p2.next === null);
  check('a made-up cursor is ignored, not an error', (await pp.profilePosts(env, 'alice', { before: "1; DROP TABLE posts" })).posts.length === 3);
  const all = await pp.latestPosts(env);
  check('the landing feed has only live, visible profiles (not bob without a channel, not carol the admin hid)', all.posts.length === 3 && all.posts.every((p) => p.handle === 'alice'), all.posts.map((p) => p.handle).join());
  check('limit is clamped to 1..30', (await pp.latestPosts(env, { limit: 0 })).posts.length >= 1 && (await pp.latestPosts(env, { limit: 9999 })).posts.length <= 30);
  check('own image rules', pp.isOwnImageUrl(OWN(2)) && !pp.isOwnImageUrl('http://vaneapp.dev/api/media/aaaaaaaa-aaaa-4aaa-8aaa-000000000001.jpg') && !pp.isOwnImageUrl('https://evil.example/api/media/aaaaaaaa-aaaa-4aaa-8aaa-000000000001.jpg') && !pp.isOwnImageUrl('https://vaneapp.dev/api/media/aaaaaaaa-aaaa-4aaa-8aaa-000000000001.mp4') && !pp.isOwnImageUrl(null));
  world.ids = { a1, a2, a3 };
}

console.log('\nLikes and the Liked tab');
{
  const { db, env } = world();
  const vA = db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id;
  const vB = db.prepare(`SELECT id FROM channels WHERE user_id='bob' AND type='vane'`).get().id;
  const vC = db.prepare(`SELECT id FROM channels WHERE user_id='carol' AND type='vane'`).get().id;
  const a1 = addPost(db, 'alice', vA, { at: NOW - 300 }), a2 = addPost(db, 'alice', vA, { at: NOW - 200 });
  const b1 = addPost(db, 'bob', vB), c1 = addPost(db, 'carol', vC), a3 = addPost(db, 'alice', vA, { status: 'scheduled', at: NOW + H });
  const r1 = await pp.setLike(env, 'dave', a1, true);
  check('a like counts', r1.ok && r1.liked && r1.count === 1);
  check('liking twice is one like', (await pp.setLike(env, 'dave', a1, true)).count === 1);
  check('a second person makes it 2', (await pp.setLike(env, 'bob', a1, true)).count === 2);
  check('a post of a profile that is not live cannot be liked', (await pp.setLike(env, 'dave', b1, true)).ok === false);
  check('a post of a profile the admin hid cannot be liked', (await pp.setLike(env, 'dave', c1, true)).ok === false);
  check('a post that is not published yet cannot be liked', (await pp.setLike(env, 'dave', a3, true)).ok === false);
  check('a post that does not exist cannot be liked', (await pp.setLike(env, 'dave', uuid(), true)).ok === false);
  await pp.setLike(env, 'dave', a2, true);
  const liked = await pp.likedPosts(env, 'dave');
  check('Liked: what the person liked, the last like first', liked.posts.map((p) => p.id).join() === [a2, a1].join(), liked.posts.map((p) => p.id).join());
  check('the counts and "mine" are right', (await pp.likeCounts(env, [a1, a2]))[a1] === 2 && (await pp.likedByViewer(env, 'bob', [a1, a2])).has(a1) && !(await pp.likedByViewer(env, 'bob', [a1, a2])).has(a2));
  check('taking a like back works and leaves the Liked tab', (await pp.setLike(env, 'dave', a2, false)).count === 0 && (await pp.likedPosts(env, 'dave')).posts.length === 1);
  db.prepare(`UPDATE profiles SET enabled = 0 WHERE user_id = 'alice'`).run();
  check('when the author switches the profile off, the posts leave everybody’s Liked tab', (await pp.likedPosts(env, 'dave')).posts.length === 0);
  check('...but a like can still be taken back', (await pp.setLike(env, 'dave', a1, false)).ok === true);
  db.prepare(`UPDATE profiles SET enabled = 1 WHERE user_id = 'alice'`).run();
  await pp.setLike(env, 'dave', a1, true);
  db.prepare(`DELETE FROM posts WHERE id = ?`).run(a1);
  check('deleting a post removes its likes', db.prepare(`SELECT COUNT(*) n FROM profile_post_likes WHERE post_id = ?`).get(a1).n === 0);
  check('the Liked tab is public until the owner says otherwise', (await pp.showLiked(env, 'dave')) === true);
  await pp.setShowLiked(env, 'dave', false);
  check('...and can be made private', (await pp.showLiked(env, 'dave')) === false);
  await pp.setShowLiked(env, 'dave', true);
  check('...and public again', (await pp.showLiked(env, 'dave')) === true);
}

console.log('\nRoutes: like, feed, state');
{
  const { db, env } = world();
  const vA = db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id;
  const vB = db.prepare(`SELECT id FROM channels WHERE user_id='bob' AND type='vane'`).get().id;
  const a1 = addPost(db, 'alice', vA, { content: 'hello <b>x</b>' }), b1 = addPost(db, 'bob', vB);
  check('liking needs a sign-in', (await call(env, like.onRequestPost, { method: 'POST', path: '/api/profile/like', body: { postId: a1, liked: true } })).status === 401);
  check('a bad body is 400', (await call(env, like.onRequestPost, { method: 'POST', path: '/api/profile/like', user: 'dave', body: { postId: 'nope', liked: true } })).status === 400);
  const ok = await call(env, like.onRequestPost, { method: 'POST', path: '/api/profile/like', user: 'dave', body: { postId: a1, liked: true } });
  check('a signed-in account can like', ok.status === 200 && ok.data.ok && ok.data.liked && ok.data.count === 1, ok.text);
  check('a post that is not public is 404', (await call(env, like.onRequestPost, { method: 'POST', path: '/api/profile/like', user: 'dave', body: { postId: b1, liked: true } })).status === 404);
  db.prepare(`INSERT OR REPLACE INTO rate_limits (key, count, reset_at) VALUES ('like:dave', 240, ?)`).run(NOW + 300);
  const slow = await call(env, like.onRequestPost, { method: 'POST', path: '/api/profile/like', user: 'dave', body: { postId: a1, liked: false } });
  check('too many likes in a short time is 429', slow.status === 429 && slow.data.code === 'slow_down');
  db.prepare(`DELETE FROM rate_limits`).run();

  const anon = await call(env, feed.onRequestGet, { path: '/api/feed' });
  check('the feed needs no sign-in, may be cached, carries no "liked"', anon.status === 200 && anon.data.posts.length === 1 && anon.data.posts[0].liked === undefined && /public/.test(anon.headers.get('cache-control')));
  check('a post in the feed has the fields a mini-feed needs', ['id', 'handle', 'name', 'content', 'sentAt', 'likes'].every((k) => k in anon.data.posts[0]) && anon.data.posts[0].likes === 1);
  const me = await call(env, feed.onRequestGet, { path: '/api/feed?handle=alice', user: 'dave' });
  check('a signed-in answer says what you liked and is not cached', me.data.posts[0].liked === true && /no-store/.test(me.headers.get('cache-control')));
  check('an unknown handle is 404', (await call(env, feed.onRequestGet, { path: '/api/feed?handle=nobody' })).status === 404);
  check('a profile that is not live is 404 to visitors', (await call(env, feed.onRequestGet, { path: '/api/feed?handle=bob' })).status === 404);
  check('...but its owner can see their own posts', (await call(env, feed.onRequestGet, { path: '/api/feed?handle=bob&tab=posts', user: 'bob' })).status === 200);
  check('a made-up handle is refused without a database query', (await call(env, feed.onRequestGet, { path: "/api/feed?handle=a'b" })).status === 404);
  const liked = await call(env, feed.onRequestGet, { path: '/api/feed?handle=dave&tab=liked' });
  check('dave has no profile, so there is no public Liked tab for him', liked.status === 404);
  addProfile(db, 'dave', 'dave'); addChannel(db, 'dave', 'telegram');
  const l2 = await call(env, feed.onRequestGet, { path: '/api/feed?handle=dave&tab=liked' });
  check('a live profile shows its Liked tab to visitors', l2.status === 200 && l2.data.posts.length === 1 && l2.data.posts[0].id === a1);
  await pp.setShowLiked(env, 'dave', false);
  check('a private Liked tab is 403 to visitors', (await call(env, feed.onRequestGet, { path: '/api/feed?handle=dave&tab=liked' })).status === 403);
  check('...and open to the owner', (await call(env, feed.onRequestGet, { path: '/api/feed?handle=dave&tab=liked', user: 'dave' })).status === 200);
  const st = await call(env, state.onRequestGet, { path: `/api/feed/state?ids=${a1},not-an-id`, user: 'dave' });
  check('state: counts and what I liked', st.data.signedIn === true && st.data.counts[a1] === 1 && st.data.liked.join() === a1);
  const st2 = await call(env, state.onRequestGet, { path: `/api/feed/state?ids=${a1}` });
  check('state for a visitor: counts, nothing liked', st2.data.signedIn === false && st2.data.counts[a1] === 1 && st2.data.liked.length === 0);
}

console.log('\nThe dashboard\'s Feed card: how many posts today and this month');
{
  const { db, env } = world();
  const vA = db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id;
  const vC = db.prepare(`SELECT id FROM channels WHERE user_id='carol' AND type='vane'`).get().id;
  addPost(db, 'alice', vA, { at: NOW - 3600 });
  addPost(db, 'alice', vA, { at: NOW - 40 * H });
  addPost(db, 'alice', vA, { at: NOW - 60 * H, status: 'scheduled' });
  addPost(db, 'carol', vC, { at: NOW - 3600 });          // carol is hidden by the admin: not counted
  const c = await pp.feedCounts(env);
  check('today is the last 24h, this month the last 30 days, a scheduled post and a hidden author do not count', c.today === 1 && c.month === 2, JSON.stringify(c));
  const r = await call(env, counts.onRequestGet, { path: '/api/feed/counts' });
  check('GET /api/feed/counts needs no sign-in and matches', r.status === 200 && r.data.ok && r.data.today === 1 && r.data.month === 2 && /public/.test(r.headers.get('cache-control')));
}

console.log('\nRoutes: the profile settings and the channel');
{
  const { db, env } = fresh();
  addChannel(db, 'alice', 'telegram');
  const r = await call(env, profileApi.onRequestPut, { method: 'PUT', path: '/api/profile', user: 'alice', body: { handle: 'alice', name: 'Alice', bio: '', links: [], enabled: true, showLiked: false } });
  check('saving a live profile works', r.status === 200 && r.data.ok, r.text);
  const ch = db.prepare(`SELECT * FROM channels WHERE user_id = 'alice' AND type = 'vane'`).get();
  check('...and gives the account its profile channel', ch && ch.name === '@alice' && ch.is_active === 1);
  check('showLiked is saved and returned', r.data.profile.showLiked === false);
  const g = await call(env, profileApi.onRequestGet, { path: '/api/profile', user: 'alice' });
  check('GET returns showLiked', g.data.profile.showLiked === false);
  const off = await call(env, profileApi.onRequestPut, { method: 'PUT', path: '/api/profile', user: 'alice', body: { handle: 'alice', name: 'Alice', bio: '', links: [], enabled: false } });
  check('switching the profile off turns the channel off', off.status === 200 && db.prepare(`SELECT is_active FROM channels WHERE id = ?`).get(ch.id).is_active === 0);
  const del = await call(env, channels.handleDeleteChannel, { method: 'DELETE', path: `/api/channels/${ch.id}`, user: 'alice' });
  const delReq = await channels.handleDeleteChannel({ request: new Request(`https://vaneapp.dev/api/channels/${ch.id}`, { method: 'DELETE', headers: { cookie: `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), 'alice')}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin' } }), env, params: { id: ch.id }, waitUntil() {} });
  check('the profile channel cannot be deleted by hand (it would erase the posts)', delReq.status === 409 && db.prepare(`SELECT COUNT(*) n FROM channels WHERE id = ?`).get(ch.id).n === 1);
}

console.log('\nWriting a post to the profile channel');
{
  const { db, env } = world();
  const vA = db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id;
  const when = new Date(Date.now() + 3600e3).toISOString();
  const base = { channelIds: [vA], scheduledAt: when };
  const okText = await create.validateCreatePost(env, 'alice', { ...base, content: 'Hello profile' });
  check('a text post is accepted', okText.ok === true, JSON.stringify(okText).slice(0, 200));
  const withImg = await create.validateCreatePost(env, 'alice', { ...base, content: 'with picture', mediaUrl: OWN(3) });
  check('...with one picture from the Library', withImg.ok === true);
  const bad = await create.validateCreatePost(env, 'alice', { ...base, content: 'x', mediaUrl: 'https://tracker.example/pixel.png' });
  check('...but not with a picture from anywhere else', bad.ok === false && bad.response.status === 400);
  const vid = await create.validateCreatePost(env, 'alice', { ...base, content: 'x', mediaUrl: 'https://vaneapp.dev/api/media/aaaaaaaa-aaaa-4aaa-8aaa-000000000004.mp4' });
  check('...nor a video (not yet)', vid.ok === false);
  const long = await create.validateCreatePost(env, 'alice', { ...base, content: 'x'.repeat(1001) });
  check('1000 characters at most', long.ok === false && (await long.response.json()).error.includes('1000'));
  check('the limit table knows the type', create.CONTENT_LIMIT.vane === 1000);
}

console.log('\nThe public page');
{
  const { db, env } = world();
  const vA = db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id;
  const p1 = addPost(db, 'alice', vA, { at: NOW - 100, content: 'A <script>alert(1)</script> & https://example.com/a?x=1&y=2. And javascript:alert(1) and http://plain.example', media: [OWN(5)] });
  for (let i = 0; i < 22; i++) addPost(db, 'alice', vA, { at: NOW - 1000 - i, content: `filler ${i}` });
  const liked = addPost(db, 'bob', db.prepare(`SELECT id FROM channels WHERE user_id='bob' AND type='vane'`).get().id);
  await pp.setLike(env, 'alice', p1, true);
  const res = await page.profilePage(env, 'alice', '');
  const html = await res.text();
  check('the profile page renders', res.status === 200 && html.includes('id="p-' + p1 + '"'));
  check('both tabs are offered; Posts is the current one', html.includes('>Posts</a>') && html.includes('>Liked</a>') && /href="[^"]*\/@alice" aria-current="page">Posts/.test(html));
  check('text is escaped, never run', !html.includes('<script>alert(1)') && html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  check('an https address becomes a link marked as user content; a trailing dot stays out of it', /<a href="https:\/\/example\.com\/a\?x=1&amp;y=2" target="_blank" rel="noopener noreferrer ugc nofollow">/.test(html));
  check('javascript: and plain http are not links', !/href="javascript:/i.test(html) && !/href="http:\/\/plain/.test(html));
  check('the picture shows', html.includes(`src="${OWN(5)}"`));
  check('a like button with the count', /class="like"[^>]*>[\s\S]*?<span class="n">1<\/span>/.test(html));
  check('20 posts on the first page, then an "Older posts" link with a cursor', (html.match(/<article class="post"/g) ?? []).length === 20 && /class="more" href="[^"]*\?tab=posts&amp;before=\d+_/.test(html));
  const cursor = /before=([0-9]+_[0-9a-f-]+)/.exec(html)[1];
  const next = await (await page.profilePage(env, 'alice', `?tab=posts&before=${cursor}`)).text();
  check('the next page continues, is not indexed', (next.match(/<article class="post"/g) ?? []).length === 3 && next.includes('name="robots" content="noindex'));
  // the script and the policy
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const hash = 'sha256-' + createHash('sha256').update(script).digest('base64');
  const csp = res.headers.get('content-security-policy');
  check('the one script is pinned by its hash in the Content-Security-Policy', csp.includes(`script-src 'self' '${hash}'`) && csp.includes("connect-src 'self'") && csp.includes("default-src 'none'"));
  check('the script is exactly the one in the code (no drift)', script === page.FEED_SCRIPT);
  check('no inline handlers, one inline script, and the only file is the Follow button script of our own', !/\son(click|error|load)=/i.test(html) && (html.match(/<script(?![^>]*ld\+json)(?![^>]*\ssrc=)/g) ?? []).length === 1 && JSON.stringify([...html.matchAll(/<script[^>]*\ssrc="([^"?]+)\?v=[0-9a-f]{10}"/g)].map((m) => m[1])) === '["/assets/follow.js"]');
  check('the page is cached briefly (new posts show within a minute)', res.headers.get('cache-control') === 'public, max-age=60');
  // liked tab
  const lt = await page.profilePage(env, 'alice', '?tab=liked');
  const lh = await lt.text();
  check('the Liked tab lists what she liked and is not indexed', lt.status === 200 && lh.includes('Liked posts') && lh.includes('name="robots" content="noindex') && /aria-current="page">Liked/.test(lh));
  await pp.setShowLiked(env, 'alice', false);
  const priv = await (await page.profilePage(env, 'alice', '?tab=liked')).text();
  check('a private Liked tab: no tab, and ?tab=liked shows the posts instead', !priv.includes('>Liked</a>') && priv.includes('aria-label="Posts"'));
  // a profile without posts has no script at all
  const empty = await page.profilePage(env, 'carol', '');
  check('a hidden profile is still a 404', empty.status === 404);
  const none = fresh(); addChannel(none.db, 'alice', 'telegram'); addProfile(none.db, 'alice', 'alice');
  const nr = await page.profilePage(none.env, 'alice', '');
  const nh = await nr.text();
  check('no posts: a friendly line, no inline script, a policy that allows only our own files', nh.includes('No posts yet.') && !nh.includes('<script>') && /script-src 'self';/.test(nr.headers.get('content-security-policy')) && !nr.headers.get('content-security-policy').includes('sha256'));
}

console.log('\nA database without the migration');
{
  const w = world();
  const { db, env } = w;
  const livePost = addPost(db, 'alice', db.prepare(`SELECT id FROM channels WHERE user_id='alice' AND type='vane'`).get().id);
  db.exec('DROP TABLE profile_post_likes; DROP TABLE profile_feed_prefs;');
  const res = await page.profilePage(env, 'alice', '');
  const html = await res.text();
  check('the profile page still renders, just without posts', res.status === 200 && !html.includes('class="feed"'));
  check('the JSON feed answers with an empty list', (await call(env, feed.onRequestGet, { path: '/api/feed' })).data.posts.length === 0);
  const l = await call(env, like.onRequestPost, { method: 'POST', path: '/api/profile/like', user: 'dave', body: { postId: livePost, liked: true } });
  check('liking says which migration to run', l.status === 503 && l.data.code === 'migration_needed' && l.data.error.includes('db:migrate:profile-posts'), l.text);
  check('the Liked-tab setting defaults to public', (await pp.showLiked(env, 'alice')) === true);
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
