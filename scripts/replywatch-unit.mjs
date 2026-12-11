#!/usr/bin/env node
/** Replies to you: /watch in your own bot, the first quiet check, then one Telegram message per new reply.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as w from '${root}/functions/api/lib/replywatch.ts'; export * as n from '${root}/functions/api/lib/notifier.ts'; export * as c from '${root}/functions/api/lib/crypto.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { w, n, c } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
const KEY = Buffer.alloc(32, 7).toString('base64');
const env = { DB: { prepare: mk }, ENCRYPTION_KEY: KEY };
db.prepare("INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')").run();
const enc = await c.encryptToken('123456789:' + 'A'.repeat(35), KEY);
db.prepare("INSERT INTO notifier_bots (user_id, token_enc, chat_id, bot_name, hook_secret) VALUES ('u1', ?, '555', 'b', ?)").run(enc, 'f'.repeat(32));

// the networks, faked
const NOW = Math.floor(Date.parse('2026-12-11T12:00:00Z') / 1000);
const recent = '2026-12-10T10:00:00Z';
let replies = [{ post: { uri: 'at://did:x/app.bsky.feed.post/r1', author: { handle: 'bob.bsky.social' }, record: { text: 'Nice! Does it do threads?' } } }];
const sent = [];
let ghComments = [{ id: 1, user: { login: 'zed' }, body: 'before you came' }, { id: 2, user: { login: 'anna' }, body: 'I built Vane for this' }, { id: 3, user: { login: 'zed' }, body: 'Cool, thanks', html_url: 'https://github.com/o/r/issues/1#issuecomment-3' }];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const J = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.includes('api.telegram.org')) { sent.push(JSON.parse(init.body)); return J({ ok: true, result: {} }); }
  if (u.includes('getAuthorFeed')) return J({ feed: [{ post: { uri: 'at://did:me/app.bsky.feed.post/p1', author: { handle: 'anna.bsky.social' }, replyCount: replies.length, indexedAt: recent, record: { text: 'Shipped link click counts today' } } }] });
  if (u.includes('getPostThread')) return J({ thread: { replies } });
  if (u.includes('/accounts/lookup')) return J({ id: '9' });
  if (u.includes('/accounts/9/statuses')) return J([{ id: '100', created_at: recent, replies_count: 1, content: '<p>My toot</p>' }]);
  if (u.includes('/statuses/100/context')) return J({ descendants: [{ uri: 'https://m.s/u/1', url: 'https://m.s/@c/1', in_reply_to_id: '100', content: '<p>Love it &amp; more</p>', account: { id: '7', acct: 'carl' } }, { uri: 'https://m.s/u/2', in_reply_to_id: '100', content: 'me', account: { id: '9', acct: 'anna' } }] });
  if (u.includes('hacker-news.firebaseio.com/v0/user/')) return J({ submitted: [500] });
  if (u.endsWith('/item/500.json')) return J({ time: NOW - 3600, kids: [501], text: 'my comment' });
  if (u.endsWith('/item/501.json')) return J({ by: 'dang', text: 'Good point' });
  if (u.includes('api.github.com/search/issues')) return J({ items: [{ title: 'Add Bluesky support', html_url: 'https://github.com/o/r/issues/1', comments_url: 'https://api.github.com/repos/o/r/issues/1/comments', comments: 3, user: { login: 'someone' } }] });
  if (u.includes('/repos/o/r/issues/1/comments')) return J(ghComments);
  return new Response('nf', { status: 404 });
};

console.log('\nParsing /watch');
check('a Bluesky handle, also from a profile link', w.parseWatch('bsky', 'https://bsky.app/profile/Anna.bsky.social').handle === 'anna.bsky.social');
check('a Mastodon account in both forms', w.parseWatch('mastodon', '@anna@Mastodon.Social').handle === 'anna@mastodon.social' && w.parseWatch('masto', 'mastodon.social/@anna').handle === 'anna@mastodon.social');
check('HN and dev.to names', w.parseWatch('hn', 'pg').handle === 'pg' && w.parseWatch('dev.to', 'dev.to/anna').handle === 'anna');
check('bad input is refused with a hint', w.parseWatch('tiktok', 'x').ok === false && w.parseWatch('mastodon', 'anna').ok === false);

console.log('\nWatching');
check('accounts are added and listed', (await w.addWatch(env, 'u1', 'bluesky', 'anna.bsky.social')) === 'ok' && (await w.addWatch(env, 'u1', 'mastodon', 'anna@m.s')) === 'ok' && (await w.addWatch(env, 'u1', 'hn', 'anna')) === 'ok' && (await w.listWatches(env, 'u1')).length === 3);
await w.runReplyWatch(env, NOW);
check('the first check only remembers what is there: nothing is sent', sent.length === 0 && db.prepare('SELECT COUNT(*) AS n FROM reply_seen').get().n === 3);
replies = [...replies, { post: { uri: 'at://did:x/app.bsky.feed.post/r2', author: { handle: 'dee.bsky.social' }, record: { text: 'Where do I sign up?' } } }];
await w.runReplyWatch(env, NOW + 300);
check('within 9 minutes the same watches are not read again', sent.length === 0);
await w.runReplyWatch(env, NOW + 600);
check('a new reply arrives as one message with an Open button', sent.length === 1 && sent[0].text.includes('dee.bsky.social') && sent[0].text.includes('Where do I sign up?') && sent[0].reply_markup.inline_keyboard[0][0].url === 'https://bsky.app/profile/dee.bsky.social/post/r2');
await w.runReplyWatch(env, NOW + 1200);
check('an already reported reply is not sent twice', sent.length === 1);
check('own replies are never reported (Mastodon)', !db.prepare("SELECT key FROM reply_seen WHERE key = 'masto:https://m.s/u/2'").get());
check('removing a watch works', (await w.removeWatch(env, 'u1', 'hn', 'anna')) && (await w.listWatches(env, 'u1')).length === 2);
check('a database without the tables does not break the cron', (await w.runReplyWatch({ DB: { prepare: () => { throw new Error('no such table'); } } })) === 0);

console.log('\nGitHub');
check('a GitHub name parses', w.parseWatch('gh', 'https://github.com/Anna-1').handle === 'Anna-1' && w.parseWatch('github', 'bad name!').ok === false);
await w.addWatch(env, 'u1', 'github', 'anna');
await w.runReplyWatch(env, NOW + 3000);
const before = sent.length;
ghComments = [...ghComments, { id: 4, user: { login: 'yan' }, body: 'Does it schedule?', html_url: 'https://github.com/o/r/issues/1#issuecomment-4' }, { id: 5, user: { login: 'bot', type: 'Bot' }, body: 'stale' }];
await w.runReplyWatch(env, NOW + 3000 + 1200);
check('a GitHub watch is not read again within 30 minutes', sent.length === before);
await w.runReplyWatch(env, NOW + 3000 + 1800);
check('a new comment after yours arrives; bots and comments from before you joined do not', sent.length === before + 1 && sent.at(-1).text.includes('Does it schedule?') && !db.prepare("SELECT 1 FROM reply_seen WHERE key = 'gh:1'").get() && !db.prepare("SELECT 1 FROM reply_seen WHERE key = 'gh:5'").get());

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { for (const f of failed) console.log(` FAILED: ${f}`); process.exit(1); }
