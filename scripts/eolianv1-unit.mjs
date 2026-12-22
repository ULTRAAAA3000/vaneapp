#!/usr/bin/env node
/**
 * The key-accessible analytics and inbox endpoints that Eolian's Vane extension reads (GET /api/v1/analytics, /api/v1/inbox).
 * REAL handlers on an in-memory copy of schema.sql.   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const out = join(dir, 'm.mjs');
await build({
  stdin: { contents: "export * as analytics from './functions/api/v1/analytics.ts'; export * as inbox from './functions/api/v1/inbox.ts'; export { generateApiKey } from './functions/api/lib/apikeys.ts'; export { moduleOfPath } from './functions/api/lib/modules.ts'; export * as groups from './functions/api/v1/groups/index.ts'; export * as group from './functions/api/v1/groups/[id].ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
});
const m = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const NOW = Math.floor(Date.now() / 1000);

const db = new DatabaseSync(':memory:');
db.exec(readFileSync('schema.sql', 'utf8'));
db.exec(`INSERT INTO users (id, email, timezone) VALUES ('u1', 'one@example.com', 'UTC'), ('u2', 'two@example.com', 'UTC')`);
const wrap = (sql) => { const make = (args) => ({
  bind: (...a) => make(a),
  async first() { return db.prepare(sql).get(...args) ?? null; },
  async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...args) }; },
  _exec() { return db.prepare(sql).run(...args); },
}); return make([]); };
const env = { MODERATION_OFF: '1', ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: wrap, async batch(list) { db.exec('BEGIN'); try { for (const s of list) s._exec(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return []; } } };
const key = await m.generateApiKey('post', 'test');
db.prepare(`INSERT INTO api_keys (id, user_id, name, scope, mode, key_hash, hint) VALUES ('k1', 'u1', 'Eolian', 'post', 'test', ?, ?)`).run(key.hash, key.hint);
db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c1', 'u1', 'telegram', 'My Telegram', '{}'), ('c2', 'u2', 'telegram', 'Other', '{}')`).run();
db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, sent_at, status) VALUES ('p1', 'g1', 'u1', 'c1', 'My post', ?, ?, 'sent'), ('p2', 'g2', 'u2', 'c2', 'Not mine', ?, ?, 'sent')`).run(NOW - 3600, NOW - 3600, NOW - 3600, NOW - 3600);
db.prepare(`INSERT INTO inbox_items (id, user_id, channel_id, network, ext_key, kind, author, text, status, created_at) VALUES ('i1', 'u1', 'c1', 'mastodon', 'x1', 'reply', '@a', 'Nice one', 'open', ?), ('i2', 'u2', 'c2', 'mastodon', 'x2', 'reply', '@b', 'Not yours', 'open', ?)`).run(NOW, NOW);

const quiet = console.error; console.error = () => {};
const call = async (mod, method, path, body, auth = true, params = {}) => {
  const headers = { 'cf-connecting-ip': '203.0.113.7', ...(body ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: `Bearer ${key.secret}` } : {}) };
  const fn = mod[`onRequest${method[0] + method.slice(1).toLowerCase()}`];
  const res = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, params, waitUntil() {} });
  return { status: res.status, body: await res.json() };
};

console.log('\nAnalytics');
{
  check('needs a key', (await call(m.analytics, 'GET', '/api/v1/analytics', null, false)).status === 401);
  const r = await call(m.analytics, 'GET', '/api/v1/analytics');
  check('answers with totals for the key\'s owner only', r.status === 200 && r.body.totals.posts === 1 && r.body.recent.length === 1 && r.body.recent[0].content === 'My post', JSON.stringify(r.body).slice(0, 200));
  check('has the previous window to compare with', r.body.prev && r.body.prev.posts === 0);
  check('days is clamped to the plan window', (await call(m.analytics, 'GET', '/api/v1/analytics?days=9999')).body.days <= 30);
}

console.log('\nInbox');
{
  check('needs a key', (await call(m.inbox, 'GET', '/api/v1/inbox', null, false)).status === 401);
  const r = await call(m.inbox, 'GET', '/api/v1/inbox');
  check('lists only the owner\'s items with counts', r.status === 200 && r.body.items.length === 1 && r.body.items[0].id === 'i1' && r.body.counts.open === 1, JSON.stringify(r.body).slice(0, 200));
  const t = await call(m.inbox, 'POST', '/api/v1/inbox', { action: 'reply', id: 'i1', text: 'Thanks!' });
  check('a test key checks a reply but sends nothing', t.status === 200 && t.body.test === true && db.prepare(`SELECT status FROM inbox_items WHERE id = 'i1'`).get().status === 'open');
  const empty = await call(m.inbox, 'POST', '/api/v1/inbox', { action: 'reply', id: 'i1', text: '  ' });
  check('an empty reply is refused', empty.status === 400);
  const done = await call(m.inbox, 'PATCH', '/api/v1/inbox', { ids: ['i1', 'i2'], status: 'done' });
  check('marking done changes only own items', done.status === 200 && done.body.changed === 1 && db.prepare(`SELECT status FROM inbox_items WHERE id = 'i2'`).get().status === 'open');
  check('bad PATCH body is refused', (await call(m.inbox, 'PATCH', '/api/v1/inbox', { ids: 'x' })).status === 400);
  check('unknown action is refused', (await call(m.inbox, 'POST', '/api/v1/inbox', { action: 'nope' })).status === 400);
}

console.log('\nChannel groups');
{
  check('needs a key', (await call(m.groups, 'GET', '/api/v1/groups', null, false)).status === 401);
  check('no groups at first', (await call(m.groups, 'GET', '/api/v1/groups')).body.groups.length === 0);
  check('a group of somebody else\'s channel is refused', (await call(m.groups, 'POST', '/api/v1/groups', { name: 'X', channelIds: ['c2'] })).status === 400);
  const made = await call(m.groups, 'POST', '/api/v1/groups', { name: 'Shop', channelIds: ['c1', 'c2'] });
  check('creates a group of own channels only', made.status === 201 && made.body.group.channelIds.join() === 'c1', JSON.stringify(made.body));
  const id = made.body.group.id;
  const ch = await call(m.group, 'PUT', `/api/v1/groups/${id}`, { name: 'Blog', channelIds: ['c1'] }, true, { id });
  check('renames it', ch.status === 200 && (await call(m.groups, 'GET', '/api/v1/groups')).body.groups[0].name === 'Blog');
  const a = await call(m.analytics, 'GET', `/api/v1/analytics?group=${id}`);
  check('analytics of a group', a.status === 200 && a.body.totals.posts === 1 && a.body.channels.length === 1, JSON.stringify(a.body).slice(0, 200));
  const i = await call(m.inbox, 'GET', `/api/v1/inbox?status=all&group=${id}`);
  check('inbox of a group', i.status === 200 && i.body.items.length === 1 && i.body.counts.done === 1, JSON.stringify(i.body).slice(0, 200));
  check('an unknown group is 404', (await call(m.analytics, 'GET', '/api/v1/analytics?group=nope')).status === 404 && (await call(m.inbox, 'GET', '/api/v1/inbox?group=nope')).status === 404);
  check('deletes it', (await call(m.group, 'DELETE', `/api/v1/groups/${id}`, null, true, { id })).status === 200);
  check('a second delete is 404', (await call(m.group, 'DELETE', `/api/v1/groups/${id}`, null, true, { id })).status === 404);
}

console.log('\nModule switches');
check('the analytics module switch covers the new route', m.moduleOfPath('/api/v1/analytics') === 'analytics');
check('the inbox module switch covers the new route', m.moduleOfPath('/api/v1/inbox') === 'inbox');

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:', failed.join('; ')); process.exit(1); }
