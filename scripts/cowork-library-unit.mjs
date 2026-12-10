#!/usr/bin/env node
/** Cowork stage 5: the team's shared library (snippets, hashtag sets) and the owner's media for the team.   npm run test:unit */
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
  `export * as libApi from '${root}/functions/api/cowork/library.ts';`,
  `export * as mediaApi from '${root}/functions/api/cowork/media.ts';`,
  `export * as itemApi from '${root}/functions/api/cowork/items.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, libApi, mediaApi, itemApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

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

console.log('\nSnippets and hashtags');
{
  const { db, call } = await world();
  const add = (who, body) => call(libApi.onRequestPost, who, '/api/cowork/library', 'POST', body);
  const a = await add('u2', { kind: 'snippet', title: 'Signature', body: 'See you at Cafe Roma' });
  check('an editor adds a snippet (201)', a.status === 201);
  check('and a hashtag set', (await add('u1', { kind: 'hashtags', title: 'Food', body: '#coffee #brunch' })).status === 201);
  check('a viewer cannot add (403)', (await add('u3', { kind: 'snippet', title: 'x', body: 'y' })).status === 403);
  check('a stranger has no workspace (404)', (await add('u5', { kind: 'snippet', title: 'x', body: 'y' })).status === 404);
  check('the kind must be snippet or hashtags', (await add('u2', { kind: 'other', title: 'x', body: 'y' })).status === 400);
  check('a name and a text are required, with limits', (await add('u2', { kind: 'snippet', title: ' ', body: 'y' })).status === 400 && (await add('u2', { kind: 'snippet', title: 'x', body: ' ' })).status === 400 && (await add('u2', { kind: 'snippet', title: 'x'.repeat(61), body: 'y' })).status === 400 && (await add('u2', { kind: 'snippet', title: 'x', body: 'y'.repeat(2001) })).status === 400);
  const list = await call(libApi.onRequestGet, 'u3', '/api/cowork/library');
  check('everybody in the team reads the library, a viewer too', list.status === 200 && list.body.entries.length === 2);
  const id = a.body.id;
  const patch = (who, body) => call(libApi.onRequestPatch, who, '/api/cowork/library', 'PATCH', { id, ...body });
  check('another editor cannot change it (403)', (await patch('u4', { title: 'x', body: 'y' })).status === 403);
  check('a viewer cannot (403)', (await patch('u3', { title: 'x', body: 'y' })).status === 403);
  check('the author changes it', (await patch('u2', { title: 'Signature 2', body: 'New' })).status === 200 && db.prepare('SELECT title FROM workspace_snippets WHERE id = ?').get(id).title === 'Signature 2');
  check('the owner changes anything', (await patch('u1', { title: 'By owner', body: 'New' })).status === 200);
  check('the kind cannot be changed by a patch', db.prepare('SELECT kind FROM workspace_snippets WHERE id = ?').get(id).kind === 'snippet');
  const del = (who, i) => call(libApi.onRequestDelete, who, `/api/cowork/library?id=${i}`, 'DELETE');
  check('another editor cannot delete (403)', (await del('u4', id)).status === 403);
  check('the author deletes', (await del('u2', id)).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_snippets').get().n === 1);
  check('unknown and bad ids', (await del('u1', crypto.randomUUID())).status === 404 && (await del('u1', 'x')).status === 400);
  for (let i = 0; i < 99; i++) db.prepare("INSERT INTO workspace_snippets (id, workspace_id, kind, title, body) VALUES (?, (SELECT id FROM workspaces), 'snippet', 't', 'b')").run(crypto.randomUUID());
  check('the library holds 100 entries, the next is refused (402)', (await add('u1', { kind: 'snippet', title: 'x', body: 'y' })).status === 402);
  db.prepare("DELETE FROM users WHERE id = 'u1'").run();
  check('deleting the owner deletes the library', db.prepare('SELECT COUNT(*) n FROM workspace_snippets').get().n === 0);
}

console.log('\nThe owner’s media for the team');
{
  const { db, call } = await world();
  db.prepare("INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, name) VALUES ('m1', 'u1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg', 'image', 'image/jpeg', 1000, 'menu.jpg')").run();
  db.prepare("INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, name) VALUES ('m2', 'u5', 'u5/secret.jpg', 'image', 'image/jpeg', 1000, 'stranger.jpg')").run();
  const r = await call(mediaApi.onRequestGet, 'u2', '/api/cowork/media');
  check('an editor sees the OWNER’s files, with links', r.status === 200 && r.body.assets.length === 1 && r.body.assets[0].name === 'menu.jpg' && r.body.assets[0].url === 'https://vaneapp.dev/api/media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg');
  check('a viewer too; nobody else’s files', (await call(mediaApi.onRequestGet, 'u3', '/api/cowork/media')).body.assets.length === 1 && !JSON.stringify(r.body).includes('stranger'));
  check('only the file’s own fields are given', Object.keys(r.body.assets[0]).sort().join() === 'id,kind,name,size,url');
  check('a stranger has no workspace (404)', (await call(mediaApi.onRequestGet, 'u5', '/api/cowork/media')).status === 404);
  check('the list is read-only: no upload or delete', mediaApi.onRequestPost === undefined && (await call(mediaApi.onRequest, 'u2', '/api/cowork/media', 'POST', {})).status === 405);
  const item = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { content: 'With a picture', channelIds: [], mediaUrl: r.body.assets[0].url });
  check('a proposal carries the chosen file', item.status === 201 && db.prepare('SELECT media_url FROM workspace_items').get().media_url === 'https://vaneapp.dev/api/media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg');
}

console.log('\nFiles');
{
  const s = readFileSync('schema.sql', 'utf8'), m = readFileSync('migrations/0026-cowork-library.sql', 'utf8');
  check('schema.sql and the migration create the table', s.includes('CREATE TABLE IF NOT EXISTS workspace_snippets') && m.includes('CREATE TABLE IF NOT EXISTS workspace_snippets'));
  check('the npm script exists', /"db:migrate:cowork-library"/.test(readFileSync('package.json', 'utf8')));
  const app = readFileSync('public/app.html', 'utf8');
  check('the workspace post editor can insert from the library', readFileSync('public/assets/workspace-posts.js', 'utf8').includes('/api/cowork/library'));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
