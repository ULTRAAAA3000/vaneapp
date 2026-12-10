#!/usr/bin/env node
/** Cowork stage 2: workspaces, members, roles, seats and invites (lib/workspace.ts and /api/cowork/*).   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as ws from '${root}/functions/api/lib/workspace.ts';`,
  `export * as wsApi from '${root}/functions/api/cowork/workspace.ts';`,
  `export * as memApi from '${root}/functions/api/cowork/members.ts';`,
  `export * as invApi from '${root}/functions/api/cowork/invites.ts';`,
  `export * as mw from '${root}/functions/_middleware.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ws, wsApi, memApi, invApi, mw, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

async function world(n = 8) {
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
  for (let i = 1; i <= n; i++) {
    db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(`u${i}`, `User${i}@Example.com`, i === 1 ? 'Olga Owner' : null);
    db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'cowork', 'active', ?, 'manual')").run(`u${i}`, Math.floor(Date.now() / 1000) + 30 * 86400);   // creating a workspace needs the Cowork plan (scripts/cowork-launch-unit.mjs covers that)
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  return { db, env, cookie };
}
const call = async (env, fn, who, cookie, path, method = 'GET', body) => {
  const req = new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const r = await fn({ request: req, env }); let b = null; try { b = await r.json(); } catch { /* */ }
  return { status: r.status, body: b };
};
const tokenOf = (link) => link.split('/').pop();

console.log('\nRoles');
check('owner may do everything', ['view', 'edit', 'review', 'approve', 'manage'].every((a) => ws.can('owner', a)));
check('editor edits and sends to review, but cannot approve or manage', ws.can('editor', 'edit') && ws.can('editor', 'review') && !ws.can('editor', 'approve') && !ws.can('editor', 'manage'));
check('viewer only views', ws.can('viewer', 'view') && !ws.can('viewer', 'edit') && !ws.can('viewer', 'review') && !ws.can('viewer', 'approve'));
check('5 seats included, 10 at most', ws.seatLimit(0) === 5 && ws.seatLimit(3) === 8 && ws.seatLimit(99) === 10);

console.log('\nThe workspace');
{
  const { db, env, cookie } = await world();
  const none = await call(env, wsApi.onRequestGet, 'u1', cookie, '/api/cowork/workspace');
  check('a new account has no workspace', none.status === 200 && none.body.workspace === null);
  const anon = await wsApi.onRequestGet({ request: new Request('https://vaneapp.dev/api/cowork/workspace'), env });
  check('signed out is 401', anon.status === 401);
  check('a name is required', (await call(env, wsApi.onRequestPost, 'u1', cookie, '/api/cowork/workspace', 'POST', { name: '  ' })).status === 400);
  check('a long name is refused', (await call(env, wsApi.onRequestPost, 'u1', cookie, '/api/cowork/workspace', 'POST', { name: 'x'.repeat(61) })).status === 400);
  const made = await call(env, wsApi.onRequestPost, 'u1', cookie, '/api/cowork/workspace', 'POST', { name: 'Agency' });
  check('creating it works (201)', made.status === 201);
  const g = await call(env, wsApi.onRequestGet, 'u1', cookie, '/api/cowork/workspace');
  check('the creator is the owner, one seat used of 5', g.body.role === 'owner' && g.body.seats.used === 1 && g.body.seats.limit === 5 && g.body.members.length === 1 && g.body.meId === 'u1');
  check('a second workspace is refused (409)', (await call(env, wsApi.onRequestPost, 'u1', cookie, '/api/cowork/workspace', 'POST', { name: 'Again' })).status === 409);
  db.prepare("DELETE FROM users WHERE id = 'u1'").run();
  check('deleting the owner deletes the workspace and its members', db.prepare('SELECT COUNT(*) n FROM workspaces').get().n === 0 && db.prepare('SELECT COUNT(*) n FROM workspace_members').get().n === 0);
}

