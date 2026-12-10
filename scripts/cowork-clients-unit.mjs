#!/usr/bin/env node
/** Cowork phase 5: clients inside a workspace and their read-only report links.   npm run test:unit */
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
  `export * as clApi from '${root}/functions/api/cowork/clients.ts';`,
  `export * as repApi from '${root}/functions/api/cowork/client-report.ts';`,
  `export * as procApi from '${root}/functions/api/cowork/process.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, mediaApi, procApi, clApi, repApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
const now = Math.floor(Date.now() / 1000);
console.log('\nClients');
{
  const { db, env, call } = await world();
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?1, 'u1', 'bluesky', '@second', 'x')").run(CH2);
  const cl = (who, body) => call(clApi.onRequestPost, who, '/api/cowork/clients', 'POST', body);
  const a = await cl('u1', { name: 'Cafe Aroma', channelIds: [CH] });
  check('the owner adds a client (201)', a.status === 201);
  check('an editor cannot (403)', (await cl('u2', { name: 'X', channelIds: [CH] })).status === 403);
  check('a channel of somebody else is refused (400)', (await cl('u1', { name: 'Evil', channelIds: ['22222222-2222-4222-8222-222222222222'] })).status === 400);
  check('a client needs a name and a channel', (await cl('u1', { name: ' ', channelIds: [CH] })).status === 400 && (await cl('u1', { name: 'Empty', channelIds: [] })).status === 400);
  check('the same name twice is refused (409)', (await cl('u1', { name: 'cafe aroma', channelIds: [CH2] })).status === 409);
  const b = await cl('u1', { name: 'Bar Nord', channelIds: [CH2] });
  check('a logo must come from the Library', (await cl('u1', { name: 'Logo', channelIds: [CH2], logoUrl: 'https://vaneapp.dev/api/media/nope.png' })).status === 400);
  const list = (await call(clApi.onRequestGet, 'u1', '/api/cowork/clients')).body;
  check('the list shows both clients and the owner channels, never credentials', list.clients.length === 2 && list.channels.length === 2 && !JSON.stringify(list).includes('credentials'));
  check('a member cannot list (403)', (await call(clApi.onRequestGet, 'u2', '/api/cowork/clients')).status === 403);

  // posts per client
  const mk = (who, body) => call(itemApi.onRequestPost, who, '/api/cowork/items', 'POST', body);
  await mk('u1', draft()); await mk('u1', draft({ channelIds: [CH2] })); await mk('u1', draft({ channelIds: [CH, CH2] })); await mk('u1', draft({ channelIds: [] }));
  const only = (await call(itemApi.onRequestGet, 'u1', `/api/cowork/items?client=${a.body.id}`)).body.items;
  check('the filter shows only posts wholly on the client channels', only.length === 1 && only[0].channelIds.join() === CH);
  check('no filter shows all four', (await call(itemApi.onRequestGet, 'u1', '/api/cowork/items')).body.items.length === 4);
  check('an unknown client is 404', (await call(itemApi.onRequestGet, 'u1', '/api/cowork/items?client=44444444-4444-4444-8444-444444444444')).status === 404);

  // results for the client
  const sent = (id, ch, text, at, likes, views) => { db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?1, ?1, 'u1', ?2, ?3, ?4, 'sent', ?4)").run(id, ch, text, at); db.prepare('INSERT INTO post_metrics (post_id, stage, taken_at, views, likes, replies, reposts) VALUES (?1, 2, ?2, ?3, ?4, 0, 0)').run(id, at + 90000, views, likes); };
  sent('a1', CH, 'Our autumn menu is here', now - 3 * 86400, 12, null);
  sent('a2', CH, 'Come for the coffee', now - 5 * 86400, 2, null);
  sent('b1', CH2, 'SECRET of the other client', now - 2 * 86400, 99, 500);
  db.prepare("UPDATE workspace_items SET status = 'approved', scheduled_at = ?1 WHERE channel_ids = ?2").run(now + 2 * 86400, JSON.stringify([CH]));
  const lk = await cl('u1', { action: 'report_link', clientId: a.body.id, days: 30 });
  check('a report link is made (201), the token is in the #fragment', lk.status === 201 && /\/client-report#[0-9a-f]{64}$/.test(lk.body.link));
  const token = lk.body.link.split('#')[1];
  const view = (t) => repApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client-report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t }) }), env }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const r = await view(token);
  const rep = r.body?.report;
  check('the client sees their own results', r.status === 200 && rep.client.name === 'Cafe Aroma' && rep.published === 2 && rep.networks[0].network === 'telegram' && rep.networks[0].reactions === 14);
  check('best post first', rep.best[0].text === 'Our autumn menu is here');
  check('coming up shows the approved post of this client only', rep.comingUp.length === 1);
  const txt = JSON.stringify(r.body);
  check('nothing of another client, no e-mail, no ids of channels, no credentials', !txt.includes('SECRET') && !txt.includes('@example.com') && !txt.includes(CH) && !txt.includes('credentials'));
  check('the "what worked" part is only for Analytics Pro owners', rep.whatWorked === null);
  db.prepare("INSERT INTO analytics_subscriptions (user_id, status, current_period_end) VALUES ('u1', 'active', ?1)").run(now + 86400 * 20);
  check('an owner with Analytics Pro gets it (too few posts: an empty list and a note)', Array.isArray((await view(token)).body.report.whatWorked));
  check('a wrong token is 404', (await view('f'.repeat(64))).status === 404 && (await view('nope')).status === 404);
  check('a revoked link is 404', (await call(clApi.onRequestDelete, 'u1', `/api/cowork/clients?linkId=${lk.body.id}`, 'DELETE')).status === 200 && (await view(token)).status === 404);
  const lk2 = await cl('u1', { action: 'report_link', clientId: a.body.id });
  const t2 = lk2.body.link.split('#')[1];
  db.prepare("UPDATE subscriptions SET status = 'canceled', current_period_end = ?1 WHERE user_id = 'u1'").run(now - 86400);
  check('a paused workspace shows nothing (402)', (await view(t2)).status === 402);
  db.prepare("UPDATE subscriptions SET status = 'active', current_period_end = ?1 WHERE user_id = 'u1'").run(now + 86400 * 20);
  check('deleting a client removes its links', (await call(clApi.onRequestDelete, 'u1', `/api/cowork/clients?id=${a.body.id}`, 'DELETE')).status === 200 && (await view(t2)).status === 404 && db.prepare('SELECT COUNT(*) n FROM client_report_links').get().n === 0);
  check('the posts stay', db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 4);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
