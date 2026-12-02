#!/usr/bin/env node
/**
 * "Show the page publicly" on /profile: the choice is saved as given, also before any channel is connected (the page then waits for one),
 * and the page is public only with a channel. Real route, real schema.sql (in-memory SQLite).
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
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
  `export * as api from '${root}/functions/api/profile/index.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { profiles, api, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync('schema.sql', 'utf8'));
const mk = (sql) => ({
  args: [],
  bind(...a) { const c = mk(sql); c.args = a; return c; },
  async first() { return db.prepare(sql).get(...this.args) ?? null; },
  async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...this.args) }; },
});
db.exec(`INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')`);
const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk } };

async function call(handler, method, body) {
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), 'u1');
  const req = new Request('https://vaneapp.dev/api/profile', {
    method,
    headers: { 'content-type': 'application/json', cookie: `vane_session=${t}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const put = (enabled) => call(api.onRequestPut, 'PUT', { handle: 'artem', name: 'Artem', bio: '', links: [], enabled });
const stored = () => db.prepare('SELECT enabled FROM profiles WHERE user_id = ?1').get('u1')?.enabled;
const publishable = async () => profiles.isPublishable(env, db.prepare('SELECT * FROM profiles WHERE user_id = ?1').get('u1'));

console.log('\nBefore the first channel');
{
  const r = await put(true);
  check('a new profile created as public is saved as public (it used to come back hidden)', r.status === 200 && r.data.profile.enabled === true && stored() === 1, JSON.stringify(r.data));
  check('the page still waits: not public without a channel', (await publishable()) === false);
  check('and the editor is told so (no channel)', r.data.hasChannel === false);
  const off = await put(false);
  check('switching it off is saved too', off.data.profile.enabled === false && stored() === 0);
  const on = await put(true);
  check('and on again: the switch stays on after Save', on.data.profile.enabled === true && stored() === 1);
}

console.log('\nWith a channel');
{
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c1', 'u1', 'telegram', '@a', 'x')`).run();
  check('the page goes public by itself as soon as a channel is connected', (await publishable()) === true);
  const g = await call(api.onRequestGet, 'GET');
  check('GET reports it as on, with a link', g.data.profile.enabled === true && /\/@artem$/.test(g.data.profile.publicUrl) && g.data.hasChannel === true);
  const off = await put(false);
  check('switching it off hides the page again', off.data.profile.enabled === false && (await publishable()) === false);
  db.prepare(`UPDATE channels SET is_active = 0`).run();
  await put(true);
  check('every channel switched off: the choice is kept, the page is not public', stored() === 1 && (await publishable()) === false);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
