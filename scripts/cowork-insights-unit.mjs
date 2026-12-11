#!/usr/bin/env node
/** Findings to tasks and the team playbook.   npm run test:unit */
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
  `export * as taskApi from '${root}/functions/api/cowork/tasks.ts';`,
  `export * as findApi from '${root}/functions/api/cowork/insights.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, taskApi, findApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
console.log('\nFindings, tasks, playbook');
{
  const { db, call } = await world();
  const now = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'bluesky', 'second.bsky', 'x')").run(CH2);
  for (let i = 0; i < 36; i++) {
    const q = i % 2 === 0, id = `7${String(i).padStart(7, '0')}-1111-4111-8111-111111111111`, t = now - (i + 2) * 86400;
    db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u1', ?, ?, ?, 'sent', ?)").run(id, id, CH2, q ? `Which roast do you pick on a Monday? ${i}` : `We roasted a new batch on day ${i}.`, t, t);
    db.prepare("INSERT INTO post_metrics (post_id, stage, taken_at, views, likes, replies, reposts) VALUES (?, 2, ?, 300, ?, ?, 0)").run(id, t + 86400, q ? 20 + (i % 5) : 3 + (i % 3), q ? 6 : 1);
  }
  const get = (who) => call(findApi.onRequestGet, who, '/api/cowork/insights');
  const act = (who, b) => call(findApi.onRequestPost, who, '/api/cowork/insights', 'POST', b);
  check('without Analytics Pro on the owner the findings are closed, but the call works', (await get('u1')).body.pro === false && (await get('u1')).body.findings === null);
  check('and nothing can be made from them (402)', (await act('u1', { action: 'keep', insightId: 'x' })).status === 402);
  db.prepare("INSERT INTO analytics_subscriptions (user_id, status, current_period_end) VALUES ('u1', 'active', ?)").run(now + 86400 * 30);
  const f = (await get('u2')).body;
  check('with Pro an editor sees the findings, computed on the owner\'s numbers', f.pro === true && f.findings && f.findings.enough === true && f.findings.insights.length > 0, JSON.stringify(f.findings && f.findings.note));
  const first = f.findings && f.findings.insights[0];
  check('a viewer gets the playbook but no findings', (await get('u3')).body.canSee === false && (await get('u3')).body.findings === null);
  check('an unknown finding is refused (404), and a viewer cannot act (403)', (await act('u2', { action: 'task', insightId: 'nope:nope' })).status === 404 && (await act('u3', { action: 'task', insightId: first.id })).status === 403);
  const t = await act('u2', { action: 'task', insightId: first.id, assigneeId: 'u4', due: '2026-12-30' });
  const row = db.prepare('SELECT title, notes, assignee_id, due, status FROM workspace_tasks').get();
  check('a finding becomes a task for a person, written by the server', t.status === 201 && row.assignee_id === 'u4' && row.due === '2026-12-30' && row.status === 'todo' && row.title.startsWith('Try: ') && row.notes.includes(first.claim));
  check('it posts nothing and schedules nothing', db.prepare('SELECT COUNT(*) n FROM posts WHERE status = ?').get('scheduled').n === 0 && db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 0);
  check('a stranger as assignee is refused', (await act('u2', { action: 'task', insightId: first.id, assigneeId: 'u5' })).status === 400);
  check('a finding can be kept in the playbook (201), once', (await act('u2', { action: 'keep', insightId: first.id })).status === 201 && (await act('u4', { action: 'keep', insightId: first.id })).status === 201 && db.prepare('SELECT COUNT(*) n FROM workspace_playbook').get().n === 1);
  const pb = (await get('u3')).body.playbook;
  check('everybody reads the playbook, with the numbers it rests on', pb.length === 1 && pb[0].claim === first.claim && pb[0].n > 0 && /^[a-z]+$/.test(pb[0].confidence));
  check('a viewer cannot remove an entry (403)', (await call(findApi.onRequestDelete, 'u3', `/api/cowork/insights?id=${pb[0].id}`, 'DELETE')).status === 403);
  check('an editor removes it', (await call(findApi.onRequestDelete, 'u2', `/api/cowork/insights?id=${pb[0].id}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_playbook').get().n === 0);
  check('an editor limited to another channel sees no findings from this one', (() => { db.prepare("UPDATE workspace_members SET channel_ids = ? WHERE user_id = 'u4'").run(JSON.stringify([CH])); return true; })() && ((await get('u4')).body.findings?.insights ?? []).length === 0);
  check('a stranger has no workspace (404)', (await get('u5')).status === 404);
  db.prepare("DELETE FROM workspace_members WHERE user_id = 'u2'").run(); db.prepare("DELETE FROM users WHERE id = 'u2'").run();
  check('the playbook survives its author leaving', (await act('u1', { action: 'keep', insightId: first.id })).status === 201 && (db.prepare("UPDATE workspace_playbook SET saved_by = NULL").run(), (await get('u1')).body.playbook[0].savedByEmail === null));
}

console.log('\nThe page');
{
  const js = readFileSync('public/assets/workspace-insights.js', 'utf8');
  check('the page offers a task and the playbook, and says it is a signal, not a promise', /data-task/.test(js) && /data-keep/.test(js) && /signal, not a promise/.test(js));
  check('it is loaded by the workspace', readFileSync('public/workspace.html', 'utf8').includes('/assets/workspace-insights.js'));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
