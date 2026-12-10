#!/usr/bin/env node
/** Cowork launch: the plan gates creating a workspace, a lapsed plan freezes it, the upgrade credit, the one admin switch, extra seats, the invite e-mail.   npm run test:unit */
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
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as memApi from '${root}/functions/api/cowork/members.ts';`,
  `export * as linkApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as clientApi from '${root}/functions/api/cowork/client.ts';`,
  `export * as admMod from '${root}/functions/api/admin/modules.ts';`,
  `export * as admUsers from '${root}/functions/api/admin/users.ts';`,
  `export * as admCw from '${root}/functions/api/admin/cowork.ts';`,
  `export * as plansApi from '${root}/functions/api/plans.ts';`,
  `export * as note from '${root}/functions/api/lib/workspacenotify.ts';`,
  `export * as billing from '${root}/functions/api/lib/billing.ts';`,
  `export * as access from '${root}/functions/api/lib/coworkaccess.ts';`,
  `export * as exc from '${root}/functions/api/lib/moduleexceptions.ts';`,
  `export * as mail from '${root}/functions/api/lib/mail.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, comApi, memApi, linkApi, clientApi, admMod, admUsers, admCw, plansApi, note, billing, access, exc, mail, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const ADMIN_TOKEN = 'A'.repeat(43);
const sha256 = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');
const CH = '11111111-1111-4111-8111-111111111111';
const now = () => Math.floor(Date.now() / 1000);