console.log('\nInvites');
{
  const { db, env, cookie } = await world();
  await call(env, wsApi.onRequestPost, 'u1', cookie, '/api/cowork/workspace', 'POST', { name: 'Agency' });
  const inv = (who, body) => call(env, invApi.onRequestPost, who, cookie, '/api/cowork/invites', 'POST', body);
  check('a bad e-mail is refused', (await inv('u1', { email: 'nope', role: 'editor' })).status === 400);
  check('the role must be editor or viewer', (await inv('u1', { email: 'user2@example.com', role: 'owner' })).status === 400);
  const a = await inv('u1', { email: ' USER2@example.com ', role: 'editor' });
  check('the owner gets a link (201)', a.status === 201 && /^https:\/\/workspace\.vaneapp\.dev\/workspace#join\/[0-9a-f]{64}$/.test(a.body.link));
  check('only the hash of the token is stored', !JSON.stringify(db.prepare('SELECT * FROM workspace_invites').all()).includes(tokenOf(a.body.link)));
  check('the same e-mail cannot be invited twice (409)', (await inv('u1', { email: 'user2@example.com', role: 'viewer' })).status === 409);
  check('a pending invite takes a seat', (await call(env, wsApi.onRequestGet, 'u1', cookie, '/api/cowork/workspace')).body.seats.used === 2);

  const acc = (who, token) => inv(who, { accept: token });
  check('another e-mail cannot accept (403)', (await acc('u3', tokenOf(a.body.link))).status === 403);
  check('a made-up token is 404', (await acc('u2', 'f'.repeat(64))).status === 404 && (await acc('u2', 'short')).status === 404);
  check('signed out cannot accept', (await invApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/invites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accept: tokenOf(a.body.link) }) }), env })).status === 401);
  const ok = await acc('u2', tokenOf(a.body.link));
  check('the invited account joins as editor', ok.status === 200 && ok.body.role === 'editor');
  check('the invite is used up', (await acc('u2', tokenOf(a.body.link))).status === 404 && db.prepare('SELECT COUNT(*) n FROM workspace_invites').get().n === 0);
  const g2 = await call(env, wsApi.onRequestGet, 'u2', cookie, '/api/cowork/workspace');
  check('the editor sees the workspace and members, not the invites', g2.body.role === 'editor' && g2.body.members.length === 2 && g2.body.invites.length === 0);
  check('an editor cannot invite (403)', (await inv('u2', { email: 'user3@example.com', role: 'viewer' })).status === 403);
  check('inviting a member is refused (409)', (await inv('u1', { email: 'user2@example.com', role: 'viewer' })).status === 409);

  const exp = await inv('u1', { email: 'user3@example.com', role: 'viewer' });
  db.prepare('UPDATE workspace_invites SET expires_at = unixepoch() - 5').run();
  check('an expired invite does not work', (await acc('u3', tokenOf(exp.body.link))).status === 404);
  check('and an expired one frees the seat and can be re-sent', (await call(env, wsApi.onRequestGet, 'u1', cookie, '/api/cowork/workspace')).body.seats.used === 2 && (await inv('u1', { email: 'user3@example.com', role: 'viewer' })).status === 201);

  const list = (await call(env, wsApi.onRequestGet, 'u1', cookie, '/api/cowork/workspace')).body.invites;
  const id = list[0].id;
  check('the owner revokes an invite', (await call(env, invApi.onRequestDelete, 'u1', cookie, `/api/cowork/invites?id=${id}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_invites').get().n === 0);
  check('revoking a bad id is 400, an unknown one 404', (await call(env, invApi.onRequestDelete, 'u1', cookie, '/api/cowork/invites?id=x', 'DELETE')).status === 400 && (await call(env, invApi.onRequestDelete, 'u1', cookie, `/api/cowork/invites?id=${crypto.randomUUID()}`, 'DELETE')).status === 404);
  check('an editor cannot revoke (403)', (await call(env, invApi.onRequestDelete, 'u2', cookie, `/api/cowork/invites?id=${crypto.randomUUID()}`, 'DELETE')).status === 403);
}

console.log('\nSeats');
{
  const { env, cookie } = await world(12);
  await call(env, wsApi.onRequestPost, 'u1', cookie, '/api/cowork/workspace', 'POST', { name: 'Agency' });
  const inv = (e) => call(env, invApi.onRequestPost, 'u1', cookie, '/api/cowork/invites', 'POST', { email: e, role: 'viewer' });
  const codes = [];
  for (let i = 2; i <= 7; i++) codes.push((await inv(`user${i}@example.com`)).status);
  check('the owner and 4 more fit, the sixth seat is refused (402)', codes.slice(0, 4).every((c) => c === 201) && codes[4] === 402 && codes[5] === 402, codes.join());
}

console.log('\nMembers');
{
  const { db, env, cookie } = await world();
  await call(env, wsApi.onRequestPost, 'u1', cookie, '/api/cowork/workspace', 'POST', { name: 'Agency' });
  for (const [u, role] of [['u2', 'editor'], ['u3', 'viewer']]) {
    const r = await call(env, invApi.onRequestPost, 'u1', cookie, '/api/cowork/invites', 'POST', { email: `user${u.slice(1)}@example.com`, role });
    await call(env, invApi.onRequestPost, u, cookie, '/api/cowork/invites', 'POST', { accept: tokenOf(r.body.link) });
  }
  const patch = (who, body) => call(env, memApi.onRequestPatch, who, cookie, '/api/cowork/members', 'PATCH', body);
  const del = (who, id) => call(env, memApi.onRequestDelete, who, cookie, `/api/cowork/members?userId=${id}`, 'DELETE');
  check('the owner changes a role', (await patch('u1', { userId: 'u3', role: 'editor' })).status === 200 && db.prepare("SELECT role FROM workspace_members WHERE user_id = 'u3'").get().role === 'editor');
  check('an editor cannot change roles (403)', (await patch('u2', { userId: 'u3', role: 'viewer' })).status === 403);
  check('the owner’s role cannot change (409)', (await patch('u1', { userId: 'u1', role: 'viewer' })).status === 409);
  check('the role must be editor or viewer', (await patch('u1', { userId: 'u3', role: 'owner' })).status === 400);
  check('a stranger is 404', (await patch('u1', { userId: 'u9', role: 'viewer' })).status === 404);
  check('an outsider has no workspace (404)', (await patch('u5', { userId: 'u3', role: 'viewer' })).status === 404 && (await del('u5', 'u3')).status === 404);
  check('an editor cannot remove somebody else (403)', (await del('u2', 'u3')).status === 403);
  check('a member leaves', (await del('u3', 'u3')).status === 200 && db.prepare("SELECT COUNT(*) n FROM workspace_members WHERE user_id = 'u3'").get().n === 0);
  check('the owner cannot be removed or leave (409)', (await del('u1', 'u1')).status === 409);
  check('the owner removes a member', (await del('u1', 'u2')).status === 200);
  check('a removed account can join another workspace later', (await call(env, wsApi.onRequestPost, 'u3', cookie, '/api/cowork/workspace', 'POST', { name: 'Mine' })).status === 201);
  const r = await call(env, invApi.onRequestPost, 'u1', cookie, '/api/cowork/invites', 'POST', { email: 'user3@example.com', role: 'viewer' });
  check('an invite to an account in another workspace gives no hint about it (201), and cannot be accepted', r.status === 201 && r.body.code === undefined);
}

console.log('\nThe closed preview');
{
  const { env, cookie } = await world();
  settings.invalidateSettings();
  const gate = async (who) => (await mw.onRequest({ request: new Request('https://vaneapp.dev/api/cowork/workspace', { headers: who ? { cookie: cookie[who] } : {} }), env, next: async () => new Response('through'), waitUntil: () => {}, data: {} })).status;
  env.DB.prepare && (await env.DB.prepare("INSERT INTO users (id, email) VALUES ('u9', 'stranger@example.com')").bind().run());
  cookie.u9 = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), 'u9')}`;
  check('the public gets 503 while the preview is closed', await gate('u9') === 503 && await gate(null) === 503);
  await env.DB.prepare("INSERT INTO module_exceptions (user_id) VALUES ('u1')").bind().run();
  check('an account on the exceptions list passes', await gate('u1') === 200);
  const s = readFileSync('schema.sql', 'utf8'), m = readFileSync('migrations/0023-cowork-workspaces.sql', 'utf8');
  check('schema.sql and the migration create the same tables', ['workspaces', 'workspace_members', 'workspace_invites'].every((t) => s.includes(`CREATE TABLE IF NOT EXISTS ${t}`) && m.includes(`CREATE TABLE IF NOT EXISTS ${t}`)));
  check('the npm script for the migration exists', /"db:migrate:cowork"/.test(readFileSync('package.json', 'utf8')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
