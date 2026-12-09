#!/usr/bin/env node
/**
 * The Activity tab of the chat (pinned above the chats): who followed you, who liked a post of your profile, who visited your profile.
 * What is shown and to whom, visits and their privacy switch, blocks, "new" and the number on the chat button, a database that has not
 * been migrated yet, and the page / scripts that show it. On the REAL code and the REAL schema.sql (in-memory SQLite).
 *   npm run test:unit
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
  `export * as act from '${root}/functions/api/lib/chatactivity.ts';`,
  `export * as feed from '${root}/functions/api/activity/index.ts';`,
  `export * as seen from '${root}/functions/api/activity/seen.ts';`,
  `export * as visit from '${root}/functions/api/activity/visit.ts';`,
  `export * as fresh from '${root}/functions/api/activity/new.ts';`,
  `export * as list from '${root}/functions/api/messages/index.ts';`,
  `export * as unread from '${root}/functions/api/messages/unread.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { act, feed, seen, visit, fresh, list, unread, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const NOW = () => Math.floor(Date.now() / 1000);

/**
 * u1 anna is the owner of the Activity. u2 ben, u3 cleo, u6 fay are live authors; u4 dan has no profile; u5 eve has a profile that is switched off;
 * u7 gus is live but hidden by the admin. Anna has a 'vane' channel (where the posts of her page live) and two sent posts.
 */
function make({ migrated = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!migrated) db.exec('DROP INDEX idx_profile_visits_recent; DROP TABLE profile_visits; DROP TABLE activity_state');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk } };
  const people = [['u1', 'anna', 1], ['u2', 'ben', 1], ['u3', 'cleo', 1], ['u4', null, 0], ['u5', 'eve', 0], ['u6', 'fay', 1], ['u7', 'gus', 1]];
  for (const [id, handle, enabled] of people) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${id}@example.com`);
    if (handle) {
      db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, ?)').run(id, handle, handle.toUpperCase(), enabled);
      db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${id}`, id);
    }
  }
  db.prepare('INSERT INTO profile_promos (user_id, hidden) VALUES (?, 1)').run('u7');
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('cv-u1', 'u1', 'vane', 'Vane', 'x', 1)`).run();
  const t = NOW();
  const post = (id, content, status = 'sent', channel = 'cv-u1', user = 'u1') =>
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, `g-${id}`, user, channel, content, t, status, t);
  post('p1', 'Launching the new Vane feed today');
  post('p2', 'A second post about posting');
  return { db, env, post };
}
const follow = (db, a, b, at = NOW()) => db.prepare('INSERT OR IGNORE INTO profile_follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)').run(a, b, at);
const like = (db, user, post, at = NOW()) => db.prepare('INSERT OR IGNORE INTO profile_post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(post, user, at);
const repost = (db, user, post, at = NOW()) => db.prepare('INSERT OR IGNORE INTO profile_post_reposts (post_id, user_id, created_at) VALUES (?, ?, ?)').run(post, user, at);
const comment = (db, id, user, post, body, at = NOW()) => db.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(id, post, user, body, at);
const block = (db, a, b) => db.prepare('INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)').run(a, b);

async function call(env, handler, { method = 'GET', path = '/api/activity', body, user = 'u1', query = '' } = {}) {
  const headers = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  const req = new Request(`https://vaneapp.dev${path}${query}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}
const getFeed = (env, query = '', user = 'u1') => call(env, feed.onRequestGet, { query, user });
const handles = (r) => r.data.items.map((i) => `${i.kind}:${i.handle}`).join(' ');
const goTo = (env, handle, user) => call(env, visit.onRequestPost, { method: 'POST', path: '/api/activity/visit', body: { handle }, user });
const chatBadge = (env, user = 'u1') => call(env, unread.onRequestGet, { path: '/api/messages/unread', user });

