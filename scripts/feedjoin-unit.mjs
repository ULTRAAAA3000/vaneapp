#!/usr/bin/env node
/**
 * Joining the feed with no network connected: POST /api/feed/join on the REAL code and schema.sql (in-memory SQLite). The person gets a live
 * profile and the Vane channel, shows up in the feed, can post and be followed; people without it still do not (the old rule is unchanged).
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
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
  `export * as join from '${root}/functions/api/feed/join.ts';`,
  `export * as follows from '${root}/functions/api/follows/index.ts';`,
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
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
const NEW = uuid(1), OLD = uuid(2), WAIT = uuid(3);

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
  for (const [id, e] of [[NEW, 'new'], [OLD, 'old'], [WAIT, 'wait']]) db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${e}@example.com`);
  // OLD: a regular author with a connected network and a post; WAIT: has a profile switched on but no network (the old "waiting for a channel")
  db.prepare("INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, 'old', 'Old', 1)").run(OLD);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', '@old', '{}', 1)").run(uuid(10), OLD);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)").run(uuid(11), OLD);
  db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, 'g1', ?, ?, 'post by old', 1, 'sent', 1)").run(uuid(20), OLD, uuid(10));
  db.prepare("INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, 'wait', 'Wait', 1)").run(WAIT);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', '@wait', '{}', 1)").run(uuid(12), WAIT);
  db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, 'g2', ?, ?, 'post by wait', 2, 'sent', 2)").run(uuid(21), WAIT, uuid(12));
  return { db, env };
}

const HEAD = { 'content-type': 'application/json', origin: 'https://feed.vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
async function call(env, handler, { method = 'GET', path, body, user, ip } = {}) {
  const h = { ...HEAD, ...(ip ? { 'cf-connecting-ip': ip } : {}) };
  if (user) h.cookie = `vane_session=${await m.session.createSession(env, new Request('https://feed.vaneapp.dev/'), user)}`;
  const res = await handler({ request: new Request(`https://feed.vaneapp.dev${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const state = (env, user) => call(env, m.join.onRequestGet, { path: '/api/feed/join', user });
const doJoin = (env, user, body, ip) => call(env, m.join.onRequestPost, { method: 'POST', path: '/api/feed/join', body, user, ip });
const authors = async (env, user) => ((await call(env, m.feed.onRequestGet, { path: '/api/feed', user })).body.posts || []).map((p) => p.content);
const count = (db, sql, ...a) => db.prepare(sql).get(...a).c;

console.log('\nBefore joining');
{
  const { env, db } = make();
  check('a guest is told to sign in (401)', (await state(env, null)).status === 401 && (await doJoin(env, null, { handle: 'newbie', terms: true })).status === 401);
  const s = await state(env, NEW);
  check('somebody with no profile is asked to join', s.body.needed === true && s.body.handle === null);
  check('somebody with a network connected is not', (await state(env, OLD)).body.needed === false);
  check('somebody whose profile only waits for a network is asked, with their handle', (await state(env, WAIT)).body.needed === true && (await state(env, WAIT)).body.handle === 'wait');
  check('nobody without a network is in the feed (the old rule)', JSON.stringify(await authors(env, null)) === '["post by old"]');
  check('the person who waits is not live: nobody can follow them', (await call(env, m.follows.onRequestGet, { path: '/api/follows?handle=wait', user: OLD })).status === 404);
}

console.log('\nJoining');
{
  const { env, db } = make();
  check('the Terms must be accepted', (await doJoin(env, NEW, { handle: 'newbie', name: 'New', terms: false })).body.code === 'terms');
  check('a bad handle is refused', (await doJoin(env, NEW, { handle: 'a', name: 'x', terms: true })).body.code === 'bad_handle' && (await doJoin(env, NEW, { handle: 'admin', terms: true })).body.code === 'bad_handle');
  check('a taken handle is refused (409)', (await doJoin(env, NEW, { handle: 'OLD', name: 'x', terms: true })).status === 409);
  check('nothing was created by the refusals', count(db, 'SELECT COUNT(*) c FROM feed_accounts') === 0 && count(db, 'SELECT COUNT(*) c FROM profiles WHERE user_id = ?', NEW) === 0);
  const ok = await doJoin(env, NEW, { handle: '@Newbie'.slice(1), name: ' New Person ', terms: true });
  check('joining works', ok.status === 200 && ok.body.handle === 'newbie');
  const p = db.prepare('SELECT handle, name, enabled FROM profiles WHERE user_id = ?').get(NEW);
  check('the profile is on, with the name trimmed', p.enabled === 1 && p.name === 'New Person' && p.handle === 'newbie');
  check('the Terms acceptance is recorded', count(db, 'SELECT COUNT(*) c FROM feed_accounts WHERE user_id = ? AND terms_at > 0', NEW) === 1);
  check('the Vane channel exists and is active (so they can post)', count(db, "SELECT COUNT(*) c FROM channels WHERE user_id = ? AND type = 'vane' AND is_active = 1", NEW) === 1);
  check('their page asks search engines not to list it until they choose otherwise', db.prepare('SELECT show_in_search s FROM profile_feed_prefs WHERE user_id = ?').get(NEW)?.s === 0);
  check('they are not asked again', (await state(env, NEW)).body.needed === false);
  check('and they can be followed like anybody (live without a network)', (await call(env, m.follows.onRequestGet, { path: '/api/follows?handle=newbie', user: OLD })).status === 200);
  db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, 'g3', ?, (SELECT id FROM channels WHERE user_id = ? AND type = 'vane'), 'post by newbie', 3, 'sent', 3)").run(uuid(22), NEW, NEW);
  check('their post is in the feed, next to the others', JSON.stringify(await authors(env, null)) === '["post by newbie","post by old"]');
  check('joining twice changes nothing and is not an error', (await doJoin(env, NEW, { handle: 'other', name: 'Y', terms: true })).body.handle === 'newbie' && count(db, 'SELECT COUNT(*) c FROM feed_accounts') === 1);
}

console.log('\nSomebody who already has a profile');
{
  const { env, db } = make();
  const r = await doJoin(env, WAIT, { handle: 'ignored', name: 'ignored', terms: true });
  check('keeps their handle and name, and goes live', r.body.handle === 'wait' && db.prepare('SELECT name FROM profiles WHERE user_id = ?').get(WAIT).name === 'Wait' && (await authors(env, null)).includes('post by wait'));
}

console.log('\nLimits and the old database');
{
  const { env } = make();
  let last;
  for (let i = 0; i < 11; i++) last = await doJoin(env, NEW, { handle: `try${i}x`, terms: false });
  check('a person gets 10 tries an hour, then 429', last.status === 429);
  const { env: e2 } = make();
  let ipLast;
  for (let i = 0; i < 31; i++) { const u = uuid(500 + i); e2.DB.prepare('INSERT INTO users (id, email) VALUES (?, ?)').bind(u, `u${i}@example.com`).run(); ipLast = await doJoin(e2, u, { handle: 'x', terms: false }, '198.51.100.7'); }
  check('and an address 30, so a script cannot open accounts in a row', ipLast.status === 429);
  const { env: e3, db: d3 } = make();
  d3.prepare('DROP TABLE feed_accounts').run();
  check('without the table, "needed" still answers and joining says what to run (503)', (await state(e3, NEW)).status === 200 && (await doJoin(e3, NEW, { handle: 'newbie', name: 'N', terms: true })).status === 503);
}

console.log('\nThe page and the files');
const js = read('public/assets/feed.js'), html = read('public/feed.html'), mw = read('functions/_middleware.ts');
check('the feed host serves /api/feed (so /api/feed/join too)', /FEED_API = \[[^\]]*'\/api\/feed'/.test(mw));
check('after sign-in the feed asks, and shows the join step only when needed', /checkJoin\(\)/.test(js) && /r\.data\.needed\) openJoin/.test(js));
check('the join step needs the Terms box before the button works, and links Terms and Privacy', /go\.disabled = !\(c\.checked &&/.test(js) && /\/terms" target="_blank"/.test(js) && /\/privacy" target="_blank"/.test(js));
check('"Not now" is remembered for the visit, a follow without a profile opens the step', /vane\.joinskip/.test(js) && /code === 'profile_required'\) \{ openJoin\(''\)/.test(js));
check('the migration, the schema, the checker and the npm script agree', /feed_accounts/.test(read('migrations/0030-feed-accounts.sql')) && /feed_accounts/.test(read('schema.sql')) && /0030-feed-accounts/.test(read('scripts/db-check.sql')) && /db:migrate:feed-accounts/.test(read('package.json')));
check('the sitemap still lists only profiles with a real network (no thin pages in search)', !/feed_accounts/.test(read('functions/sitemap-profiles.xml.ts')));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
