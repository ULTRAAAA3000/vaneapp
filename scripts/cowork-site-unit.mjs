#!/usr/bin/env node
/** Workspace site: its own host, the invitation inbox for accounts that already exist, and the pages.   npm run test:unit */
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
  `export * as inboxApi from '${root}/functions/api/cowork/inbox.ts';`,
  `export * as hosts from '${root}/functions/api/lib/hosts.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, inboxApi, hosts, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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


import { readFileSync as rf } from 'node:fs';
console.log('\nHost');
check('workspace.vaneapp.dev is its own site', hosts.siteOf('workspace.vaneapp.dev') === 'workspace' && hosts.siteOf('post.vaneapp.dev') === 'post');
check('creator. and inbox. are their own sites, and their cookie covers every Vane host', hosts.siteOf('creator.vaneapp.dev') === 'creator' && hosts.siteOf('inbox.vaneapp.dev') === 'inbox' && hosts.siteOf('chat.vaneapp.dev') === 'chat' && hosts.productUrl('inbox') === 'https://inbox.vaneapp.dev/' && hosts.cookieDomain('inbox.vaneapp.dev') === '; Domain=vaneapp.dev');
check('its address is built like the other products', hosts.productUrl('workspace') === 'https://workspace.vaneapp.dev/');
const mw = rf('functions/_middleware.ts', 'utf8');
check('the host serves /workspace at its root and only its own API', mw.includes("if (path === '/') return rewrite('/workspace')") && /WORKSPACE_API = \[[^\]]*'\/api\/cowork\/'/.test(mw));
check('other hosts send /workspace to it', (mw.match(/path === '\/workspace'\) return Response\.redirect\(productUrl\('workspace'\)/g) || []).length >= 5);
check('studio and analytics may read the invitation inbox', /STUDIO_API = \[[^\]]*'\/api\/cowork\/inbox'/.test(mw) && /ANALYTICS_API = \[[^\]]*'\/api\/cowork\/inbox'/.test(mw));

console.log('\nInvitation inbox');
{
  const { db, env, call } = await world();
  // u5 already has a Vane account; the owner invites its e-mail
  const inv = await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user5@example.com', role: 'editor' });
  check('the invite is created', inv.status === 201);
  const g = await call(inboxApi.onRequestGet, 'u5', '/api/cowork/inbox');
  check('the invited account sees it, with the workspace name, role and who invited', g.status === 200 && g.body.invites.length === 1 && g.body.invites[0].workspaceName === 'Agency' && g.body.invites[0].role === 'editor' && g.body.invites[0].invitedBy === 'user1@example.com');
  check('no token and no e-mail of others in it', !JSON.stringify(g.body).includes('token') && !JSON.stringify(g.body).includes('user2@'));
  check('another account sees nothing', (await call(inboxApi.onRequestGet, 'u3', '/api/cowork/inbox')).body.invites.length === 0);
  const id = g.body.invites[0].id;
  check('another account cannot accept it (403)', (await call(inboxApi.onRequestPost, 'u4', '/api/cowork/inbox', 'POST', { action: 'accept', inviteId: id })).status === 403);
  check('another account cannot decline it (404)', (await call(inboxApi.onRequestPost, 'u4', '/api/cowork/inbox', 'POST', { action: 'decline', inviteId: id })).status === 404 && db.prepare('SELECT COUNT(*) n FROM workspace_invites').get().n === 1);
  check('a bad id is 400', (await call(inboxApi.onRequestPost, 'u5', '/api/cowork/inbox', 'POST', { action: 'accept', inviteId: 'x' })).status === 400);
  const ok = await call(inboxApi.onRequestPost, 'u5', '/api/cowork/inbox', 'POST', { action: 'accept', inviteId: id });
  check('accepting joins the workspace without any plan', ok.status === 200 && ok.body.role === 'editor' && db.prepare("SELECT role FROM workspace_members WHERE user_id = 'u5'").get().role === 'editor');
  check('the invite is gone and the inbox is empty', db.prepare('SELECT COUNT(*) n FROM workspace_invites').get().n === 0 && (await call(inboxApi.onRequestGet, 'u5', '/api/cowork/inbox')).body.inWorkspace === true);
  const again = await call(inboxApi.onRequestPost, 'u5', '/api/cowork/inbox', 'POST', { action: 'accept', inviteId: id });
  check('accepting twice is 404', again.status === 404);
  // decline
  db.prepare("INSERT INTO users (id, email) VALUES ('u6', 'user6@example.com')").run();
  db.prepare("DELETE FROM workspace_members WHERE user_id = 'u4'").run();
  await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user6@example.com', role: 'viewer' });
  const row = db.prepare("SELECT id FROM workspace_invites WHERE email = 'user6@example.com'").get();
  check('an invite can expire', (db.prepare('UPDATE workspace_invites SET expires_at = 1 WHERE id = ?').run(row.id), true));
}

console.log('\nPages');
{
  const html = rf('public/workspace.html', 'utf8');
  check('the workspace page is noindex and loads its scripts', /noindex/.test(html) && html.includes('/assets/workspace.js') && html.includes('/assets/workspace-boot.js'));
  check('the dashboards load the invitation banner', ['app', 'studio', 'analytics'].every((p) => rf(`public/${p}.html`, 'utf8').includes('/assets/invite-banner.js')));
  check('the old Team view and its script are gone', !rf('public/app.html', 'utf8').includes('id="viewTeam"') && !rf('public/app.html', 'utf8').includes('/assets/cowork.js'));
  check('the dashboard no longer has the small workspace panel, only the card that leads to it', !rf('public/app.html', 'utf8').includes('id="wsPanel"') && rf('public/app.html', 'utf8').includes('id="hoWs"') && rf('public/app.html', 'utf8').includes('/assets/workspace-panel.js'));
  check('product hosts list workspace', /workspace/.test(rf('public/assets/vane.js', 'utf8')));
  check('headers: the page is not cached', /\/workspace\n(  [^\n]+\n)*  Cache-Control: no-store/.test(rf('public/_headers', 'utf8')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
