#!/usr/bin/env node
/** Pro Lab (closed): the solo workspace as an add-on to Pro. Buying it, the admin switch, a workspace of one person.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as billing from '${root}/functions/api/lib/billing.ts';`,
  `export * as wsApi from '${root}/functions/api/cowork/workspace.ts';`,
  `export * as invApi from '${root}/functions/api/cowork/invites.ts';`,
  `export * as itemApi from '${root}/functions/api/cowork/items.ts';`,
  `export * as clientsApi from '${root}/functions/api/cowork/clients.ts';`,
  `export * as linksApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as access from '${root}/functions/api/lib/coworkaccess.ts';`,
  `export * as exc from '${root}/functions/api/lib/moduleexceptions.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { billing, wsApi, invApi, itemApi, clientsApi, linksApi, access, exc, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };
const CH = '11111111-1111-4111-8111-111111111111';
const NOW = Math.floor(Date.now() / 1000);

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
  for (let i = 1; i <= 4; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`u${i}`, `user${i}@example.com`);
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  const pro = (u) => db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'pro', 'active', ?, 'manual')").run(u, NOW + 30 * 86400);
  pro('u1'); pro('u2'); pro('u4');   // u1 gets Lab, u2 has Pro only, u4 has Pro and Lab and then the team plan
  db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES ('u3', 'cowork', 'active', ?, 'manual')").run(NOW + 30 * 86400);
  db.prepare("INSERT INTO lab_pass (user_id, status, current_period_end) VALUES ('u1', 'active', NULL)").run();
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@solo', 'x')").run(CH);
  const call = async (fn, who, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  return { db, env, call };
}
const order = (planId, interval = 'month') => ({ id: `ord-${planId}-${interval}`, user_id: 'u1', plan_id: planId, plan_name: planId, interval, amount_cents: 1999, currency: 'USD', provider: 'monobank', provider_ref: null, pay_url: null, pay_micro: null, tx_ref: null, status: 'paid', billing: '{}', note: null, created_at: NOW, expires_at: NOW + 3600, paid_at: NOW });
const labRow = (db, u = 'u1') => db.prepare('SELECT status, current_period_end AS e FROM lab_pass WHERE user_id = ?').get(u) ?? null;

console.log('\nThe catalog: closed');
{
  const { db } = await world();
  const rows = db.prepare("SELECT id, kind, is_public, is_active FROM plans WHERE id IN ('lab', 'pro-lab') ORDER BY id").all();
  check('both rows exist, neither is public, neither is on sale', rows.length === 2 && rows.every((r) => r.is_public === 0 && r.is_active === 0));
  check('Lab is an add-on, Pro + Lab is a plan', rows.find((r) => r.id === 'lab').kind === 'addon' && rows.find((r) => r.id === 'pro-lab').kind === 'plan');
}

console.log('\nBuying it');
{
  const a = await world();
  a.db.prepare("DELETE FROM subscriptions WHERE user_id = 'u1'").run(); a.db.prepare("DELETE FROM lab_pass WHERE user_id = 'u1'").run();
  await billing.activate(a.env, order('pro-lab'), NOW);
  const sub = a.db.prepare("SELECT plan, status, current_period_end AS e FROM subscriptions WHERE user_id = 'u1'").get();
  const end = billing.addInterval(NOW, 'month');
  check('Pro + Lab in one payment: the plan is Pro and the Lab pass starts together', sub.plan === 'pro' && sub.status === 'active' && sub.e === end && labRow(a.db).status === 'active' && labRow(a.db).e === end);
  await billing.activate(a.env, order('pro-lab'), NOW + 86400);
  check('a renewal extends both by one more period', labRow(a.db).e === billing.addInterval(end, 'month') && a.db.prepare("SELECT current_period_end AS e FROM subscriptions WHERE user_id = 'u1'").get().e === billing.addInterval(end, 'month'));

  const b = await world();
  b.db.prepare("DELETE FROM lab_pass WHERE user_id = 'u1'").run();
  const proEnd = b.db.prepare("SELECT current_period_end AS e FROM subscriptions WHERE user_id = 'u1'").get().e;
  await billing.activate(b.env, order('lab'), NOW);
  check('Lab bought on top of Pro changes nothing about Pro', labRow(b.db).status === 'active' && b.db.prepare("SELECT plan, current_period_end AS e FROM subscriptions WHERE user_id = 'u1'").get().e === proEnd);
  check('Pro alone gives no Lab', !labRow((await (async () => { const w = await world(); await billing.activate(w.env, { ...order('pro'), user_id: 'u2' }, NOW); return w; })()).db, 'u2'));
  check('Lab is switched on only on top of an active Pro', (await billing.addonAllowed(b.env, 'u1', NOW)) === true && (await billing.addonAllowed(b.env, 'u3', NOW)) === false);
}

console.log('\nWho may own a workspace');
{
  const { env } = await world();
  check('a Lab account may own one, and it is a solo one', (await access.canOwn(env, 'u1')) === true && (await access.isSolo(env, 'u1')) === true);
  check('Pro alone may not', (await access.canOwn(env, 'u2')) === false && (await access.isSolo(env, 'u2')) === false);
  check('Cowork is a team workspace, not a solo one', (await access.canOwn(env, 'u3')) === true && (await access.isSolo(env, 'u3')) === false);
  const w = await world();
  w.db.prepare("INSERT INTO lab_pass (user_id, status, current_period_end) VALUES ('u3', 'active', NULL)").run();
  check('Cowork and Lab together: a team workspace', (await access.isSolo(w.env, 'u3')) === false);
  const e = await world();
  e.db.prepare("UPDATE lab_pass SET current_period_end = ? WHERE user_id = 'u1'").run(NOW - 10);
  check('a Lab that has ended is nothing', (await access.canOwn(e.env, 'u1')) === false);
  const c = await world();
  c.db.prepare("UPDATE lab_pass SET status = 'canceled' WHERE user_id = 'u1'").run();
  check('a switched-off Lab is nothing', (await access.canOwn(c.env, 'u1')) === false);
  const m = await world();
  check('the closed Cowork module stays shut for Pro alone and opens for Lab', (await exc.modulesOffFor(m.env, 'u2', ['cowork'])).length === 1 && (await exc.modulesOffFor(m.env, 'u1', ['cowork'])).length === 0);
}

console.log('\nA workspace of one person');
{
  const { db, env, call } = await world();
  const no = await call(wsApi.onRequestPost, 'u2', '/api/cowork/workspace', 'POST', { name: 'Nope' });
  check('Pro alone cannot create a workspace (402)', no.status === 402);
  const g0 = await call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('the Lab owner is told it is a solo workspace they may create', g0.body.canCreate === true && g0.body.soloOnly === true);
  const made = await call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'My lab' });
  check('a Lab account creates its workspace', made.status === 201);
  const g = await call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('the workspace says it is solo, active, and not paused', g.body.solo === true && g.body.frozen === false && g.body.plan.active === true);
  const inv = await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user2@example.com', role: 'editor' });
  check('it cannot invite anybody (409, team only)', inv.status === 409 && inv.body.code === 'team_only');
  check('it cannot make clients (409)', (await call(clientsApi.onRequestPost, 'u1', '/api/cowork/clients', 'POST', { name: 'Acme' })).status === 409 && (await call(clientsApi.onRequestGet, 'u1', '/api/cowork/clients')).status === 409);
  check('it cannot make client links (409)', (await call(linksApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [] })).status === 409);

  // a draft goes straight to the schedule: the steps in between are taken on its own
  const soon = NOW + 3 * 86400;
  const it = (await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { content: 'Autumn menu is live', channelIds: [CH], scheduledAt: soon })).body.id;
  const sch = await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id: it, action: 'schedule' });
  const st = db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(it).status;
  const log = db.prepare('SELECT action FROM workspace_log WHERE item_id = ? ORDER BY rowid').all(it).map((r) => r.action).join(',');
  check('scheduling a draft walks the steps itself, and the history shows them', (st === 'approved' || st === 'scheduled') && /submitted,approved/.test(log));
  const none = (await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { content: 'No time chosen', channelIds: [CH] })).body.id;
  const early = await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id: none, action: 'schedule' });
  check('a draft without a time is refused and stays a draft', early.status === 400 && db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(none).status === 'draft');
  void sch;

  // when the Lab pass ends the workspace is paused, everything is kept
  db.prepare("UPDATE lab_pass SET status = 'canceled' WHERE user_id = 'u1'").run();
  const p = await call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('after the Lab ends the workspace is paused, not deleted', p.body.frozen === true && p.body.workspace.name === 'My lab');
  void env;
}

console.log('\nA team workspace is not affected');
{
  const { env, call } = await world();
  const made = await call(wsApi.onRequestPost, 'u3', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  check('a Cowork account makes a workspace as before', made.status === 201);
  const g = await call(wsApi.onRequestGet, 'u3', '/api/cowork/workspace');
  check('it is not solo and may invite', g.body.solo === false && (await call(invApi.onRequestPost, 'u3', '/api/cowork/invites', 'POST', { email: 'user2@example.com', role: 'editor' })).status === 201);
  void env;
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