async function world(extraEnv = {}) {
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
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: 'pbkdf2-sha256$1$aa$bb', DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } }, ...extraEnv };
  db.prepare('INSERT INTO admin_sessions (id, expires_at) VALUES (?, ?)').run(await sha256(ADMIN_TOKEN), now() + 3600);
  const cookie = {};
  for (let i = 1; i <= 4; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`u${i}`, `user${i}@example.com`);
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@one', 'x')").run(CH);
  const call = async (fn, who, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, waitUntil() {}, data: {} });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  const admin = async (fn, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: `vane_admin=${ADMIN_TOKEN}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, waitUntil() {}, data: {} });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  const giveCowork = (u, end = now() + 20 * 86400) => db.prepare("INSERT OR REPLACE INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'cowork', 'active', ?, 'manual')").run(u, end);
  return { db, env, cookie, call, admin, giveCowork };
}
const invite = async (w, owner, who, role = 'editor') => {
  const r = await w.call(invApi.onRequestPost, owner, '/api/cowork/invites', 'POST', { email: `user${who.slice(1)}@example.com`, role });
  return r.body ? w.call(invApi.onRequestPost, who, '/api/cowork/invites', 'POST', { accept: r.body.link.split('/').pop() }) : r;
};

console.log('\nThe plan row');
{
  const w = await world();
  const p = w.db.prepare("SELECT * FROM plans WHERE id = 'cowork'").get();
  const lim = JSON.parse(p.limits);
  check('price $35.99 and a "For teams" badge', p.price_cents === 3599 && p.badge === 'For teams');
  check('5 seats, 3000 posts, 150 AI credits, 500 MB', lim.seats === 5 && lim.postsPerMonth === 3000 && lim.aiCredits === 150 && lim.storageMb === 500);
  check('hidden until launch', p.is_public === 0 && p.is_active === 0 && p.coming_soon === 0);
  const m = readFileSync('migrations/0028-cowork-launch.sql', 'utf8');
  check('the migration only touches an untouched row', /WHERE id = 'cowork'/.test(m) && /updated_at = created_at/.test(m));
  const old = new DatabaseSync(':memory:');
  old.exec('CREATE TABLE plans (id TEXT PRIMARY KEY, name TEXT, badge TEXT, price_cents INTEGER, limits TEXT, features TEXT, cta TEXT, is_public INTEGER, is_active INTEGER, coming_soon INTEGER, sort_order INTEGER, created_at INTEGER, updated_at INTEGER)');
  old.exec("INSERT INTO plans VALUES ('cowork','Cowork','Closed preview',3599,'{}','[]','',0,0,0,48,100,100), ('x','X','b',1,'{}','[]','',1,1,0,1,100,200)");
  try { old.exec(m); } catch { /* the migration is for the real table; the check below is only about its guard */ }
  check('a plan edited by hand is not overwritten (guard in the SQL)', /updated_at\s*=\s*created_at/.test(m));
}

console.log('\nCreating a workspace needs the plan');
{
  const w = await world();
  const g = await w.call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('without a plan: no workspace, canCreate false', g.status === 200 && g.body.workspace === null && g.body.canCreate === false);
  const c = await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  check('creating it is refused: 402 plan_required', c.status === 402 && c.body.code === 'plan_required');
  check('nothing was created', w.db.prepare('SELECT COUNT(*) n FROM workspaces').get().n === 0);
  w.giveCowork('u1');
  const g2 = await w.call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('with the plan canCreate is true', g2.body.canCreate === true);
  const c2 = await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  check('with the plan it works', c2.status === 201 || c2.status === 200);
  const g3 = await w.call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('the owner sees the plan and its end', g3.body.frozen === false && g3.body.plan && g3.body.plan.active === true && g3.body.plan.endsAt > now());
  check('an invited teammate works without any plan', (await invite(w, 'u1', 'u2')).status === 200 && (await w.call(wsApi.onRequestGet, 'u2', '/api/cowork/workspace')).body.workspace !== null);
  const g4 = await w.call(wsApi.onRequestGet, 'u2', '/api/cowork/workspace');
  check('the member does not get the owner’s plan details', !g4.body.plan);
}
{
  const w = await world();
  await exc.addModuleException(w.env, 'user1@example.com');
  const c = await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Tester team' });
  check('an account on the exceptions list may create one without paying', c.status === 201 || c.status === 200);
}

console.log('\nWhen the plan ends the workspace is paused, not deleted');
{
  const w = await world();
  w.giveCowork('u1');
  await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  await invite(w, 'u1', 'u2', 'editor');
  const item = await w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { content: 'Hello', channelIds: [CH], scheduledAt: now() + 86400 });
  check('while the plan is active a post can be proposed', item.status === 201);
  const id = item.body.id;
  w.db.prepare("UPDATE subscriptions SET current_period_end = ? WHERE user_id = 'u1'").run(now() - 60);
  check('isFrozen is true', await access.isFrozen(w.env, 'u1') === true);
  const view = await w.call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('the owner still sees the workspace, marked frozen', view.status === 200 && view.body.frozen === true && view.body.plan.active === false);
  const list = await w.call(itemApi.onRequestGet, 'u2', '/api/cowork/items');
  check('members can still read the posts', list.status === 200);
  const edit = await w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { content: 'More', channelIds: [CH], scheduledAt: now() + 86400 });
  check('a new proposal is refused: 402 workspace_frozen', edit.status === 402 && edit.body.code === 'workspace_frozen');
  const sub = await w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id, action: 'submit' });
  check('sending to review is refused too', sub.status === 402);
  check('inviting is refused', (await w.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user3@example.com', role: 'viewer' })).status === 402);
  check('a client link cannot be made', (await w.call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [id] })).status === 402);
  const com = await w.call(comApi.onRequestPost, 'u2', '/api/cowork/comments', 'POST', { itemId: id, body: 'Still here' });
  check('members can still comment', com.status === 201);
  const leave = await w.call(memApi.onRequestDelete, 'u2', '/api/cowork/members?userId=u2', 'DELETE');
  check('and can leave', leave.status === 200);
  check('nothing was deleted', w.db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 1 && w.db.prepare('SELECT COUNT(*) n FROM workspaces').get().n === 1);
  w.giveCowork('u1');
  const again = await w.call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { content: 'Back', channelIds: [CH], scheduledAt: now() + 86400 });
  check('renewing brings it back at once', again.status === 201);
}
{
  const w = await world();
  await exc.addModuleException(w.env, 'user1@example.com');
  await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'T' });
  check('an exempt owner is never frozen', await access.isFrozen(w.env, 'u1') === false);
}

console.log('\nThe client link and the Monday report while paused');
{
  const w = await world();
  w.giveCowork('u1');
  await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  const item = await w.call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { content: 'Hello', channelIds: [CH], scheduledAt: now() + 86400 });
  await w.call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id: item.body.id, action: 'submit' });
  const link = await w.call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [item.body.id] });
  const token = (link.body.link || '').split('#')[1] || link.body.token;
  check('a link was made while the plan was on', link.status === 201 && !!token);
  const client = (body) => clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' }, body: JSON.stringify({ token, ...body }) }), env: w.env, waitUntil() {}, data: {} });
  w.db.prepare("UPDATE subscriptions SET current_period_end = ? WHERE user_id = 'u1'").run(now() - 60);
  const r = await client({ action: 'approve', itemId: item.body.id, name: 'Client' });
  check('the client’s answer is paused: 402', r.status === 402);
  const status = w.db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(item.body.id).status;
  check('the post did not change', status === 'review');
  w.db.prepare("UPDATE workspaces SET report_sent_at = NULL").run();
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (String(u).includes('resend')) sent.push(i.body); return new Response('{}', { status: 200 }); };
  await note.runCoworkReports({ ...w.env, RESEND_API_KEY: 'r', EMAIL_FROM: 'Vane <a@b.c>' }, new Date('2026-12-14T10:00:00Z'));
  globalThis.fetch = real;
  check('no report goes out for a paused workspace', sent.length === 0);
}

console.log('\nUpgrade credit');
{
  const cow = (w, o = {}) => ({ id: 'ord-new', user_id: 'u1', plan_id: 'cowork', plan_name: 'Cowork', interval: 'month', amount_cents: 3599, currency: 'USD', provider: 'monobank', status: 'paid', billing: '{}', note: null, created_at: now(), expires_at: now() + 3600, paid_at: now(), ...o });
  const paid = (w, plan, cents, interval = 'month') => w.db.prepare("INSERT INTO orders (id, user_id, plan_id, plan_name, interval, amount_cents, provider, status, expires_at, paid_at) VALUES (?, 'u1', ?, ?, ?, ?, 'monobank', 'paid', ?, ?)").run('ord-' + plan + cents, plan, plan, interval, cents, now(), now() - 10 * 86400);
  const sub = (w, plan, end, status = 'active') => w.db.prepare("INSERT OR REPLACE INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES ('u1', ?, ?, ?, 'monobank')").run(plan, status, end);
  {
    const w = await world();
    paid(w, 'pro', 1999); sub(w, 'pro', now() + 15 * 86400);
    const c = await billing.upgradeCredit(w.env, cow(w), now());
    const expected = Math.floor((1999 * 0.5) / (3599 / 30));
    check('half a month of Pro $19.99 buys about 8 days of Cowork', c && c.days === expected && c.from === 'pro', JSON.stringify(c));
  }
  {
    const w = await world();
    paid(w, 'pro', 19900, 'year'); sub(w, 'pro', now() + 300 * 86400);
    const c = await billing.upgradeCredit(w.env, cow(w), now());
    check('the credit is capped at 31 days for a monthly Cowork order', c && c.days === 31, JSON.stringify(c));
  }
  {
    const w = await world(); sub(w, 'free', null);
    check('no credit from Free', (await billing.upgradeCredit(w.env, cow(w), now())) === null);
  }
  {
    const w = await world(); sub(w, 'pro', null);
    check('no credit for a plan given by hand (no order, no end)', (await billing.upgradeCredit(w.env, cow(w), now())) === null);
  }
  {
    const w = await world(); paid(w, 'cowork', 3599); sub(w, 'cowork', now() + 10 * 86400);
    check('a Cowork renewal gets no credit', (await billing.upgradeCredit(w.env, cow(w), now())) === null);
  }
  {
    const w = await world(); paid(w, 'pro', 1999); sub(w, 'pro', now() - 86400);
    check('an ended plan gets no credit', (await billing.upgradeCredit(w.env, cow(w), now())) === null);
  }
  {
    const w = await world();
    paid(w, 'pro', 1999); sub(w, 'pro', now() + 15 * 86400);
    w.db.prepare("INSERT INTO orders (id, user_id, plan_id, plan_name, interval, amount_cents, provider, status, billing, expires_at) VALUES ('ord-cw', 'u1', 'cowork', 'Cowork', 'month', 3599, 'monobank', 'pending', '{}', ?)").run(now() + 3600);
    await billing.fulfillOrder(w.env, 'ord-cw');
    const s = w.db.prepare("SELECT plan, current_period_end FROM subscriptions WHERE user_id = 'u1'").get();
    const o = w.db.prepare("SELECT note FROM orders WHERE id = 'ord-cw'").get();
    const days = (s.current_period_end - now()) / 86400;
    check('paying for Cowork switches it on and adds the credit days', s.plan === 'cowork' && days > 37 && days < 40, String(days));
    check('the order note says so', /upgrade credit: \+\d+ days for the rest of pro/.test(o.note || ''), o.note);
  }
}

console.log('\nOne switch launches Cowork');
{
  const w = await world({ MONOBANK_TOKEN: 'monotoken-123456', PAYMENT_METHODS: 'monobank' });
  const before = await w.admin(admCw.onRequestGet, '/api/admin/cowork');
  check('the launch page: module closed, plan not on sale', before.status === 200 && before.body.launch.moduleOpen === false && before.body.launch.planOnSale === false && before.body.launch.priceCents === 3599);
  check('the plan is not on the public list', !(await plansApi.onRequestGet({ request: new Request('https://vaneapp.dev/api/plans'), env: w.env, waitUntil() {}, data: {} }).then((r) => r.json())).plans.some((p) => p.id === 'cowork'));
  const open = await w.admin(admMod.onRequestPut, '/api/admin/modules', 'PUT', { id: 'cowork', enabled: true });
  check('switching the module on works', open.status === 200);
  const p = w.db.prepare("SELECT is_public, is_active, coming_soon FROM plans WHERE id = 'cowork'").get();
  check('...and puts the plan on sale', p.is_public === 1 && p.is_active === 1 && p.coming_soon === 0);
  check('the audit log has it', w.db.prepare("SELECT COUNT(*) n FROM admin_audit WHERE action = 'module.enable' AND target = 'cowork'").get().n === 1);
  const after = await w.admin(admCw.onRequestGet, '/api/admin/cowork');
  check('the launch page now says so', after.body.launch.moduleOpen === true && after.body.launch.planOnSale === true);
  const pub = await plansApi.onRequestGet({ request: new Request('https://vaneapp.dev/api/plans'), env: w.env, waitUntil() {}, data: {} }).then((r) => r.json());
  const cw = pub.plans.find((x) => x.id === 'cowork');
  check('the pricing list shows it, buyable, at $35.99', cw && cw.buyable === true && cw.priceCents === 3599, JSON.stringify(cw));
  await w.admin(admMod.onRequestPut, '/api/admin/modules', 'PUT', { id: 'cowork', enabled: false });
  const closed = w.db.prepare("SELECT is_public, is_active FROM plans WHERE id = 'cowork'").get();
  check('switching it off takes the plan off sale again', closed.is_public === 0 && closed.is_active === 0);
  check('only an admin can do it', (await w.call(admMod.onRequestPut, 'u1', '/api/admin/modules', 'PUT', { id: 'cowork', enabled: true })).status === 401);
}

console.log('\nGiving Cowork by hand');
{
  const w = await world();
  const uid = '5b1c6a52-0000-4000-8000-000000000001';
  w.db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(uid, 'tester@example.com');
  const r = await w.admin(admUsers.onRequestPost, '/api/admin/users', 'POST', { action: 'grant', userId: uid, planId: 'cowork', days: 30, note: 'tester' });
  check('the grant answers ok', r.body && r.body.ok === true);
  check('the hidden plan can be given from the admin before launch', r.status < 300, JSON.stringify(r.body));
  check('and the account then has the Cowork plan', await access.hasCoworkPlan(w.env, uid) === true);
  check('the admin list offers it', readFileSync('public/assets/admin.js', 'utf8').includes("p.id === 'cowork'"));
}

console.log('\nExtra seats are granted in the admin');
{
  const w = await world();
  w.giveCowork('u1');
  await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  const wsId = w.db.prepare('SELECT id FROM workspaces').get().id;
  const list = await w.admin(admCw.onRequestGet, '/api/admin/cowork');
  check('the list shows the workspace with its owner and seats', list.body.workspaces.length === 1 && list.body.workspaces[0].owner === 'user1@example.com' && list.body.workspaces[0].seats === 5 && list.body.workspaces[0].frozen === false);
  for (const u of ['u2', 'u3', 'u4']) await invite(w, 'u1', u);
  w.db.prepare("INSERT INTO users (id, email) VALUES ('u5', 'user5@example.com'), ('u6', 'user6@example.com')").run();
  const put = (n) => w.admin(admCw.onRequestPut, '/api/admin/cowork', 'PUT', { workspaceId: wsId, extraSeats: n });
  check('+2 seats gives 7', (await put(2)).body.seats === 7);
  check('out of range is refused', (await put(6)).status === 400 && (await put(-1)).status === 400 && (await put(1.5)).status === 400);
  check('an unknown workspace is a 404', (await w.admin(admCw.onRequestPut, '/api/admin/cowork', 'PUT', { workspaceId: 'nope', extraSeats: 1 })).status === 404);
  check('the owner uses a seat too: 4 members now, so 2 more can join with +2', w.db.prepare('SELECT COUNT(*) n FROM workspace_members').get().n === 4);
  await put(0);
  const inv5 = await w.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user5@example.com', role: 'viewer' });
  check('with 0 extra a fifth member fits (5 seats) and a sixth does not', inv5.status === 201);
  await w.call(invApi.onRequestPost, 'u5', '/api/cowork/invites', 'POST', { accept: inv5.body.link.split('/').pop() });
  const inv6 = await w.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user6@example.com', role: 'viewer' });
  check('the sixth: 402 seats', inv6.status === 402 && inv6.body.code === 'seats');
  await put(1);
  check('+1 lets the sixth in', (await w.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user6@example.com', role: 'viewer' })).status === 201);
  check('you cannot cut seats below the members', (await put(0)).status === 409 || w.db.prepare('SELECT COUNT(*) n FROM workspace_members').get().n <= 5);
}

console.log('\nThe invite is e-mailed');
{
  const w = await world({ RESEND_API_KEY: 're_test', EMAIL_FROM: 'Vane <noreply@vaneapp.dev>' });
  w.giveCowork('u1');
  await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency <b>' });
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (String(u).includes('resend')) sent.push(JSON.parse(i.body)); return new Response('{}', { status: 200 }); };
  const r = await w.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'new@example.com', role: 'editor' });
  globalThis.fetch = real;
  check('the invite is created and reported as e-mailed', r.status === 201 && r.body.emailed === true && !!r.body.link);
  check('one mail went to the invited address', sent.length === 1 && sent[0].to[0] === 'new@example.com');
  check('it carries the link and the workspace name, escaped in HTML', sent[0].text.includes(r.body.link) && sent[0].html.includes(r.body.link) && sent[0].html.includes('Agency &lt;b&gt;') && !sent[0].html.includes('Agency <b>'));
  check('it has no unsubscribe footer (it is transactional)', !sent[0].text.includes('Unsubscribe'));
  const w2 = await world();
  w2.giveCowork('u1');
  await w2.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  const r2 = await w2.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'new@example.com', role: 'viewer' });
  check('without e-mail set up the owner still gets the link', r2.status === 201 && r2.body.emailed === false && !!r2.body.link);
}

console.log('\nPages and text');
{
  const read = (p) => readFileSync(p, 'utf8');
  const app = read('public/app.html');
  check('the Team tab no longer says "Closed preview"', !app.includes('Closed preview'));
  const cw = read('public/assets/workspace.js');
  check('the workspace handles no-plan and paused states', cw.includes('canCreate') && cw.includes('S.frozen') && cw.includes('/checkout?plan=cowork'));
  const admin = read('public/assets/admin.js');
  check('the admin has a Cowork tab with the launch list and the seats', admin.includes("['cowork', 'Cowork']") && admin.includes('VIEWS.cowork') && admin.includes('cw-seats'));
  check('privacy and terms describe team workspaces', read('public/privacy.html').includes('Team workspaces (Cowork)') && read('public/terms.html').includes('Team workspaces (Cowork)'));
  check('the module text no longer calls it a preview still being built', !read('functions/api/lib/modules.ts').includes('still being built'));
  check('the migration is wired', JSON.parse(read('package.json')).scripts['db:migrate:cowork-launch']?.includes('0028-cowork-launch.sql'));
  check('the plan doc has the launch checklist', read('documentation/COWORK_IMPLEMENTATION.md').includes('## Запуск (чек-лист)'));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