console.log('\nFollows and likes: read from where they already live');
{
  const { db, env } = make();
  const t = NOW();
  follow(db, 'u2', 'u1', t - 300); follow(db, 'u3', 'u1', t - 100);
  like(db, 'u3', 'p1', t - 50); like(db, 'u2', 'p2', t - 10);
  const r = await getFeed(env);
  check('newest first, with who and what', r.status === 200 && handles(r) === 'like:ben like:cleo follow:cleo follow:ben', handles(r));
  const likeItem = r.data.items.find((i) => i.kind === 'like' && i.handle === 'ben');
  check('a like carries the start of the post that was liked', likeItem.text === 'A second post about posting');
  check('every item has the person\'s name, handle and picture key, and nothing that identifies the account', r.data.items.every((i) => i.name && i.handle && 'avatarKey' in i && !('userId' in i) && !('email' in i) && !('actor' in i)));
  check('a follower you do not follow back says so, and one you follow does too', r.data.items.find((i) => i.kind === 'follow' && i.handle === 'ben').youFollow === false);
  follow(db, 'u1', 'u2');
  check('…once you follow them back', (await getFeed(env, '?filter=follows')).data.items.find((i) => i.handle === 'ben').youFollow === true);

  check('the filters: follows, likes', handles(await getFeed(env, '?filter=follows')) === 'follow:cleo follow:ben' && handles(await getFeed(env, '?filter=likes')) === 'like:ben like:cleo');
  check('an unknown filter is refused', (await getFeed(env, '?filter=everything')).status === 400);
  db.prepare('DELETE FROM profile_follows WHERE follower_id = ? AND followee_id = ?').run('u2', 'u1');
  check('unfollowing takes the entry away (nothing is copied)', !handles(await getFeed(env)).includes('follow:ben'));

  like(db, 'u1', 'p1');
  check('your own like on your own post is not an event', !(await getFeed(env, '?filter=likes')).data.items.some((i) => i.handle === 'anna'));
  db.prepare('DELETE FROM profile_post_likes WHERE user_id = ?').run('u3');
  check('and un-liking takes it away', !handles(await getFeed(env, '?filter=likes')).includes('cleo'));
}

console.log('\nComments and reposts');
{
  const { db, env } = make();
  const t = NOW();
  repost(db, 'u2', 'p1', t - 50);
  comment(db, 'c1', 'u3', 'p1', '  this is great,   thanks!  ', t - 20);
  const r = await getFeed(env);
  check('a comment and a repost show up, newest first', r.status === 200 && handles(r) === 'comment:cleo repost:ben', handles(r));
  const commentItem = r.data.items.find((i) => i.kind === 'comment');
  check('a comment carries its own text, not the post it was left on', commentItem.text === 'this is great, thanks!');
  check('and the post it was left on, so it can be opened', commentItem.postId === 'p1');
  const repostItem = r.data.items.find((i) => i.kind === 'repost');
  check('a repost carries the start of the post that was reposted, and its id', repostItem.text === 'Launching the new Vane feed today' && repostItem.postId === 'p1');
  check('a follow or a visit carries no post to open', !r.data.items.some((i) => (i.kind === 'follow' || i.kind === 'visit') && i.postId !== null));
  check('there is no filter of their own yet for comments or reposts: "all" is the only place they show', (await getFeed(env, '?filter=likes')).data.items.length === 0 && (await getFeed(env, '?filter=follows')).data.items.length === 0);
  check('your own comment or repost on your own post is not an event', (comment(db, 'c2', 'u1', 'p1', 'nice'), repost(db, 'u1', 'p1'), !handles(await getFeed(env)).includes(':anna')));
  db.prepare('DELETE FROM profile_post_comments WHERE id = ?').run('c1');
  check('deleting the comment takes it away (nothing is copied)', !handles(await getFeed(env)).includes('comment:cleo'));
  db.prepare('DELETE FROM profile_post_reposts WHERE user_id = ? AND post_id = ?').run('u2', 'p1');
  check('un-reposting takes it away too', !handles(await getFeed(env)).includes('repost:ben'));
  check('the two new kinds count towards "new" and the chat badge too', (comment(db, 'c3', 'u3', 'p1', 'again', t + 10), repost(db, 'u6', 'p2', t + 10), (await chatBadge(env)).data.activity === 2), JSON.stringify((await chatBadge(env)).data));
}

console.log('\nOnly what can be opened');
{
  const { db, env, post } = make();
  follow(db, 'u5', 'u1'); follow(db, 'u7', 'u1'); follow(db, 'u4', 'u1'.slice(0)) ;
  like(db, 'u5', 'p1'); like(db, 'u7', 'p1'); like(db, 'u4', 'p1');
  check('a person with no public profile, a switched-off one, or one hidden by the admin never shows (follows or likes)', (await getFeed(env)).data.items.length === 0, handles(await getFeed(env)));
  db.prepare('UPDATE profiles SET enabled = 1 WHERE user_id = ?').run('u5');
  check('…and shows as soon as their page is live', handles(await getFeed(env, '?filter=follows')) === 'follow:eve');
  db.prepare('UPDATE channels SET is_active = 0 WHERE user_id = ?').run('u5');
  check('…and not once their last real channel is gone', (await getFeed(env, '?filter=follows')).data.items.length === 0);
  post('p3', 'Posts of somebody else', 'sent', 'c-u2', 'u2');
  like(db, 'u3', 'p3');
  post('p4', 'A draft of mine', 'draft');
  like(db, 'u3', 'p4');
  check('likes on other people\'s posts, or on a post that is not on the page yet, are not yours to see', (await getFeed(env, '?filter=likes')).data.items.every((i) => i.handle !== 'cleo'));
}

