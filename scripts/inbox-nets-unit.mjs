#!/usr/bin/env node
/** Inbox on Threads, Instagram, Facebook, Reddit, Dev.to and Hashnode: reading the comments, answering, the "reconnect" message, one broken item.   npm run test:unit */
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
const env = { DB: { prepare: mk }, ENCRYPTION_KEY: KEY, REDDIT_CLIENT_ID: 'id', REDDIT_CLIENT_SECRET: 'sec' };
db.prepare("INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')").run();
const enc = (o) => c.encryptToken(JSON.stringify(o), KEY);
const add = async (id, type, name, o) => db.prepare('INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, ?, ?, ?, ?)').run(id, 'u1', type, name, await enc(o));
await add('th', 'threads', 'anna', { type: 'threads', userId: '1001', username: 'anna', accessToken: 'tt', expiresAt: 9e9 });
await add('ig', 'instagram', 'anna', { type: 'instagram', userId: '2002', username: 'anna', accessToken: 'it', expiresAt: 9e9 });
await add('fb', 'facebook', 'Anna Page', { type: 'facebook', pageId: '30303', pageName: 'Anna Page', accessToken: 'ft' });
await add('rd', 'reddit', 'r/test', { type: 'reddit', username: 'anna', subreddit: 'test', accessToken: 'rt', refreshToken: 'rr', expiresAt: 9e9 });
await add('dt', 'devto', 'anna', { apiKey: 'A'.repeat(24), userId: 5, username: 'anna' });
await add('hn', 'hashnode', 'anna.hashnode.dev', { apiKey: 'B'.repeat(36), publicationId: 'a'.repeat(24), host: 'anna.hashnode.dev', username: 'anna' });

const recent = new Date(Date.now() - 3600e3).toISOString();
const posts = [];
let igDenied = false, badFb = false, answeredMode = false;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url), J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  posts.push({ u, m: init.method ?? 'GET', body: init.body ? String(init.body) : '' });
  if (u.includes('graph.threads.net') && u.includes('/me/threads')) return J({ data: [{ id: 'T1', text: 'My thread' }] });
  if (u.includes('graph.threads.net') && u.includes('/T1/replies')) return J({ data: [{ id: 'R1', text: 'Nice one', username: 'bob', timestamp: recent, permalink: 'https://threads.net/@bob/post/R1' }, { id: 'R2', text: 'self', username: 'anna', timestamp: recent }] });
  if (u.endsWith('/1001/threads') && init.method === 'POST') return J({ id: 'C1' });
  if (u.endsWith('/1001/threads_publish')) return J({ id: 'P1' });
  if (u.includes('graph.threads.net/v1.0/P1')) return J({ permalink: 'https://threads.net/@anna/post/P1' });
  if (u.includes('graph.instagram.com') && u.includes('/2002/media')) return igDenied ? J({ error: { message: 'x', code: 10 } }, 400) : J({ data: [{ id: 'M1', caption: 'A reel', permalink: 'https://instagram.com/p/M1' }] });
  if (u.includes('/M1/comments')) return J({ data: [{ id: 'K1', text: 'Love it', username: 'cara', timestamp: recent }] });
  if (u.includes('/K1/replies') && init.method === 'POST') return J({ id: 'K2' });
  if (u.includes('graph.facebook.com') && u.includes('/30303/posts')) return J({ data: [{ id: '30303_1', message: 'Page post ' + 'x'.repeat(90000), permalink_url: 'https://fb.com/p/1', comments: { data: [{ id: 'F1', message: 'Great', created_time: '2026-12-12T07:00:00+0000', from: { id: '9', name: 'Dan' } }, { id: 'F2', message: 'ours', created_time: recent, from: { id: '30303', name: 'Anna Page' } }, badFb ? { id: 'F3', message: 'odd', created_time: 'not a date', from: { id: '8', name: 'Eve' } } : null].filter(Boolean) } }] });
  if (u.includes('/F1/comments') && init.method === 'POST') return J({ id: 'F9' });
  if (u.includes('oauth.reddit.com/user/anna/submitted')) return J({ data: { children: [{ data: { id: 'abc', title: 'Reddit post', num_comments: 2 } }] } });
  if (u.includes('oauth.reddit.com/comments/abc')) return J([{}, { data: { children: [{ data: { name: 't1_x1', author: 'fred', body: 'Why?', permalink: '/r/test/comments/abc/_/x1/', created_utc: Math.floor(Date.now() / 1000) - 600 } }, { data: { name: 't1_x2', author: 'anna', body: 'mine', permalink: '/r/test/x2' } }, ...(answeredMode ? [{ data: { name: 't1_x3', author: 'gus', body: 'Already answered', permalink: '/r/test/x3', created_utc: Math.floor(Date.now() / 1000) - 300, replies: { data: { children: [{ data: { author: 'anna' } }] } } } }] : [])] } }]);
  if (u.includes('oauth.reddit.com/api/comment')) return J({ json: { errors: [], data: { things: [{ data: { permalink: '/r/test/comments/abc/_/new/' } }] } } });
  if (u.includes('dev.to/api/articles/me/published')) return J([{ id: 77, title: 'My article', url: 'https://dev.to/anna/my-article', comments_count: 2 }]);
  if (u.includes('dev.to/api/comments?a_id=77')) return J([{ id_code: 'dc1', body_html: '<p>Great <b>post</b></p>', created_at: recent, user: { username: 'gina', name: 'Gina' }, children: [{ id_code: 'dc2', body_html: '<p>thanks</p>', created_at: recent, user: { username: 'anna' }, children: [] }] }]);
  if (u.includes('gql.hashnode.com')) {
    const b = JSON.parse(init.body);
    if (b.query.includes('addReply')) return J({ data: { addReply: { reply: { id: 'rr' } } } });
    return J({ data: { publication: { posts: { edges: [{ node: { id: 'p', title: 'Blog post', url: 'https://anna.hashnode.dev/p', comments: { edges: [{ node: { id: 'hc1', dateAdded: recent, content: { markdown: 'Helpful' }, author: { username: 'hal', name: 'Hal', profilePicture: '' } } }] } } }] } } } });
  }
  return new Response('nf', { status: 404 });
};

