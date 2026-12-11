#!/usr/bin/env node
/**
 * Reporting a person from the feed: POST /api/feed/report-user on the REAL code and schema.sql (in-memory SQLite); the row is the one the site's /report page writes.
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
  `export * as ru from '${root}/functions/api/feed/report-user.ts';`,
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
const rep = (env, user, body) => call(env, m.ru.onRequestPost, { method: 'POST', path: '/api/feed/report-user', body, user });
const JOE = uuid(1), ANN = uuid(2);
const n = (db) => db.prepare('SELECT COUNT(*) c FROM profile_reports').get().c;

function make() {
  const { db, env } = base();
  for (const [id, e, h] of [[JOE, 'joe', 'joe'], [ANN, 'ann', 'ann']]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${e}@example.com`);
    db.prepare("INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)").run(id, h, h);
  }
  return { db, env };
}

console.log('\nReporting a person');
{
  const { env, db } = make();
  check('a guest is told to sign in (401)', (await rep(env, null, { handle: 'ann', reason: 'spam' })).status === 401);
  check('a bad reason is refused', (await rep(env, JOE, { handle: 'ann', reason: 'nonsense' })).status === 400 && (await rep(env, JOE, { handle: 'ann' })).status === 400);
  check('a bad or unknown handle is refused', (await rep(env, JOE, { handle: '!!', reason: 'spam' })).status === 400 && (await rep(env, JOE, { handle: 'nobody', reason: 'spam' })).status === 404);
  check('your own page cannot be reported', (await rep(env, JOE, { handle: 'joe', reason: 'spam' })).status === 400);
  check('nothing was saved by the refusals', n(db) === 0);
  const r = await rep(env, JOE, { handle: '@Ann', reason: 'impersonation', details: '  pretends to be me  ' });
  const row = db.prepare('SELECT profile_user_id u, reason, details, status FROM profile_reports').get();
  check('a report is saved for the admin, open, with the details trimmed', r.status === 200 && row.u === ANN && row.reason === 'impersonation' && row.details === 'pretends to be me' && row.status === 'open');
  check('a second report of the same page the same day saves nothing, and says ok', (await rep(env, JOE, { handle: 'ann', reason: 'spam' })).status === 200 && n(db) === 1);
  check('somebody else can report the same page', (await rep(env, ANN, { handle: 'joe', reason: 'spam' })).status === 200 && n(db) === 2);
}

console.log('\nThe page and the files');
const js = read('public/assets/feed.js'), html = read('public/feed.html'), mw = read('functions/_middleware.ts');
check('the feed host serves /api/feed (so report-user too)', /FEED_API = \[[^\]]*'\/api\/feed'/.test(mw));
check('the flag on an author page opens the dialog and sends to the feed route (the site link stays for no scripts)', /getElementById\('aReport'\)\.addEventListener\('click'[^\n]*reportThing\('user'/.test(js) && /'\/api\/feed\/report-user'/.test(js) && /\/report\?h=/.test(js));
check('a guest is asked to log in first', /reportu:/.test(js));
check('the reasons are the ones of the site report (REPORT_REASONS)', ['spam', 'offensive', 'impersonation', 'illegal', 'other'].every((k) => new RegExp(`\\['${k}'`).test(js.slice(js.indexOf('USER_REASONS')))) && /impersonation: /.test(read('functions/api/lib/applications.ts')));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