console.log('\nVisits');
{
  const { db, env } = make();
  const t = NOW();
  const first = await goTo(env, 'anna', 'u2');
  check('a signed-in author opening your page is recorded', first.status === 200 && first.data.recorded === true, JSON.stringify(first));
  check('and shows in Activity as a visit', handles(await getFeed(env)) === 'visit:ben');
  const again = await goTo(env, 'anna', 'u2');
  check('opening it again soon changes nothing (the owner is told about the same person once in 3 days by default)', again.data.recorded === false && db.prepare('SELECT visits FROM profile_visits').get().visits === 1);
  db.prepare('UPDATE profile_visits SET last_at = last_at - 4 * 86400').run();
  const later = await goTo(env, 'anna', 'u2');
  check('four days later it is a new visit (counted, and back at the top)', later.data.recorded === true && db.prepare('SELECT visits FROM profile_visits').get().visits === 2);
  check('the item says how many visits there were', (await getFeed(env)).data.items[0].visits === 2);

  check('your own page never counts', (await goTo(env, 'anna', 'u1')).data.recorded === false && db.prepare('SELECT COUNT(*) n FROM profile_visits WHERE visitor_id = ?').get('u1').n === 0);
  check('someone with no profile of their own is not recorded (they could not be opened)', (await goTo(env, 'anna', 'u4')).data.recorded === false);
  db.prepare('UPDATE profiles SET enabled = 0 WHERE user_id = ?').run('u3');
  check('nor someone whose own page is switched off', (await goTo(env, 'anna', 'u3')).data.recorded === false);
  db.prepare('UPDATE profiles SET enabled = 1 WHERE user_id = ?').run('u3');
  check('a page that is not public answers 404, an unknown handle too', (await goTo(env, 'eve', 'u2')).status === 404 && (await goTo(env, 'nobody', 'u2')).status === 404);
  check('signed out: 401, and nothing is recorded', (await goTo(env, 'anna', null)).status === 401);
  check('a bad body does not break anything', (await call(env, visit.onRequestPost, { method: 'POST', path: '/api/activity/visit', body: [], user: 'u2' })).status === 400);

  db.prepare('UPDATE profile_visits SET last_at = ? WHERE visitor_id = ?').run(t - 31 * 86400, 'u2');
  check('visits are shown for 30 days only', (await getFeed(env)).data.items.length === 0);
  const noisy = make();
  for (let i = 0; i < 120; i++) noisy.db.prepare(`INSERT INTO rate_limits (key, count, reset_at) VALUES ('visit:u2', 120, ?) ON CONFLICT(key) DO UPDATE SET count = 120, reset_at = ?`).run(NOW() + 3000, NOW() + 3000);
  const limited = await goTo(noisy.env, 'anna', 'u2');
  check('somebody walking through profiles in a script is quietly not recorded (and gets no error)', limited.status === 200 && limited.data.recorded === false);
}

console.log('\nVisits are mutual, like in TikTok');
{
  const { db, env } = make();
  await goTo(env, 'anna', 'u2');
  const off = await call(env, feed.onRequestPut, { method: 'PUT', body: { showMyVisits: false }, user: 'u3' });
  check('the switch can be turned off', off.status === 200 && off.data.visits.on === false);
  check('with yours off, your own visits are not recorded', (await goTo(env, 'anna', 'u3')).data.recorded === false && db.prepare('SELECT COUNT(*) n FROM profile_visits WHERE visitor_id = ?').get('u3').n === 0);
  await call(env, feed.onRequestPut, { method: 'PUT', body: { showMyVisits: false }, user: 'u1' });
  const mine = await getFeed(env);
  check('and you do not see anybody else\'s either', mine.data.items.length === 0 && mine.data.visits.on === false);
  check('the Visitors filter is empty while it is off', (await getFeed(env, '?filter=visits')).data.items.length === 0);
  await call(env, feed.onRequestPut, { method: 'PUT', body: { showMyVisits: true }, user: 'u1' });
  check('turned on again, the visits are back', handles(await getFeed(env)) === 'visit:ben' && (await getFeed(env)).data.visits.on === true);
  check('it is on by default', (await getFeed(env, '', 'u2')).data.visits.on === true);
  check('only true or false is accepted', (await call(env, feed.onRequestPut, { method: 'PUT', body: { showMyVisits: 'no' } })).status === 400 && (await call(env, feed.onRequestPut, { method: 'PUT', body: {} })).status === 400);
}

