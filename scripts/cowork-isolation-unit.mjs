#!/usr/bin/env node
/** Cowork isolation: a member limited to some channels sees only those posts, cannot browse the Library; stuck 'scheduled' items are repaired; seats hold at joining.   npm run test:unit */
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
  `export * as mediaApi from '${root}/functions/api/cowork/media.ts';`,
  `export * as procApi from '${root}/functions/api/cowork/process.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, mediaApi, procApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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


const CH2 = '33333333-3333-4333-8333-333333333333';
console.log('\nChannel isolation');
{
  const { db, call } = await world();
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@second', 'x')").run(CH2);
  db.prepare("UPDATE workspace_members SET channel_ids = ?1 WHERE user_id = 'u2'").run(JSON.stringify([CH]));
  const mk = (who, body) => call(itemApi.onRequestPost, who, '/api/cowork/items', 'POST', body);
  const a = (await mk('u1', draft())).body;                       // owner, channel CH
  const b = (await mk('u1', draft({ channelIds: [CH2] }))).body;  // owner, channel CH2
  const c = (await mk('u4', draft({ channelIds: [CH2] }))).body;  // another editor, CH2
  const own = (await mk('u2', draft())).body;                     // restricted member's own
  const list = (await call(itemApi.onRequestGet, 'u2', '/api/cowork/items')).body;
  const ids = list.items.map((i) => i.id);
  check('a restricted member sees posts on their channels and their own', ids.includes(a.id) && ids.includes(own.id));
  check('and not posts on other channels', !ids.includes(b.id) && !ids.includes(c.id));
  check('the journal shows only visible posts', list.log.every((l) => l.itemId === null || ids.includes(l.itemId)) && list.log.length > 0);
  check('a hidden post is 404 by id', (await call(itemApi.onRequestGet, 'u2', `/api/cowork/items?id=${b.id}`)).status === 404);
  check('a visible one opens', (await call(itemApi.onRequestGet, 'u2', `/api/cowork/items?id=${a.id}`)).status === 200);
  check('cannot comment on a hidden post (404)', (await call(comApi.onRequestPost, 'u2', '/api/cowork/comments', 'POST', { itemId: b.id, body: 'hi' })).status === 404);
  check('cannot act on a hidden post (404)', (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: b.id, action: 'submit' })).status === 404);
  check('the owner and an unrestricted editor see everything', (await call(itemApi.onRequestGet, 'u1', '/api/cowork/items')).body.items.length === 4 && (await call(itemApi.onRequestGet, 'u4', '/api/cowork/items')).body.items.length === 4);
  const m = (await call(mediaApi.onRequestGet, 'u2', '/api/cowork/media')).body;
  check('a restricted member does not browse the Library', m.restricted === true && m.assets.length === 0);
  const m2 = (await call(mediaApi.onRequestGet, 'u4', '/api/cowork/media')).body;
  check('an unrestricted one does', m2.restricted !== true);
  const att = await call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id: own.id, ...draft(), mediaUrl: 'https://vaneapp.dev/api/media/x.png' });
  check('a restricted member cannot attach library media (403)', att.status === 403 && att.body.code === 'media_restricted');
}

console.log('\nStuck scheduling');
{
  const { db, call } = await world();
  const it = (await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', draft())).body;
  const old = Math.floor(Date.now() / 1000) - 3600;
  db.prepare("UPDATE workspace_items SET status = 'scheduled', group_id = NULL, updated_at = ?2 WHERE id = ?1").run(it.id, old);
  await call(itemApi.onRequestGet, 'u1', '/api/cowork/items');
  check('an old claim with no post goes back to approved', db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(it.id).status === 'approved');
  db.prepare("UPDATE workspace_items SET status = 'scheduled', group_id = NULL, updated_at = unixepoch() WHERE id = ?1").run(it.id);
  await call(itemApi.onRequestGet, 'u1', '/api/cowork/items');
  check('a fresh claim is left alone', db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(it.id).status === 'scheduled');
}

console.log('\nSeats at joining');
{
  const { db, call } = await world();
  const inv = (email) => call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email, role: 'viewer' });
  const r = await inv('user5@example.com');
  check('invite sent while a seat is free', r.status === 201);
  // 4 members now; fill the rest behind the invite's back
  for (const x of ['x1', 'x2']) { db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(x, `${x}@example.com`); db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) SELECT id, ?, 'viewer' FROM workspaces").run(x); }
  const acc = await call(invApi.onRequestPost, 'u5', '/api/cowork/invites', 'POST', { accept: r.body.link.split('/').pop() });
  check('joining is refused when the seats are full (409)', acc.status === 409);
  check('the member count did not grow past the limit', db.prepare('SELECT COUNT(*) n FROM workspace_members').get().n === 6);
}

console.log('\nProcess analytics endpoint');
{
  const { db, call } = await world();
  const mk = (who, body) => call(itemApi.onRequestPost, who, '/api/cowork/items', 'POST', body);
  const x = (await mk('u2', draft())).body;
  await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: x.id, action: 'submit' });
  const o = await call(procApi.onRequestGet, 'u1', '/api/cowork/process?days=30');
  check('the owner gets the stats', o.status === 200 && o.body.stats.waiting.total === 1 && o.body.stats.load.length === 14 && o.body.stats.gaps === 14);
  check('too few cases: no share, no bottleneck', o.body.stats.rounds.returnShare === null && o.body.stats.bottleneck === null);
  check('an editor cannot read it (403)', (await call(procApi.onRequestGet, 'u2', '/api/cowork/process')).status === 403);
  check('a stranger has no workspace (404)', (await call(procApi.onRequestGet, 'u5', '/api/cowork/process')).status === 404);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
