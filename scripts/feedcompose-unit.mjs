#!/usr/bin/env node
/**
 * Writing a post from the feed: POST /api/feed/compose on the REAL code and schema.sql (in-memory SQLite): the same rules as the dashboard, one row on
 * the person's own page, now or at a time.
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
  `export * as compose from '${root}/functions/api/feed/compose.ts';`,
  `export * as upload from '${root}/functions/api/feed/upload.ts';`,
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


function base() {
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
  return { db, env };
}

const HEAD = { 'content-type': 'application/json', origin: 'https://feed.vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
async function call(env, handler, { method = 'GET', path, body, user, ip } = {}) {
  const h = { ...HEAD, ...(ip ? { 'cf-connecting-ip': ip } : {}) };
  if (user) h.cookie = `vane_session=${await m.session.createSession(env, new Request('https://feed.vaneapp.dev/'), user)}`;
  const res = await handler({ request: new Request(`https://feed.vaneapp.dev${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const compose = (env, user, body, ip) => call(env, m.compose.onRequestPost, { method: 'POST', path: '/api/feed/compose', body, user, ip });
const rows = (db) => db.prepare("SELECT p.content, p.status, p.scheduled_at s, p.media_keys mk, c.type FROM posts p JOIN channels c ON c.id = p.channel_id WHERE p.user_id = ?").all(JOE);
const JOE = uuid(1), NOPE = uuid(2);

function make() {
  const { db, env } = base();
  for (const [id, e] of [[JOE, 'joe'], [NOPE, 'nope']]) db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${e}@example.com`);
  db.prepare("INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, 'joe', 'Joe', 1)").run(JOE);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', '@joe', '{}', 1)").run(uuid(10), JOE);
  return { db, env };
}

console.log('\nWho can write');
{
  const { env, db } = make();
  check('a guest is told to sign in (401)', (await compose(env, null, { content: 'hi' })).status === 401);
  const r = await compose(env, NOPE, { content: 'hi' });
  check('somebody who has not joined the feed is sent to join (no_profile)', r.status === 400 && r.body.code === 'no_profile');
  check('nothing was saved', rows(db).length === 0);
  check('the picture upload is the dashboard\'s own handler', typeof m.upload.onRequestPost === 'function');
}

console.log('\nPosting');
{
  const { env, db } = make();
  const t0 = Math.floor(Date.now() / 1000);
  const r = await compose(env, JOE, { content: '  hello feed  ' });
  check('a post goes through (201)', r.status === 201 && r.body.ok === true, JSON.stringify(r.body));
  const [row] = rows(db);
  check('one row, on the person\'s own page, trimmed, waiting for the sender', rows(db).length === 1 && row.type === 'vane' && row.content === 'hello feed' && row.status === 'scheduled');
  check('it goes out in about a minute', row.s > t0 && row.s <= t0 + 60);
  const when = new Date(Date.now() + 3 * 86400_000).toISOString();
  const r2 = await compose(env, JOE, { content: 'later', scheduledAt: when });
  check('a time is honoured', r2.status === 201 && rows(db).some((x) => x.content === 'later' && x.s === Math.floor(Date.parse(when) / 1000)));
  check('a time in the past is refused', (await compose(env, JOE, { content: 'old', scheduledAt: new Date(Date.now() - 3600_000).toISOString() })).status === 400);
  check('a time without a timezone is refused', (await compose(env, JOE, { content: 'x', scheduledAt: '2030-01-01T10:00' })).status === 400);
  check('an empty post is refused', (await compose(env, JOE, { content: '   ' })).status === 400);
  check('a too long post is refused', (await compose(env, JOE, { content: 'a'.repeat(1001) })).status === 400);
  check('a picture that is not from our Library is refused', (await compose(env, JOE, { content: 'pic', mediaUrl: 'https://example.com/a.jpg' })).status === 400);
  check('the refusals saved nothing', rows(db).length === 2);
  check('it cannot be aimed at another channel', rows(db).every((x) => x.type === 'vane'));
}

console.log('\nSwitched off page');
{
  const { env, db } = make();
  db.prepare('UPDATE profiles SET enabled = 0 WHERE user_id = ?').run(JOE);
  check('a page that is switched off takes no posts', (await compose(env, JOE, { content: 'hi' })).body.code === 'no_profile');
}

console.log('\nLimits');
{
  const { env, db } = make();
  let last;
  for (let i = 0; i < 31; i++) last = await compose(env, JOE, { content: `p${i}` });
  check('30 posts an hour, then 429', last.status === 429 && rows(db).length === 30, `${last.status} ${rows(db).length}`);
}

console.log('\nThe page and the files');
const js = read('public/assets/feed.js'), html = read('public/feed.html'), mw = read('functions/_middleware.ts');
check('the feed host serves /api/feed (so compose and upload too)', /FEED_API = \[[^\]]*'\/api\/feed'/.test(mw));
check('the button shows only to signed-in people and opens the composer', /\$\('wBtn'\)\.hidden = false/.test(js) && /\$\('wBtn'\)\.addEventListener\('click', openCompose\)/.test(js) && /id="wBtn"/.test(html));
check('the composer posts to the feed routes only', /'\/api\/feed\/compose'/.test(js) && /'\/api\/feed\/upload'/.test(js) && !/\/api\/posts/.test(js.slice(js.indexOf('function openCompose'))));
check('a person who has not joined is sent to the join step', /code === 'no_profile'\) \{ dlg\.close\(\); openJoin/.test(js));
check('the upload helper takes the path (the dashboard keeps its own)', /Vane\.uploadFile = function \(file, onProgress, path\)/.test(read('public/assets/vane.js')));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