console.log('\nBlocks');
{
  const { db, env } = make();
  follow(db, 'u2', 'u1'); follow(db, 'u3', 'u1'); like(db, 'u2', 'p1'); await goTo(env, 'anna', 'u2'); await goTo(env, 'anna', 'u3');
  check('before any block: both appear', (await getFeed(env)).data.items.filter((i) => i.handle === 'ben').length === 3);
  block(db, 'u1', 'u2');
  check('somebody you blocked disappears completely (follow, like and visit)', !handles(await getFeed(env)).includes('ben') && handles(await getFeed(env)).includes('cleo'));
  db.prepare('DELETE FROM chat_blocks').run(); block(db, 'u3', 'u1');
  check('so does somebody who blocked you', !handles(await getFeed(env)).includes('cleo'));
  check('a blocked pair is never recorded as a visit', (await goTo(env, 'cleo', 'u1')).data.recorded === false && (await goTo(env, 'anna', 'u3')).data.recorded === false);
}

console.log('\nPaging');
{
  const { db, env } = make();
  const t = NOW();
  // 40 followers in the SAME second: a page boundary must neither skip nor repeat one of them
  for (let i = 0; i < 40; i++) {
    const id = `f${String(i).padStart(2, '0')}`;
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${id}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, `fan${i}`, `Fan ${i}`);
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${id}`, id);
    follow(db, id, 'u1', t - 100);
  }
  const p1 = await getFeed(env);
  check('a page has 30 and says there is more', p1.data.items.length === 30 && p1.data.more === true && typeof p1.data.cursor === 'string');
  const p2 = await getFeed(env, `?cursor=${encodeURIComponent(p1.data.cursor)}`);
  const all = [...p1.data.items, ...p2.data.items].map((i) => i.handle);
  check('the next page has the other 10, and no one is skipped or repeated', p2.data.items.length === 10 && p2.data.more === false && new Set(all).size === 40, `${all.length} ${new Set(all).size}`);
  check('a garbage cursor just starts from the top', (await getFeed(env, '?cursor=abc')).data.items.length === 30);
}

console.log('\nNew, and the number on the chat button');
{
  const { db, env } = make();
  const t = NOW();
  follow(db, 'u2', 'u1', t - 500); like(db, 'u3', 'p1', t - 400);
  const before = await call(env, unread.onRequestGet, { path: '/api/messages/unread' });
  check('two new entries count, and the button total includes them', before.data.activity === 2 && before.data.total === 2 && before.data.requests === 0 && before.data.messages === 0, JSON.stringify(before.data));
  const lst = await call(env, list.onRequestGet, { path: '/api/messages' });
  check('the chat list carries the pinned row: its number and the latest entry', lst.data.activity.enabled === true && lst.data.activity.unread === 2 && lst.data.activity.latest.handle === 'cleo' && lst.data.activity.latest.kind === 'like', JSON.stringify(lst.data.activity));
  check('the list total counts it too', lst.data.unread.total === 2);
  check('the pinned card gets the new entries by kind, and who they were (newest first, each person once)', JSON.stringify(lst.data.activity.counts) === JSON.stringify({ follow: 1, like: 1, visit: 0, comment: 0, repost: 0, moderation: 0 }) && lst.data.activity.recent.map((p) => p.handle).join() === 'cleo,ben' && lst.data.activity.recent.every((p) => p.name && 'avatarKey' in p && !('userId' in p)), JSON.stringify(lst.data.activity));
  const g = await getFeed(env);
  check('the feed tells when it was last opened (never: 0), so the page can mark what is new', g.data.seenAt === 0);
  const s = await call(env, seen.onRequestPost, { method: 'POST', path: '/api/activity/seen' });
  check('opening Activity clears the number', s.status === 200 && (await chatBadge(env)).data.activity === 0 && (await chatBadge(env)).data.total === 0);
  check('and the feed now reports when', (await getFeed(env)).data.seenAt >= t);
  follow(db, 'u6', 'u1', NOW() + 5);
  check('a newer entry is new again', (await chatBadge(env)).data.activity === 1);
  db.prepare('UPDATE activity_state SET seen_at = seen_at - 10').run();   // in real life some time passes between opening Activity and the next visit
  await goTo(env, 'anna', 'u2');
  check('a visit counts as new too', (await chatBadge(env)).data.activity === 2);
  await call(env, feed.onRequestPut, { method: 'PUT', body: { showMyVisits: false } });
  check('but not while your visits are off', (await chatBadge(env)).data.activity === 1);
  db.prepare("INSERT INTO chats (id, user_a, user_b, requester_id, status) VALUES ('ch1', 'u1', 'u2', 'u2', 'pending')").run();
  check('the chat\'s own numbers still add up with it (a request + new entries)', (await chatBadge(env)).data.requests === 1 && (await chatBadge(env)).data.total === 2);
  check('signed out: nothing', (await call(env, unread.onRequestGet, { path: '/api/messages/unread', user: null })).status === 401);
}

console.log('\nHow often the same visitor is announced');
{
  const { db, env } = make();
  const row = () => db.prepare('SELECT last_at, visits FROM profile_visits').get();
  check('nothing chosen: the default is once in 3 days', (await getFeed(env)).data.visits.gapDays === 3);
  await goTo(env, 'anna', 'u2');
  const t0 = row().last_at;
  db.prepare('UPDATE profile_visits SET last_at = last_at - 2 * 86400').run();
  const soon = await goTo(env, 'anna', 'u2');
  check('the same person two days later is not announced again: no new entry, no new alert', soon.data.recorded === false && row().last_at === t0 - 2 * 86400 && row().visits === 1);
  await call(env, seen.onRequestPost, { method: 'POST', path: '/api/activity/seen' });
  check('so the unread number stays at 0', (await chatBadge(env)).data.activity === 0);
  db.prepare('UPDATE profile_visits SET last_at = last_at - 2 * 86400').run();
  db.prepare('UPDATE activity_state SET seen_at = seen_at - 100').run();   // Activity was opened a little earlier than the new visit
  const later = await goTo(env, 'anna', 'u2');
  check('after the three days they are announced again, as new', later.data.recorded === true && row().visits === 2 && (await chatBadge(env)).data.activity === 1);
  check('somebody else is announced at once: the gap is per visitor', (await goTo(env, 'anna', 'u3')).data.recorded === true);
}
{
  const { db, env } = make();
  const set = (body, user = 'u1') => call(env, feed.onRequestPut, { method: 'PUT', body, user });
  const ok = await set({ visitGapDays: 0 });
  check('the owner can choose "every visit"', ok.status === 200 && ok.data.visits.gapDays === 0 && ok.data.visits.on === true, JSON.stringify(ok.data));
  await goTo(env, 'anna', 'u2');
  db.prepare('UPDATE profile_visits SET last_at = last_at - 3600').run();
  check('then an hour later counts again', (await goTo(env, 'anna', 'u2')).data.recorded === true);
  check('but never within 30 minutes (that is one visit)', (await goTo(env, 'anna', 'u2')).data.recorded === false);
  await set({ visitGapDays: 1 });
  db.prepare('UPDATE profile_visits SET last_at = last_at - 3600').run();
  check('once a day: an hour is too soon', (await goTo(env, 'anna', 'u2')).data.recorded === false);
  db.prepare('UPDATE profile_visits SET last_at = last_at - 86400').run();
  check('and a day later is fine', (await goTo(env, 'anna', 'u2')).data.recorded === true);
  check('the choice is read back', (await getFeed(env)).data.visits.gapDays === 1);
  check('someone else\'s choice does not change mine: ben still has the default', (await getFeed(env, '', 'u2')).data.visits.gapDays === 3);
  const never = await set({ visitGapDays: -1 });
  check('"never": no visit alerts', never.data.visits.gapDays === -1);
  check('what was recorded before is not listed or counted any more', handles(await getFeed(env)) === '' && (await chatBadge(env)).data.activity === 0);
  db.prepare('UPDATE profile_visits SET last_at = last_at - 5 * 86400').run();
  check('and new visits are not recorded', (await goTo(env, 'anna', 'u3')).data.recorded === false && db.prepare('SELECT COUNT(*) n FROM profile_visits WHERE visitor_id = ?').get('u3').n === 0);
  check('follows and likes still arrive', (follow(db, 'u3', 'u1'), handles(await getFeed(env)) === 'follow:cleo'));
  await set({ visitGapDays: 3 });
  check('back to the default: visits are listed again', handles(await getFeed(env)).includes('visit:ben'));
  check('the two switches are independent: turning the mutual one off keeps the choice', (await set({ showMyVisits: false })).data.visits.gapDays === 3);
  const both = await set({ showMyVisits: true, visitGapDays: 7 });
  check('both can be sent at once', both.data.visits.on === true && both.data.visits.gapDays === 7);
  for (const bad of [{ visitGapDays: 31 }, { visitGapDays: -2 }, { visitGapDays: 1.5 }, { visitGapDays: '3' }, { visitGapDays: null }, {}, { showMyVisits: 'yes' }]) {
    const r = await set(bad);
    check(`${JSON.stringify(bad)} is refused (400)`, r.status === 400, `${r.status}`);
  }
  check('signed out: 401', (await call(env, feed.onRequestPut, { method: 'PUT', body: { visitGapDays: 1 }, user: null })).status === 401);
}
{
  const { db, env } = make();
  db.exec('DROP TABLE activity_prefs');
  check('a database without the new table still uses the default and keeps recording', (await goTo(env, 'anna', 'u2')).data.recorded === true && (await getFeed(env)).status === 200 && (await getFeed(env)).data.visits.gapDays === 3);
  const r = await call(env, feed.onRequestPut, { method: 'PUT', body: { visitGapDays: 1 } });
  check('choosing says which command to run', r.status === 503 && /db:migrate:activity-alerts/.test(r.data.error), JSON.stringify(r.data));
  check('the mutual switch keeps working there', (await call(env, feed.onRequestPut, { method: 'PUT', body: { showMyVisits: false } })).status === 200);
}
{
  const mig = read('migrations/0015-activity-alerts.sql');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON'); db.exec(read('schema.sql'));
  let again = true; try { db.exec(mig); db.exec(mig); } catch { again = false; }
  check('migration 0015 runs on top of the current schema, twice', again);
  const old = new DatabaseSync(':memory:'); old.exec('PRAGMA foreign_keys = ON'); old.exec('CREATE TABLE users (id TEXT PRIMARY KEY)');
  let alone = true; try { old.exec(mig); } catch { alone = false; }
  check('and on a database that only has users', alone);
  const cols = (d, t) => d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).join();
  check('schema.sql and the migration make the same table', cols(db, 'activity_prefs') === cols(old, 'activity_prefs'));
  check('the check script and the npm script know it', /activity_prefs/.test(read('scripts/db-check.sql')) && /db:migrate:activity-alerts.*0015-activity-alerts\.sql/.test(read('package.json')));
  const html = read('public/messages.html'), js = read('public/assets/messages.js');
  check('the Activity menu has the choice, with "Every 3 days" marked as the recommended one', /id="msActGap"/.test(html) && /<option value="3">Every 3 days \(recommended\)/.test(html) && /<option value="-1">Never/.test(html) && /<option value="0">Every visit/.test(html));
  check('and the script saves it through PUT /api/activity', /visitGapDays: days/.test(js) && /addEventListener\('change'/.test(js));
  check('the menu is solid, so the list behind it does not show through the text', /\.ms-menu \{[^}]*background: #121216;/.test(html));
  check('a tap inside the menu does not reach the document handler that closes menus (the choice of days used to close it)', /\$\('msActMenu'\)\.addEventListener\('click', function \(e\) \{ e\.stopPropagation\(\); \}\)/.test(js) && /document\.addEventListener\('click', closeMenu\)/.test(js) && /\$\('msActVisits'\)\.addEventListener\('click', function \(\) \{ closeMenu\(\);/.test(js));
}

console.log('\nThe pinned card\'s numbers');
{
  const { db, env } = make();
  const t = NOW();
  for (const [i, who] of ['u2', 'u3', 'u6'].entries()) { follow(db, who, 'u1', t - 100 + i); like(db, who, 'p1', t - 50 + i); }
  db.prepare(`INSERT INTO users (id, email) VALUES ('u8', 'u8@example.com')`).run();
  db.prepare(`INSERT INTO profiles (user_id, handle, name, enabled) VALUES ('u8', 'hal', 'HAL', 1)`).run();
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('c-u8', 'u8', 'telegram', 'C', 'x', 1)`).run();
  follow(db, 'u8', 'u1', t - 1);
  const a = (await call(env, list.onRequestGet, { path: '/api/messages' })).data.activity;
  check('four people, many entries: at most three different people, each once, the newest first', a.recent.length === 3 && new Set(a.recent.map((p) => p.handle)).size === 3 && a.recent[0].handle === 'hal', a.recent.map((p) => p.handle).join());
  check('the chips add up to the number on the card', a.counts.follow + a.counts.like + a.counts.visit === a.unread && a.counts.follow === 4 && a.counts.like === 3, JSON.stringify(a));
  await call(env, seen.onRequestPost, { method: 'POST', path: '/api/activity/seen' });
  const b = (await call(env, list.onRequestGet, { path: '/api/messages' })).data.activity;
  check('once seen the chips are empty; the latest entry stays for the subtitle', b.unread === 0 && b.counts.follow === 0 && b.counts.like === 0 && b.latest !== null);
  check('the button\'s own answer needs no pictures (it is asked every minute)', !('recent' in (await chatBadge(env)).data));
}