console.log('\nReading the comments');
await ib.markOpened(env, 'u1');
const s = await ib.syncUser(env, 'u1', false);
const items = await ib.listInbox(env, 'u1', 'all');
const of = (n) => items.filter((i) => i.network === n);
check('every network is read and none reports an error', s.channels.length === 6 && s.channels.every((x) => !x.error));
check('Threads: a comment lands with its post, your own reply does not', of('threads').length === 1 && of('threads')[0].author === '@bob' && of('threads')[0].onText === 'My thread' && of('threads')[0].canReply);
check('Instagram: the comment under a post', of('instagram').length === 1 && of('instagram')[0].author === '@cara' && of('instagram')[0].onText === 'A reel');
check('Facebook: the comment lands, the Page\'s own does not, the +0000 time is read', of('facebook').length === 1 && of('facebook')[0].author === 'Dan' && of('facebook')[0].createdAt === Math.floor(Date.parse('2026-12-12T07:00:00Z') / 1000));
check('Reddit: a comment under your post, not yours', of('reddit').length === 1 && of('reddit')[0].author === 'u/fred' && of('reddit')[0].url === 'https://www.reddit.com/r/test/comments/abc/_/x1/');
check('Dev.to: read, answers to yourself skipped, HTML removed, read-only', of('devto').length === 1 && of('devto')[0].text === 'Great post' && !of('devto')[0].canReply);
check('Hashnode: the comment under the blog post', of('hashnode').length === 1 && of('hashnode')[0].author === '@hal' && of('hashnode')[0].canReply);
check('an answer bigger than 64 KB is still read (a long list of posts)', of('facebook')[0].onText.startsWith('Page post'));
check('no sign-in appears in a stored item or a log line', !JSON.stringify(items).includes('"tt"') && !items.some((i) => /Bearer|api-key/.test(JSON.stringify(i))));

