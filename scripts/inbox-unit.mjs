#!/usr/bin/env node
/** Inbox: syncing Bluesky and Mastodon replies, answering them, done/open, the bot ping after the first sync.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as ib from '${root}/functions/api/lib/inbox.ts'; export * as c from '${root}/functions/api/lib/crypto.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ib, c } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync('schema.sql', 'utf8'));
const mk = (sql) => ({
  args: [],
  bind(...a) { const x = mk(sql); x.args = a; return x; },
  async first() { return db.prepare(sql).get(...this.args) ?? null; },
  async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...this.args) }; },
});
const KEY = Buffer.alloc(32, 9).toString('base64');
const env = { DB: { prepare: mk }, ENCRYPTION_KEY: KEY };
db.prepare("INSERT INTO users (id, email) VALUES ('u1', 'a@example.com'), ('u2', 'b@example.com')").run();
const bsCreds = await c.encryptToken(JSON.stringify({ identifier: 'anna.bsky.social', did: 'did:me', appPassword: 'abcd-efgh-ijkl-mnop' }), KEY);
const msCreds = await c.encryptToken(JSON.stringify({ instance: 'm.social', accountId: '9', acct: 'anna', accessToken: 'tok' }), KEY);
db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('bs', 'u1', 'bluesky', 'anna.bsky.social', ?), ('ms', 'u1', 'mastodon', '@anna@m.social', ?)").run(bsCreds, msCreds);
db.prepare("INSERT INTO notifier_bots (user_id, token_enc, chat_id, bot_name) VALUES ('u1', ?, '555', 'b')").run(await c.encryptToken('123456789:' + 'A'.repeat(35), KEY));

const recent = new Date(Date.now() - 3600e3).toISOString();
let notifs = [{ uri: 'at://did:bob/app.bsky.feed.post/r1', cid: 'c1', reason: 'reply', indexedAt: recent, author: { did: 'did:bob', handle: 'bob.bsky.social', displayName: 'Bob' }, record: { text: 'Does it do threads?', reply: { root: { uri: 'at://did:me/app.bsky.feed.post/p1', cid: 'cp' }, parent: { uri: 'at://did:me/app.bsky.feed.post/p1', cid: 'cp' } } } },
  { uri: 'at://did:me/app.bsky.feed.post/x', cid: 'c0', reason: 'reply', indexedAt: recent, author: { did: 'did:me', handle: 'anna.bsky.social' }, record: { text: 'my own' } },
  { uri: 'at://did:cat/app.bsky.feed.post/l', cid: 'c2', reason: 'like', indexedAt: recent, author: { did: 'did:cat', handle: 'cat.bsky.social' }, record: {} }];
const calls = [];
let sessions = 0;
let authorFeed = [];
let mastoFail = null;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url), J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ u, body, ua: init.headers && (init.headers['User-Agent'] || init.headers['user-agent']), auth: init.headers && (init.headers.Authorization || init.headers.authorization) });
  if (u.includes('createSession')) { sessions++; return J({ accessJwt: 'jwt1', did: 'did:me', handle: 'anna.bsky.social' }); }
  if (u.includes('getAuthorFeed')) return J({ feed: authorFeed });
  if (u.includes('listNotifications')) return J({ notifications: notifs });
  if (u.includes('getPosts')) return J({ posts: [{ uri: 'at://did:me/app.bsky.feed.post/p1', record: { text: 'Shipped link clicks' } }] });
  if (u.includes('createRecord')) return J({ uri: 'at://did:me/app.bsky.feed.post/new' });
  if (u.includes('/accounts/9/statuses')) return J([{ id: '100', uri: 'u100', created_at: recent, replies_count: 1, content: '<p>My toot</p>' }]);
  if (u.includes('/statuses/100/context')) return J({ descendants: [{ id: '201', uri: 'https://x.y/u/201', url: 'https://x.y/@carl/201', in_reply_to_id: '100', created_at: recent, content: '<p>Nice &amp; fast</p>', account: { id: '7', acct: 'carl@x.y', display_name: 'Carl' } }] });
  if (u.endsWith('/api/v1/statuses') && init.method === 'POST' && mastoFail) return J({ error: mastoFail.msg }, mastoFail.status);
  if (u.endsWith('/api/v1/statuses') && init.method === 'POST') return J({ url: 'https://m.social/@anna/300' });
  if (u.includes('api.telegram.org')) return J({ ok: true, result: {} });
  return new Response('nf', { status: 404 });
};

console.log('\nSync');
await ib.markOpened(env, 'u1');
const s1 = await ib.syncUser(env, 'u1');
const open1 = await ib.listInbox(env, 'u1');
check('Bluesky replies and Mastodon replies land in Inbox; likes and your own posts do not', open1.length === 2 && open1.some((i) => i.network === 'bluesky' && i.author === '@bob.bsky.social') && open1.some((i) => i.network === 'mastodon' && i.text === 'Nice & fast'));
check('the post they answer is shown', open1.find((i) => i.network === 'bluesky').onText === 'Shipped link clicks' && open1.find((i) => i.network === 'mastodon').onText === 'My toot');
check('the first sync does not ping the bot', !calls.some((x) => x.u.includes('api.telegram.org')) && s1.fresh === 2);
check('the Bluesky sign-in is stored encrypted and reused', sessions === 1 && !JSON.stringify(db.prepare('SELECT session_enc FROM inbox_sync').all()).includes('jwt1'));
await ib.syncUser(env, 'u1');
check('a second sync adds nothing twice and opens no new session', (await ib.listInbox(env, 'u1')).length === 2 && sessions === 1);
notifs = [{ uri: 'at://did:dee/app.bsky.feed.post/r2', cid: 'c3', reason: 'mention', indexedAt: recent, author: { did: 'did:dee', handle: 'dee.bsky.social' }, record: { text: 'Hey @anna.bsky.social' } }, ...notifs];
calls.length = 0;
const s3 = await ib.syncUser(env, 'u1');
check('after the first sync, something new pings the bot with an Open button', s3.fresh === 1 && calls.some((x) => x.u.includes('api.telegram.org') && x.body.reply_markup.inline_keyboard[0][0].url.includes('dee.bsky.social')));
check('another account sees none of it', (await ib.listInbox(env, 'u2')).length === 0);

console.log('\nReply');
const bob = (await ib.listInbox(env, 'u1')).find((i) => i.author === '@bob.bsky.social');
calls.length = 0;
const r1 = await ib.reply(env, 'u1', bob.id, 'Yes, threads are split at 300 characters.');
const rec = calls.find((x) => x.u.includes('createRecord'));
check('a Bluesky answer is a post that replies to the right root and parent', r1.ok && rec.body.record.reply.parent.uri === 'at://did:bob/app.bsky.feed.post/r1' && rec.body.record.reply.root.uri === 'at://did:me/app.bsky.feed.post/p1' && rec.auth === 'Bearer jwt1');
check('the answered item is done and keeps the reply', (await ib.listInbox(env, 'u1', 'done')).some((i) => i.id === bob.id && i.replyText.startsWith('Yes') && i.repliedAt));
const carl = (await ib.listInbox(env, 'u1')).find((i) => i.network === 'mastodon');
calls.length = 0;
const r2 = await ib.reply(env, 'u1', carl.id, 'Thanks!');
const st = calls.find((x) => x.u.endsWith('/api/v1/statuses'));
check('a Mastodon answer mentions the author and replies to the status', r2.ok && st.body.in_reply_to_id === '201' && st.body.status === '@carl@x.y Thanks!' && st.auth === 'Bearer tok');
check('the Mastodon answer carries the Vane User-Agent like a post does (some servers refuse calls without one)', !!st.ua);
mastoFail = { status: 401, msg: 'The access token is invalid' };
const rBad = await ib.reply(env, 'u1', carl.id, 'Again');
check('a failed answer is never a 502/503/504 (the platform would hide the reason behind its own page)', rBad.status === 422);
check('a refused sign-in says to reconnect, not "try again"', rBad.ok === false && /Reconnect/.test(rBad.error), rBad.error);
mastoFail = { status: 422, msg: 'Validation failed: Text character limit exceeded' };
const rLong = await ib.reply(env, 'u1', carl.id, 'Again');
check('a refusal by the server shows its reason', rLong.ok === false && /character limit/.test(rLong.error), rLong.error);
mastoFail = { status: 422, msg: 'Validation failed: The post you are trying to reply to does not appear to exist' };
const rGone = await ib.reply(env, 'u1', carl.id, 'Again');
check('a reply that its author deleted says so', rGone.ok === false && /deleted it/.test(rGone.error), rGone.error);
check('and leaves the open list', !(await ib.listInbox(env, 'u1')).some((i) => i.id === carl.id));
mastoFail = null;
check('too long is refused before anything is sent', (await ib.reply(env, 'u1', (await ib.listInbox(env, 'u1'))[0].id, 'x'.repeat(301))).ok === false);
check('an empty reply and a foreign item are refused', (await ib.reply(env, 'u1', carl.id, '  ')).ok === false && (await ib.reply(env, 'u2', carl.id, 'hi')).status === 404);

console.log('\nDone and open');
const dee = (await ib.listInbox(env, 'u1')).find((i) => i.author === '@dee.bsky.social');
check('mark done and back', (await ib.setStatus(env, 'u1', [dee.id], 'done')) === 1 && (await ib.listInbox(env, 'u1')).length === 0 && (await ib.setStatus(env, 'u1', [dee.id], 'open')) === 1);
check('another account cannot change it', (await ib.setStatus(env, 'u2', [dee.id], 'done')) === 0);
check('counts add up', JSON.stringify(await ib.counts(env, 'u1')) === JSON.stringify({ open: 1, done: 2 }));

console.log('\nWatched accounts and the cron');
await ib.storeWatched(env, 'u1', 'hn', { key: 'hn:5', who: 'pg', text: 'Good point', url: 'https://news.ycombinator.com/item?id=5', on: 'my comment' }, Math.floor(Date.now() / 1000));
const hn = (await ib.listInbox(env, 'u1')).find((i) => i.network === 'hn');
check('a watched reply is kept read-only', hn && hn.canReply === false && (await ib.reply(env, 'u1', hn.id, 'hi')).status === 409);
await ib.storeWatched(env, 'u2', 'hn', { key: 'hn:6', who: 'x', text: 'y', url: 'https://news.ycombinator.com/item?id=6', on: '' }, 1);
check('nothing is kept for someone who never opened Inbox', (await ib.listInbox(env, 'u2', 'all')).length === 0);
check('the cron skips people synced in the last minutes', (await ib.runInboxSync(env)) === 0);
check('a database without the tables does not break the cron', (await ib.runInboxSync({ DB: { prepare: () => { throw new Error('no such table'); } } })) === 0);

console.log('\nAnswered in the network\'s own app');
const pingsBefore = calls.filter((x) => x.u.includes('api.telegram.org')).length;
notifs = [{ uri: 'at://did:eve/app.bsky.feed.post/r9', cid: 'c9', reason: 'reply', indexedAt: recent, author: { did: 'did:eve', handle: 'eve.bsky.social' }, record: { text: 'Question you already answered in the Bluesky app', reply: { root: { uri: 'at://did:me/app.bsky.feed.post/p1', cid: 'cp' }, parent: { uri: 'at://did:me/app.bsky.feed.post/p1', cid: 'cp' } } } }, ...notifs];
authorFeed = [{ post: { author: { did: 'did:me' }, record: { reply: { parent: { uri: 'at://did:eve/app.bsky.feed.post/r9' } } } } }];
db.prepare('UPDATE inbox_sync SET synced_at = 0').run();
await ib.syncUser(env, 'u1');
const eve = (await ib.listInbox(env, 'u1', 'all')).find((i) => i.author === '@eve.bsky.social');
check('a Bluesky reply you already answered in the app is done and the bot is not pinged for it', !!eve && eve.status === 'done' && calls.filter((x) => x.u.includes('api.telegram.org')).length === pingsBefore);
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { for (const f of failed) console.log(` FAILED: ${f}`); process.exit(1); }