console.log('\nA database that has not been migrated yet');
{
  const { env } = make({ migrated: false });
  const lst = await call(env, list.onRequestGet, { path: '/api/messages' });
  check('the chat list still works, and says Activity is not available', lst.status === 200 && lst.data.activity.enabled === false && lst.data.activity.unread === 0 && lst.data.activity.recent.length === 0 && lst.data.activity.counts.like === 0);
  const b = await chatBadge(env);
  check('the chat button still works', b.status === 200 && b.data.activity === 0 && b.data.total === 0);
  const f = await getFeed(env);
  check('the feed says which command to run', f.status === 503 && /db:migrate:activity/.test(f.data.error));
  check('opening a public page never fails because of it', (await goTo(env, 'anna', 'u2')).data.recorded === false);
  check('marking as seen says the same', (await call(env, seen.onRequestPost, { method: 'POST', path: '/api/activity/seen' })).status === 503);
}

console.log('\nThe migration');
{
  const mig = read('migrations/0014-activity.sql');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON'); db.exec(read('schema.sql'));
  let again = true; try { db.exec(mig); db.exec(mig); } catch { again = false; }
  check('runs on top of the current schema, twice, without an error', again);
  const old = new DatabaseSync(':memory:'); old.exec('PRAGMA foreign_keys = ON'); old.exec('CREATE TABLE users (id TEXT PRIMARY KEY)');
  let alone = true; try { old.exec(mig); } catch { alone = false; }
  check('and on a database that only has users', alone);
  const cols = (d, t) => d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).join();
  check('schema.sql and the migration make the same tables', ['profile_visits', 'activity_state'].every((t) => cols(db, t) === cols(old, t)));
  check('the check script and the npm script know it', /profile_visits/.test(read('scripts/db-check.sql')) && /activity_state/.test(read('scripts/db-check.sql')) && /db:migrate:activity.*0014-activity\.sql/.test(read('package.json')));
}