console.log('\nAnswering');
const sent = async (net, text = 'Thanks!') => ib.reply(env, 'u1', of(net)[0].id, text);
const rt = await sent('threads'); check('Threads: makes a reply post, then publishes it', rt.ok && rt.url.includes('P1') && posts.some((p) => p.u.endsWith('/1001/threads') && p.body.includes('reply_to_id=R1') && p.body.includes('media_type=TEXT')) && posts.some((p) => p.u.endsWith('/threads_publish')));
const ri = await sent('instagram'); check('Instagram: answers the comment', ri.ok && posts.some((p) => p.u.includes('/K1/replies') && p.body.includes('message=Thanks')));
const rf = await sent('facebook'); check('Facebook: answers the comment', rf.ok && posts.some((p) => p.u.includes('/F1/comments') && p.m === 'POST'));
const rr = await sent('reddit'); check('Reddit: answers with the comment name', rr.ok && rr.url.endsWith('/new/') && posts.some((p) => p.u.includes('/api/comment') && p.body.includes('thing_id=t1_x1')));
const rh = await sent('hashnode'); check('Hashnode: answers the comment', rh.ok && posts.some((p) => p.u.includes('gql.hashnode.com') && p.body.includes('hc1')));
const rd = await sent('devto'); check('Dev.to: cannot be answered from here and says so', !rd.ok && rd.status === 409 && /own site/.test(rd.error));
check('answered items are done with the reply kept (and the Dev.to comment you answered on the site is done too)', (await ib.listInbox(env, 'u1', 'done')).length === 6);
const tl = await ib.reply(env, 'u1', of('threads')[0].id, 'x'.repeat(501)); check('over the network limit is refused', !tl.ok && /Threads/.test(tl.error));

console.log('\nAlready answered on the network');
answeredMode = true;
db.prepare('UPDATE inbox_sync SET synced_at = 0').run();
await ib.syncUser(env, 'u1', true);
const x3 = (await ib.listInbox(env, 'u1', 'all')).find((i) => i.text === 'Already answered');
check('a comment you answered in the network\'s own app arrives as done, not open', !!x3 && x3.status === 'done' && !!x3.repliedAt);
const pre = await ib.storeItems(env, 'u1', 'th', 'threads', [{ key: 'old1', replyRef: '', kind: 'reply', author: 'a', authorName: '', avatar: '', text: 't', url: '', onText: '', createdAt: 1 }]);
const again = await ib.storeItems(env, 'u1', 'th', 'threads', [{ key: 'old1', replyRef: '', kind: 'reply', author: 'a', authorName: '', avatar: '', text: 't', url: '', onText: '', createdAt: 1, answered: true }, { key: 'old2', replyRef: '', kind: 'reply', author: 'a', authorName: '', avatar: '', text: 't', url: '', onText: '', createdAt: 1, answered: true }]);
check('one that was open turns done when you answered it later, and an answered one is never "new" (so no bot ping)', pre.length === 1 && again.length === 0 && (await ib.listInbox(env, 'u1', 'done')).some((i) => i.id === pre[0]));

console.log('\nWhen it does not work');
igDenied = true; badFb = true;
db.prepare('UPDATE inbox_sync SET synced_at = 0').run();
const s2 = await ib.syncUser(env, 'u1', false);
const ig = s2.channels.find((x) => x.type === 'instagram');
check('a network that has not allowed reading says to reconnect', /Reconnect the channel/.test(ig.error));
check('one broken item does not hide the others', !s2.channels.find((x) => x.type === 'facebook').error && of('facebook').length >= 1);
const bad = await ib.storeItems(env, 'u1', 'th', 'threads', [{ key: 'k1', replyRef: '', kind: 'reply', author: 'a', authorName: '', avatar: '', text: 't', url: '', onText: '', createdAt: NaN }]);
check('an item with no time is kept with the current one', bad.length === 1);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
