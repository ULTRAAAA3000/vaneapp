#!/usr/bin/env node
/** A member who deletes the account leaves the team's work behind.   npm run test:unit */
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
  `export * as delApi from '${root}/functions/api/auth/delete.ts';`,
  `export * as linkApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as comApi2 from '${root}/functions/api/cowork/comments.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, delApi, linkApi, comApi2, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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




console.log('\nLeaving the team by deleting the account');
{
  const { db, call } = await world();
  const it = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ content: 'Written by the editor' }));
  const it2 = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ content: 'Second' }));
  await call(comApi.onRequestPost, 'u2', '/api/cowork/comments', 'POST', { itemId: it.body.id, body: 'my own note' });
  // a client comment is stored under the person whose link it came through
  db.prepare("INSERT INTO approval_links (id, workspace_id, token_hash, created_by, expires_at) VALUES ('50000000-0000-4000-8000-000000000001', (SELECT id FROM workspaces), 'h', 'u2', ?)").run(Math.floor(Date.now() / 1000) + 86400);
  db.prepare("INSERT INTO workspace_comments (id, item_id, author_id, body, client_label) VALUES ('60000000-0000-4000-8000-000000000001', ?, 'u2', 'Looks great', 'Client')").run(it.body.id);
  const r = await call(delApi.onRequestPost, 'u2', '/api/auth/delete', 'POST', { confirm: 'user2@example.com' });
  check('the account is deleted (200)', r.status === 200 && db.prepare("SELECT COUNT(*) n FROM users WHERE id = 'u2'").get().n === 0, JSON.stringify(r.body));
  check('the posts they wrote stay and now belong to the owner', db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 2 && db.prepare("SELECT COUNT(*) n FROM workspace_items WHERE author_id = 'u1'").get().n === 2);
  check('the approval link keeps working for the client', db.prepare("SELECT created_by FROM approval_links").get()?.created_by === 'u1');
  check('what the client said is kept, their own team comment goes', db.prepare("SELECT COUNT(*) n FROM workspace_comments WHERE client_label IS NOT NULL").get().n === 1 && db.prepare("SELECT COUNT(*) n FROM workspace_comments WHERE client_label IS NULL").get().n === 0);
  check('the owner is untouched and the workspace is still there', db.prepare("SELECT COUNT(*) n FROM workspaces").get().n === 1 && db.prepare("SELECT COUNT(*) n FROM users WHERE id = 'u1'").get().n === 1);
}
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