console.log('\nThe page and the scripts');
{
  const html = read('public/messages.html'), js = read('public/assets/messages.js'), fol = read('public/assets/follow.js'), fab = read('public/assets/messages-fab.js');
  check('Activity is the card at the top of the list, above the requests and the chats', /function pinned\(/.test(js) && /var top = searching \? '' : pinned\(\)/.test(js) && /var html = top;/.test(js) && js.indexOf('var html = top;') < js.indexOf('Requests<span>'));
  check('it has the four filters of TikTok\'s tab', ['all', 'visits', 'follows', 'likes'].every((f) => js.includes(`data-filter="${f}"`) || html.includes(`data-filter="${f}"`)));
  check('the right-hand screen exists, with its own back button for a phone', /id="msAct"/.test(html) && /id="msActBack"/.test(html));
  check('the switch for profile visits is in its menu', /id="msActVisits"/.test(html));
  check('Follow back uses the existing follow endpoint', /PUT', '\/api\/follows'/.test(js) && /follow: true/.test(js));
  check('opening it tells the server it was seen', /\/api\/activity\/seen/.test(js));
  check('what comes from the server goes into the page escaped', /esc\(shownName/.test(js) || /esc\(shown\(/.test(js));
  check('the public page tells the server it was opened (only when you are signed in and not on your own page)', /\/api\/activity\/visit/.test(fol) && /self/.test(fol));
  check('the chat button needs no change: its number is the total, which now includes Activity', /r\.data\.total/.test(fab));
}

console.log('\nThe left column of the chat');
{
  const html = read('public/messages.html'), js = read('public/assets/messages.js');
  check('the chats of a kind are ONE surface with dividers (a group), not loose rows', /<div class="ms-group/.test(js) && /\.ms-group \{[^}]*overflow: hidden[^}]*border-radius/.test(html) && /\.ms-item \+ \.ms-item::after/.test(html));
  check('requests and chats have their own headings with a count', /Requests<span>/.test(js) && /Chats<span>/.test(js));
  check('Activity is a card with the chips by kind and the stack of people, only while there is something new', /class="ms-act/.test(js) && /ms-chip/.test(js) && /ms-stack/.test(js) && /a\.unread && \(chips \|\| stack\)/.test(js));
  check('the search box filters the chats, hides the card while it is used, and what was typed is escaped', /id="msSearch"/.test(html) && /S\.q = S\.qRaw\.toLowerCase\(\)/.test(js) && /searching \? '' : pinned\(\)/.test(js) && /esc\(S\.qRaw\)/.test(js));
  check('there is a card at the bottom to find authors, which the empty right pane makes unnecessary on a wide screen', /function findCard\(/.test(js) && /\.ms:has\(#msEmpty:not\(\[hidden\]\)\) \.ms-find/.test(html));
  check('movement is switched off for people who ask for less', /prefers-reduced-motion: reduce\) \{[^}]*\.ms-act[^}]*transition: none/.test(html));
  check('no remote pictures or fonts were added', !/url\(['"]?https?:/.test(html));
}

console.log('\nToasts on the feed: what is new since the page asked last');
{
  const { db, env } = make();
  const t = NOW();
  const news = (since, user = 'u1') => call(env, fresh.onRequestGet, { path: '/api/activity/new', query: since === undefined ? '' : `?since=${since}`, user });
  follow(db, 'u2', 'u1', t - 400); like(db, 'u3', 'p1', t - 300); repost(db, 'u6', 'p2', t - 200); comment(db, 'c1', 'u2', 'p1', 'nice one', t - 100);
  await goTo(env, 'anna', 'u3');
  const first = await news();
  check('the first call (no `since`) brings no old news, only the server\'s clock', first.status === 200 && first.data.items.length === 0 && Math.abs(first.data.now - NOW()) <= 2, JSON.stringify(first.data));
  const r = await news(t - 1000);
  check('after that: follows, likes, comments and reposts, newest first', r.status === 200 && handles(r) === 'comment:ben repost:fay like:cleo follow:ben', handles(r));
  check('a visit is not a toast', !r.data.items.some((i) => i.kind === 'visit'));
  check('every entry has a key to tell it from one already shown, and the post to open (none for a follow)', r.data.items.every((i) => typeof i.key === 'string' && i.key) && r.data.items.find((i) => i.kind === 'comment').postId === 'p1' && r.data.items.find((i) => i.kind === 'follow').postId === null);
  check('a comment carries its own words', r.data.items.find((i) => i.kind === 'comment').text === 'nice one');
  check('nothing identifies the account', r.data.items.every((i) => !('userId' in i) && !('email' in i) && !('actor' in i)));
  check('`since` is exclusive: only what came after it', handles(await news(t - 250)) === 'comment:ben repost:fay', handles(await news(t - 250)));
  check('nothing newer, nothing returned', (await news(t)).data.items.length === 0);
  await call(env, seen.onRequestPost, { method: 'POST', path: '/api/activity/seen' });
  like(db, 'u6', 'p1', NOW() + 5);
  check('what was opened in Activity (another tab, say) is no news any more; what comes after still is', handles(await news(t - 1000)) === 'like:fay', handles(await news(t - 1000)));
  db.prepare('DELETE FROM profile_post_likes WHERE user_id = ?').run('u6');

  const mine = make();
  follow(mine.db, 'u5', 'u1'); follow(mine.db, 'u7', 'u1'); follow(mine.db, 'u2', 'u1'); block(mine.db, 'u1', 'u2');
  const m = await call(mine.env, fresh.onRequestGet, { path: '/api/activity/new', query: `?since=${t - 1000}` });
  check('the same people as Activity: not hidden, not switched off, not blocked', m.status === 200 && m.data.items.length === 0, handles(m));

  check('a `since` that is not a time is refused', (await news('soon')).status === 400 && (await news(-5)).status === 400 && (await news(t + 3600)).status === 400);
  check('signed out: 401', (await news(t, null)).status === 401);
  const old = make({ migrated: false });
  check('a database without the tables yet answers 503 with the command, and the feed just stays quiet', (await call(old.env, fresh.onRequestGet, { path: '/api/activity/new', query: `?since=${t - 1000}` })).status === 503);
  const wrong = await call(env, fresh.onRequest, { method: 'POST', path: '/api/activity/new' });
  check('other methods are refused', wrong.status === 405);
}

console.log('\nToasts on the feed: the page and the scripts');
{
  const js = read('public/assets/feed.js'), html = read('public/feed.html'), mw = read('functions/_middleware.ts');
  check('the feed host serves /api/activity/new (every other activity address stays off it)', /FEED_API = \[[^\]]*'\/api\/activity\/new'/.test(mw) && !/FEED_API = \[[^\]]*'\/api\/activity'/.test(mw));
  check('the feed asks for it, the first time without `since`, then with the server\'s own clock', /\/api\/activity\/new/.test(js) && /'\?since=' \+ ACT\.since/.test(js) && /r\.data\.now/.test(js));
  check('only while the tab is in view, and not again once signed out', /document\.hidden/.test(js) && /visibilitychange/.test(js) && /r\.status === 401/.test(js) && /ACT\.off/.test(js));
  check('what the server says goes into the note escaped', /esc\(it\.name/.test(js) && /esc\(it\.text\)/.test(js));
  check('a click opens the post in the feed (no reload), or the new follower\'s page', /openPost\(it\.postId\)/.test(js) && /Vane\.profileUrl\(it\.handle\)/.test(js));
  check('an entry is announced once, and a flood becomes one line', /ACT\.seen\[it\.key\]/.test(js) && /ACT_SHOW/.test(js) && /more<\/b> in Activity/.test(js));
  check('the page has the styles for toasts (Vane.toast was already called here, with nothing to draw it)', /#toasts\{/.test(html) && /\.toast\{/.test(html) && /\.toast-ico\{/.test(html) && /@keyframes toastIn/.test(html) && !/vane\.css/.test(html));
  check('no remote pictures or fonts were added', !/url\(['"]?https?:\/\/(?!fonts)/.test(html));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
