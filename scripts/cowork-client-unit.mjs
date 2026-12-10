#!/usr/bin/env node
/** Cowork stage 4: the approval link for a client without an account.   npm run test:unit */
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
  `export * as itemApi from '${root}/functions/api/cowork/items.ts';`,
  `export * as linkApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as clientApi from '${root}/functions/api/cowork/client.ts';`,
  `export * as invApi from '${root}/functions/api/cowork/invites.ts';`,
  `export * as mw from '${root}/functions/_middleware.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, itemApi, linkApi, clientApi, invApi, mw, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
  for (let i = 1; i <= 3; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`u${i}`, `user${i}@example.com`);
    db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'cowork', 'active', ?, 'manual')").run(`u${i}`, Math.floor(Date.now() / 1000) + 30 * 86400);   // creating a workspace needs the Cowork plan (scripts/cowork-launch-unit.mjs covers that)
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@owner_chan', 'SECRET-CRED')").run(CH);
  const call = async (fn, who, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  const pub = async (body, ip = '203.0.113.7', headers = {}) => {
    const r = await clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...headers }, body: JSON.stringify(body) }), env });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b, cache: r.headers.get('cache-control') };
  };
  await call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  const inv = await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user2@example.com', role: 'editor' });
  await call(invApi.onRequestPost, 'u2', '/api/cowork/invites', 'POST', { accept: inv.body.link.split('/').pop() });
  const item = async (text = 'Autumn menu', submit = true) => {
    const id = (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { content: text, channelIds: [CH], scheduledAt: Math.floor(Date.now() / 1000) + 86400 })).body.id;
    if (submit) await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id, action: 'submit' });
    return id;
  };
  return { db, env, call, pub, item };
}
const tokenOf = (link) => link.split('#')[1];

console.log('\nMaking a link');
{
  const { db, call, item } = await world();
  const a = await item('One'), draftId = await item('Two', false);
  const mkLink = (who, body) => call(linkApi.onRequestPost, who, '/api/cowork/links', 'POST', body);
  const r = await mkLink('u1', { itemIds: [a], label: 'Cafe Roma' });
  check('the owner gets a link with the token in the #fragment (201)', r.status === 201 && /^https:\/\/vaneapp\.dev\/approve#[0-9a-f]{64}$/.test(r.body.link));
  check('only the hash is stored', !JSON.stringify(db.prepare('SELECT * FROM approval_links').all()).includes(tokenOf(r.body.link)));
  check('an editor cannot make links (403)', (await mkLink('u2', { itemIds: [a] })).status === 403);
  check('a stranger has no workspace (404)', (await mkLink('u3', { itemIds: [a] })).status === 404);
  check('a draft cannot go to a client (409)', (await mkLink('u1', { itemIds: [draftId] })).status === 409);
  check('no posts, bad ids and unknown posts are refused', (await mkLink('u1', { itemIds: [] })).status === 400 && (await mkLink('u1', { itemIds: ['x'] })).status === 400 && (await mkLink('u1', { itemIds: [crypto.randomUUID()] })).status === 404);
  const list = await call(linkApi.onRequestGet, 'u1', '/api/cowork/links');
  check('the owner lists links, without tokens', list.body.links.length === 1 && list.body.links[0].label === 'Cafe Roma' && !JSON.stringify(list.body).includes(tokenOf(r.body.link)));
  check('an editor cannot list them (403)', (await call(linkApi.onRequestGet, 'u2', '/api/cowork/links')).status === 403);
}

console.log('\nThe client');
{
  const { db, call, pub, item } = await world();
  const a = await item('Meet the team'), b = await item('Friday night'), other = await item('Not in the link');
  const t = tokenOf((await call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [a, b], label: 'Cafe Roma' })).body.link);
  const v = await pub({ token: t, action: 'view' });
  check('the client sees the link’s posts with channel names', v.status === 200 && v.body.label === 'Cafe Roma' && v.body.posts.length === 2 && v.body.posts[0].channels === '@owner_chan' && v.cache === 'no-store');
  check('nothing private leaks: no credentials, ids of channels or users', !/SECRET-CRED|user1@|user2@|u1|channelIds|"authorId"/.test(JSON.stringify(v.body)));
  check('a post outside the link is not shown', !JSON.stringify(v.body).includes('Not in the link'));
  check('approving a post outside the link is 404', (await pub({ token: t, action: 'approve', itemId: other })).status === 404 && db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(other).status === 'review');

  const ok = await pub({ token: t, action: 'approve', itemId: a });
  check('the client approves', ok.status === 200 && db.prepare('SELECT status, decided_by FROM workspace_items WHERE id = ?').get(a).status === 'approved' && db.prepare('SELECT decided_by FROM workspace_items WHERE id = ?').get(a).decided_by === null);
  check('approving again is 409', (await pub({ token: t, action: 'approve', itemId: a })).status === 409);
  check('a return needs a comment (400)', (await pub({ token: t, action: 'return', itemId: b, comment: '  ' })).status === 400 && db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(b).status === 'review');
  check('the client returns with a comment', (await pub({ token: t, action: 'return', itemId: b, comment: 'Use the new logo' })).status === 200 && db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(b).status === 'returned');
  const owner = await call(itemApi.onRequestGet, 'u1', `/api/cowork/items?id=${b}`);
  check('the owner sees the client’s comment under the label', owner.body.comments.length === 1 && owner.body.comments[0].authorEmail === 'Cafe Roma' && owner.body.comments[0].fromClient === true);
  check('a comment alone changes nothing', (await pub({ token: t, action: 'comment', itemId: b, comment: 'Thanks' })).status === 200 && db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(b).status === 'returned');
  check('the journal tells the client from the team', db.prepare('SELECT action, user_id FROM workspace_log WHERE action LIKE ? ORDER BY id').all('client_%').map((r) => `${r.action}:${r.user_id}`).join() === 'client_approved:null,client_returned:null,client_commented:null');
  check('the client cannot schedule: nothing reaches the posts', db.prepare('SELECT COUNT(*) n FROM posts').get().n === 0 && (await pub({ token: t, action: 'schedule', itemId: a })).status === 400);
  const sched = await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id: a, action: 'schedule' });
  check('the owner then schedules what the client approved', sched.status === 200 && db.prepare('SELECT COUNT(*) n FROM posts').get().n === 1);
  check('a long comment is refused', (await pub({ token: t, action: 'comment', itemId: b, comment: 'x'.repeat(1001) })).status === 400);
}

console.log('\nTokens');
{
  const { db, call, pub, item, env } = await world();
  const a = await item('One');
  const made = await call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [a] });
  const t = tokenOf(made.body.link);
  check('a made-up token is 404, the same as a bad one', (await pub({ token: 'f'.repeat(64), action: 'view' })).status === 404 && (await pub({ token: 'short', action: 'view' })).status === 404 && (await pub({ action: 'view' })).status === 404);
  check('an unknown action is 400', (await pub({ token: t, action: 'delete', itemId: a })).status === 400);
  db.prepare('UPDATE approval_links SET expires_at = unixepoch() - 5').run();
  check('an expired link does not open', (await pub({ token: t, action: 'view' })).status === 404);
  db.prepare('UPDATE approval_links SET expires_at = unixepoch() + 999');
  db.prepare('UPDATE approval_links SET expires_at = unixepoch() + 999').run();
  check('and works again when not expired', (await pub({ token: t, action: 'view' })).status === 200 && db.prepare('SELECT last_used_at FROM approval_links').get().last_used_at !== null);
  const id = (await call(linkApi.onRequestGet, 'u1', '/api/cowork/links')).body.links[0].id;
  check('an editor cannot revoke (403)', (await call(linkApi.onRequestDelete, 'u2', `/api/cowork/links?id=${id}`, 'DELETE')).status === 403);
  check('the owner revokes it at once', (await call(linkApi.onRequestDelete, 'u1', `/api/cowork/links?id=${id}`, 'DELETE')).status === 200 && (await pub({ token: t, action: 'view' })).status === 404);
  check('a revoked link is gone from the list; revoking twice is 404', (await call(linkApi.onRequestGet, 'u1', '/api/cowork/links')).body.links.length === 0 && (await call(linkApi.onRequestDelete, 'u1', `/api/cowork/links?id=${id}`, 'DELETE')).status === 404);
  check('a foreign origin is refused', (await pub({ token: t, action: 'view' }, '203.0.113.8', { origin: 'https://evil.example' })).status === 403);
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await pub({ token: 'e'.repeat(64), action: 'view' }, '198.51.100.9')).status;
  check('a network that keeps guessing is slowed down (429)', last === 429);
  check('another network is not affected', (await pub({ token: 'e'.repeat(64), action: 'view' }, '198.51.100.10')).status === 404);
  // the client page works while the preview is closed for the public, the owner's side does not
  settings.invalidateSettings();
  const gate = async (path) => (await mw.onRequest({ request: new Request(`https://vaneapp.dev${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), env, next: async () => new Response('through'), waitUntil: () => {}, data: {} })).status;
  check('the public still reaches /api/cowork/client while the preview is closed', await gate('/api/cowork/client') === 200);
  check('but not /api/cowork/links', await gate('/api/cowork/links') === 503);
}

console.log('\nFiles');
{
  const s = readFileSync('schema.sql', 'utf8'), m = readFileSync('migrations/0025-cowork-client-link.sql', 'utf8');
  check('schema.sql and the migration have the table and the label column', s.includes('CREATE TABLE IF NOT EXISTS approval_links') && m.includes('CREATE TABLE IF NOT EXISTS approval_links') && /client_label/.test(s) && /ADD COLUMN client_label/.test(m));
  check('the npm script exists', /"db:migrate:cowork-client"/.test(readFileSync('package.json', 'utf8')));
  const page = readFileSync('public/approve.html', 'utf8');
  check('the page has no “sample data” badge any more', !/sample data/i.test(page));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
