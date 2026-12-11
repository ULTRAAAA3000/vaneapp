#!/usr/bin/env node
/** Brand rules: warn, never block.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as wsApi from '${root}/functions/api/cowork/workspace.ts';`,
  `export * as invApi from '${root}/functions/api/cowork/invites.ts';`,
  `export * as itemApi from '${root}/functions/api/cowork/items.ts';`,
  `export * as brandApi from '${root}/functions/api/cowork/brand.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, brandApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const CH = '11111111-1111-4111-8111-111111111111';
async function world() {
  settings.invalidateSettings();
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
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } } };
  const cookie = {};
  for (let i = 1; i <= 5; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`u${i}`, `user${i}@example.com`);
    db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'cowork', 'active', ?, 'manual')").run(`u${i}`, Math.floor(Date.now() / 1000) + 30 * 86400);   // creating a workspace needs the Cowork plan (scripts/cowork-launch-unit.mjs covers that)
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@owner_chan', 'x')").run(CH);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('22222222-2222-4222-8222-222222222222', 'u5', 'telegram', '@stranger', 'secret-token')").run();
  const call = async (fn, who, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  await call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  for (const [u, role] of [['u2', 'editor'], ['u3', 'viewer'], ['u4', 'editor']]) {
    const r = await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: `user${u.slice(1)}@example.com`, role });
    await call(invApi.onRequestPost, u, '/api/cowork/invites', 'POST', { accept: r.body.link.split('/').pop() });
  }
  return { db, env, call };
}
const soon = () => Math.floor(Date.now() / 1000) + 3 * 86400;
const draft = (extra = {}) => ({ content: 'Autumn menu is live', channelIds: [CH], scheduledAt: soon(), ...extra });




console.log('\nBrand rules');
{
  const { db, call } = await world();
  const set = (who, b) => call(brandApi.onRequestPatch, who, '/api/cowork/brand', 'PATCH', b);
  const chk = (who, text) => call(brandApi.onRequestPost, who, '/api/cowork/brand', 'POST', { text });
  check('only the owner sets the rules (403 for an editor)', (await set('u2', { tone: 'warm' })).status === 403);
  const r = await set('u1', { tone: 'Warm, short, no jargon', banned: 'cheap, Best Ever\nfree money', requiredTags: 'brewco, #coffee' });
  check('the owner sets them; text lists are split and hashtags get a #', r.status === 200 && r.body.brand.banned.length === 3 && r.body.brand.requiredTags.join(',') === '#brewco,#coffee');
  check('everybody reads them', (await call(brandApi.onRequestGet, 'u3', '/api/cowork/brand')).body.brand.tone === 'Warm, short, no jargon');
  const issues = (await chk('u2', 'Our CHEAP coffee, best ever! #coffee')).body.issues;
  check('a banned word is found whatever its case, and a missing hashtag is named', issues.some((i) => i.type === 'banned' && i.word === 'cheap') && issues.some((i) => i.type === 'banned' && i.word === 'Best Ever') && issues.some((i) => i.type === 'missing_tag' && i.tag === '#brewco') && !issues.some((i) => i.tag === '#coffee'));
  check('a word is not found inside another word', (await chk('u2', 'A cheapskate story #brewco #coffee')).body.issues.length === 0);
  check('a clean post has no issues; a viewer can check too', (await chk('u3', 'Fresh beans today #brewco #coffee')).body.issues.length === 0);
  check('a hashtag is not matched as a part of a longer one', (await chk('u2', 'Hello #brewcoffee #coffee')).body.issues.some((i) => i.tag === '#brewco'));
  check('too many words, a long tone or a hashtag with a space are refused', (await set('u1', { banned: Array.from({ length: 41 }, (_, i) => `w${i}`) })).status === 400 && (await set('u1', { tone: 'x'.repeat(401) })).status === 400 && (await set('u1', { requiredTags: ['two words'] })).status === 400);
  check('the rules never block a post (a post that breaks them is still saved)', (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ content: 'cheap cheap cheap' }))).status === 201);
  check('clearing the rules works', (await set('u1', { tone: '', banned: [], requiredTags: [] })).status === 200 && (await chk('u2', 'cheap')).body.issues.length === 0);
  check('a stranger has no workspace (404)', (await call(brandApi.onRequestGet, 'u5', '/api/cowork/brand')).status === 404);
}
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
