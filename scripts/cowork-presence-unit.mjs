#!/usr/bin/env node
/** Live presence: who is here, pointers, who is typing, and the content fingerprint.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as mapApi from '${root}/functions/api/cowork/map.ts';`,
  `export * as wsApi from '${root}/functions/api/cowork/workspace.ts';`,
  `export * as invApi from '${root}/functions/api/cowork/invites.ts';`,
  `export * as itemApi from '${root}/functions/api/cowork/items.ts';`,
  `export * as delApi from '${root}/functions/api/auth/delete.ts';`,
  `export * as linkApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as comApi2 from '${root}/functions/api/cowork/comments.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as presApi from '${root}/functions/api/cowork/presence.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { mapApi, presApi, wsApi, invApi, itemApi, delApi, linkApi, comApi2, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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





const post = (call, who, b) => call(presApi.onRequestPost, who, '/api/cowork/presence', 'POST', b);
console.log('\nPresence');
{
  const { db, call } = await world();
  const nn = (await call(mapApi.onRequestPost, 'u2', '/api/cowork/map', 'POST', { action: 'node', label: 'N' })).body.id;
  const a = await post(call, 'u2', { view: 'map', x: 120.44, y: -60, node: nn, nx: 5, ny: 6, typing: true });
  check('a heartbeat is accepted and nobody else is here yet', a.status === 200 && a.body.peers.length === 0 && typeof a.body.rev === 'string');
  const o = await post(call, 'u1', { view: 'map', x: 1, y: 2 });
  check('the owner sees the editor with pointer, held node and typing flag', o.body.peers.length === 1 && o.body.peers[0].id === 'u2' && o.body.peers[0].x === 120 && o.body.peers[0].node === nn && o.body.peers[0].nx === 6 && o.body.peers[0].typing === true && o.body.peers[0].label === 'user2@example.com');
  const v = await post(call, 'u3', { view: 'posts', item: 'a2222222-2222-4222-8222-222222222222' });
  check('a viewer may take part and sees both', v.status === 200 && v.body.peers.length === 2);
  check('nobody sees themselves', v.body.peers.every((p) => p.id !== 'u3'));
  const s = await post(call, 'u5', { view: 'map', x: 9, y: 9 });
  check('a stranger gets no presence and leaves no trace', s.status !== 200 && db.prepare("SELECT COUNT(*) n FROM workspace_presence WHERE user_id = 'u5'").get().n === 0);
  const sg = await call(presApi.onRequestGet, 'u5', '/api/cowork/presence');
  check('a stranger cannot look either', sg.status !== 200);
  const bad = await post(call, 'u2', { view: '<script>', item: "x'; DROP TABLE users;--", x: 'far', y: 1e12, node: '' });
  const row = db.prepare("SELECT * FROM workspace_presence WHERE user_id = 'u2'").get();
  check('junk is cleaned: no markup, no coordinates out of range', bad.status === 200 && !/[<>';]/.test(row.view + row.item) && row.x === null && row.y === null);
  db.prepare("UPDATE workspace_presence SET updated_at = unixepoch() - 60 WHERE user_id = 'u2'").run();
  const g = await call(presApi.onRequestGet, 'u1', '/api/cowork/presence');
  check('somebody silent for a minute is gone', g.body.peers.every((p) => p.id !== 'u2'));
  const r1 = g.body.rev;
  await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft());
  const g2 = await call(presApi.onRequestGet, 'u1', '/api/cowork/presence');
  check('the content fingerprint changes when a post is added', r1 !== g2.body.rev && g2.body.rev !== '', r1 + ' / ' + g2.body.rev);
  const d = await call(presApi.onRequestDelete, 'u3', '/api/cowork/presence', 'DELETE');
  check('leaving removes the row', d.status === 200 && db.prepare("SELECT COUNT(*) n FROM workspace_presence WHERE user_id = 'u3'").get().n === 0);
  await post(call, 'u1', { view: 'home' });
  const lv = await call(presApi.onRequestPost, 'u1', '/api/cowork/presence?leave=1', 'POST', {});
  check('closing the tab (beacon) also removes it', lv.status === 200 && db.prepare("SELECT COUNT(*) n FROM workspace_presence WHERE user_id = 'u1'").get().n === 0);
  const f = await call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('the account page and Home still load', f.status === 200);
  db.exec('DROP TABLE workspace_presence');
  const nm = await post(call, 'u1', { view: 'home' });
  check('without the migration the workspace still works', nm.status === 200 && nm.body.peers.length === 0);
}
console.log('\nLive objects');
{
  const { db, call } = await world();
  const wsId = db.prepare('SELECT id FROM workspaces').get().id;
  db.prepare("INSERT INTO workspace_tasks (id, workspace_id, title, created_by) VALUES ('77777777-7777-4777-8777-777777777777', ?, 'A task', 'u1')").run(wsId);
  await post(call, 'u2', { view: 'tasks', item: '77777777-7777-4777-8777-777777777777' });
  const seen = await call(presApi.onRequestPost, 'u1', '/api/cowork/presence?lite=1', 'POST', { view: 'tasks' });
  check('a task being dragged is shown to the others, and a quick (lite) beat skips the content fingerprint', seen.body.peers[0]?.item === '77777777-7777-4777-8777-777777777777' && seen.body.rev === '');
  check('a full beat still gives the fingerprint', (await post(call, 'u1', { view: 'tasks' })).body.rev !== '');
}
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
