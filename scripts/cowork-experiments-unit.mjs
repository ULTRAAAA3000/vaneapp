#!/usr/bin/env node
/** Experiments (the same idea two ways).   npm run test:unit */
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
  `export * as expApi from '${root}/functions/api/cowork/experiments.ts';`,
  `export * as xlib from '${root}/functions/api/lib/workspaceexperiments.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, expApi, xlib, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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






console.log('\nExperiments');
{
  const { db, call } = await world();
  const now = Math.floor(Date.now() / 1000);
  const exp = (who, b) => call(expApi.onRequestPost, who, '/api/cowork/experiments', 'POST', b);
  check('a viewer cannot start one (403)', (await exp('u3', { name: 'x', aLabel: 'a', bLabel: 'b' })).status === 403);
  check('names and two different labels are required', (await exp('u2', { name: ' ', aLabel: 'a', bLabel: 'b' })).status === 400 && (await exp('u2', { name: 'x', aLabel: 'Same', bLabel: 'same' })).status === 400);
  const e = await exp('u2', { name: 'Picture or not', question: 'Do posts with a picture get more reactions?', aLabel: 'Text only', bLabel: 'With picture' });
  check('an editor starts an experiment (201)', e.status === 201);
  const ids = [];
  for (let i = 0; i < 8; i++) { const it = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ content: `Variant post ${i}` })); ids.push(it.body.id); }
  const add = (who, itemId, variant, experimentId = e.body.id) => exp(who, { action: 'add', experimentId, itemId, variant });
  check('a post is put on a side', (await add('u2', ids[0], 'a')).status === 200);
  check('only a or b', (await add('u2', ids[1], 'c')).status === 400);
  check('a post cannot sit in two experiments (409)', (async () => true)() && (await (async () => { const e2 = await exp('u2', { name: 'Other', aLabel: 'x', bLabel: 'y' }); return (await add('u2', ids[0], 'a', e2.body.id)).status; })()) === 409);
  check('someone else\'s post cannot be added by another editor (403)', (await add('u4', ids[1], 'a')).status === 403);
  check('the owner can', (await add('u1', ids[1], 'b')).status === 200);
  const view = () => call(expApi.onRequestGet, 'u1', '/api/cowork/experiments');
  let x = (await view()).body.experiments.find((q) => q.id === e.body.id);
  check('without results it waits, and says how much is missing', x.verdict.state === 'waiting' && /0 of 3/.test(x.verdict.text) && x.a.posts === 1 && x.b.posts === 1);
  // results: make the items sent with metrics
  const send = (itemId, reactions) => { const g = crypto.randomUUID(), p = crypto.randomUUID(); db.prepare("UPDATE workspace_items SET group_id = ?, status = 'scheduled' WHERE id = ?").run(g, itemId); db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u1', ?, 'x', ?, 'sent', ?)").run(p, g, CH, now - 7200, now - 7200); db.prepare("INSERT INTO post_metrics (post_id, stage, taken_at, views, likes, replies, reposts) VALUES (?, 2, ?, 100, ?, 0, 0)").run(p, now, reactions); };
  for (let i = 2; i < 8; i++) await add('u2', ids[i], i < 5 ? 'a' : 'b').then(async (r) => { if (r.status !== 200) await add('u1', ids[i], i < 5 ? 'a' : 'b'); });
  [0, 2, 3, 4].forEach((i, k) => send(ids[i], [4, 5, 6, 5][k]));
  [1, 5, 6, 7].forEach((i, k) => send(ids[i], [9, 8, 10, 9][k]));
  x = (await view()).body.experiments.find((q) => q.id === e.body.id);
  check('with 3+ measured posts a side it gives a verdict that leans, and is not called proof', x.verdict.state === 'leans' && x.verdict.winner === 'b' && /lean, not proof/.test(x.verdict.text) && x.a.measured === 4 && x.b.measured === 4, JSON.stringify(x.verdict));
  // a tie
  const t = await exp('u1', { name: 'Tie', aLabel: 'One', bLabel: 'Two' });
  const more = [];
  for (let i = 0; i < 6; i++) { const it = await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', draft({ content: `Tie ${i}` })); more.push(it.body.id); await add('u1', it.body.id, i < 3 ? 'a' : 'b', t.body.id); send(it.body.id, 6); }
  check('a small gap is "no clear difference"', (await view()).body.experiments.find((q) => q.id === t.body.id).verdict.state === 'no_difference');
  check('the judge itself: too few on one side is always waiting', xlib.judge({ label: 'A', posts: 9, measured: 9, median: 50 }, { label: 'B', posts: 2, measured: 2, median: 1 }).state === 'waiting');
  check('a post can be taken out', (await exp('u1', { action: 'remove', itemId: more[0] })).status === 200 && (await exp('u1', { action: 'remove', itemId: more[0] })).status === 404);
  check('posts stay when an experiment is deleted', (await call(expApi.onRequestDelete, 'u1', `/api/cowork/experiments?id=${t.body.id}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_items WHERE id = ?').get(more[1]).n === 1);
  check('deleting a post leaves the experiment', (db.prepare('DELETE FROM workspace_items WHERE id = ?').run(ids[0]), (await view()).body.experiments.find((q) => q.id === e.body.id).a.posts === 3));
  check('nothing was scheduled by any of this', db.prepare("SELECT COUNT(*) n FROM posts WHERE status = 'scheduled'").get().n === 0);
  check('a stranger has no workspace (404)', (await call(expApi.onRequestGet, 'u5', '/api/cowork/experiments')).status === 404);
}

console.log('\nThe page');
{
  const js = readFileSync('public/assets/workspace-experiments.js', 'utf8');
  check('the page says what a verdict is, and that nothing is posted for you', /lean/.test(js) && /nothing is posted for you/.test(js) && /\/api\/cowork\/experiments/.test(js));
  check('it is loaded by the workspace', readFileSync('public/workspace.html', 'utf8').includes('/assets/workspace-experiments.js'));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
