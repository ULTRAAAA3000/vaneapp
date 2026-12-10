#!/usr/bin/env node
/**
 * The Following tab and the Follow button of the feed: GET /api/feed?tab=following on the REAL code and schema.sql (in-memory SQLite), the feed host
 * serving /api/follows, and the page and script agreeing with each other.   npm run test:unit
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
  `export * as follows from '${root}/functions/api/follows/index.ts';`,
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
const ANNA = uuid(1), BEN = uuid(2), CLEO = uuid(3), DAN = uuid(4);

/** anna and ben have live pages with a post each; dan has a profile but no real channel (not live); cleo is the reader who follows some of them. */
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
  for (const [id, handle, live, at] of [[ANNA, 'anna', true, t], [BEN, 'ben', true, t + 100], [CLEO, 'cleo', true, t], [DAN, 'dan', false, t + 200]]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${handle}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, handle, handle.toUpperCase());
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', ?, '{}', 1)`).run(uuid(++n), id, '@' + handle);
    const vane = uuid(n);
    if (live) db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(uuid(++n), id);
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, 'sent', ?)`).run(uuid(100 + n), 'g' + n, id, vane, `post by ${handle}`, at, at);
  }
  return { db, env };
}

const HEAD = { 'content-type': 'application/json', origin: 'https://feed.vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
async function call(env, handler, { method = 'GET', path, body, user } = {}) {
  const h = { ...HEAD };
  if (user) h.cookie = `vane_session=${await m.session.createSession(env, new Request('https://feed.vaneapp.dev/'), user)}`;
  const res = await handler({ request: new Request(`https://feed.vaneapp.dev${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers };
}
const following = (env, user, q = '') => call(env, m.feed.onRequestGet, { path: `/api/feed?tab=following${q}`, user });
const follow = (env, user, handle, on = true) => call(env, m.follows.onRequestPut, { method: 'PUT', path: '/api/follows', body: { handle, follow: on }, user });
const texts = (r) => (r.body.posts || []).map((p) => p.content);

console.log('\nThe Following tab');
{
  const { env, db } = make();
  check('a guest is told to log in (401), not shown the whole feed', (await following(env, null)).status === 401);
  const none = await following(env, CLEO);
  check('someone who follows nobody gets an empty list', none.status === 200 && texts(none).length === 0 && none.body.next === null);
  check('following works through the real API', (await follow(env, CLEO, 'anna')).status === 200 && (await follow(env, CLEO, 'ben')).status === 200);
  const mine = await following(env, CLEO);
  check('only the followed authors are in it, newest first', JSON.stringify(texts(mine)) === JSON.stringify(['post by ben', 'post by anna']), JSON.stringify(texts(mine)));
  check('the answer is private (not cached for others)', /no-store|private/.test(mine.headers.get('cache-control') || ''));
  const all = await call(env, m.feed.onRequestGet, { path: '/api/feed', user: CLEO });
  check('the All tab still shows everybody who is live', texts(all).includes('post by anna') && texts(all).includes('post by ben') && !texts(all).includes('post by dan'));
  db.prepare('INSERT INTO profile_follows (follower_id, followee_id) VALUES (?, ?)').run(CLEO, DAN);
  check('an author who is not live (no real channel) is left out even if followed', !texts(await following(env, CLEO)).includes('post by dan'));
  check('what the viewer does not follow stays out: anna sees nobody', texts(await following(env, ANNA)).length === 0);
  db.prepare("UPDATE posts SET status = 'scheduled' WHERE content = 'post by anna'").run();
  check('a post that is not sent yet is not shown', !texts(await following(env, CLEO)).includes('post by anna'));
  db.prepare("UPDATE posts SET status = 'sent' WHERE content = 'post by anna'").run();
  db.prepare('INSERT INTO profile_promos (user_id, hidden) VALUES (?, 1)').run(BEN);
  check('an author the admin hid is left out', !texts(await following(env, CLEO)).includes('post by ben'));
  db.prepare('INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)').run(ANNA, CLEO);
  check('an author who blocked the reader is left out', !texts(await following(env, CLEO)).includes('post by anna'));
  const paged1 = await (async () => { db.prepare('DELETE FROM chat_blocks').run(); db.prepare('DELETE FROM profile_promos').run(); return following(env, CLEO, '&limit=1'); })();
  check('it pages: limit 1 gives a cursor', paged1.body.posts.length === 1 && !!paged1.body.next);
  const paged2 = await following(env, CLEO, `&limit=1&before=${encodeURIComponent(paged1.body.next)}`);
  check('and the next page continues after it', paged2.body.posts.length === 1 && paged2.body.posts[0].id !== paged1.body.posts[0].id);
  db.prepare('DROP TABLE profile_follows').run();
  const missing = await following(env, CLEO);
  check('a database without the follows table answers with an empty page, not an error', missing.status === 200 && texts(missing).length === 0);
}

console.log('\nThe feed host and the page');
const mw = read('functions/_middleware.ts');
check('the feed host serves /api/follows', /FEED_API = \[[^\]]*'\/api\/follows'/.test(mw));
const html = read('public/feed.html'), js = read('public/assets/feed.js');
check('the page has the two tabs and the Follow button, hidden until the script decides', /<nav id="ftabs"[^>]*hidden>/.test(html) && /data-tab="all"/.test(html) && /data-tab="following"/.test(html) && /id="aFollow"[^>]*hidden/.test(html));
check('the tab list and the button stay hidden when [hidden] is set (their display rules would otherwise win)', /\.hfol\[hidden\],\.ftabs\[hidden\]\{display:none\}/.test(html));
check('the tabs show on the home feed only', /var HOME = TAG === null && AUTHOR === null/.test(js) && /if \(HOME\) \{\s*ftabs\.hidden = false/.test(js));
check('both the page load and the live refresh ask for the tab the person is on', (js.match(/tabQuery\(\)/g) || []).length === 2);
check('an answer that arrives after the tab changed is dropped', (js.match(/if \(gen !== GEN\) return;/g) || []).length === 2);
check('a guest pressing Following or Follow gets the log-in sheet', /ME === false\) \{ askLogin\('follow'\)/.test(js) && /follow: \{ icon: 'user'/.test(js));
check('the button follows through PUT /api/follows with the author\'s handle', /Vane\.api\('PUT', '\/api\/follows', \{ handle: FOL\.handle, follow: want \}/.test(js));
check('your own page has no Follow button', /if \(r\.data\.self\) \{ FOL\.self = true; folBtn\.hidden = true/.test(js));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
