#!/usr/bin/env node
/** Workspace tasks, campaigns and goals.   npm run test:unit */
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
  `export * as planApi from '${root}/functions/api/cowork/plan.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, taskApi, planApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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



console.log('\nTasks');
{
  const { db, call } = await world();
  const task = (who, b) => call(taskApi.onRequestPost, who, '/api/cowork/tasks', 'POST', b);
  const patch = (who, id, b) => call(taskApi.onRequestPatch, who, '/api/cowork/tasks', 'PATCH', { id, ...b });
  const a = await task('u2', { title: 'Shoot the roasting reel', notes: 'Tuesday morning', assigneeId: 'u4', due: '2026-12-20' });
  check('an editor adds a task for a colleague (201)', a.status === 201);
  check('a viewer cannot (403)', (await task('u3', { title: 'x' })).status === 403);
  check('a title is required, a bad date and a stranger as assignee are refused', (await task('u2', { title: ' ' })).status === 400 && (await task('u2', { title: 'x', due: '2026-02-31' })).status === 400 && (await task('u2', { title: 'x', assigneeId: 'u5' })).status === 400);
  const list = (await call(taskApi.onRequestGet, 'u3', '/api/cowork/tasks')).body;
  check('everybody sees the tasks with who and when', list.tasks.length === 1 && list.tasks[0].assigneeEmail === 'user4@example.com' && list.tasks[0].due === '2026-12-20' && list.tasks[0].status === 'todo');
  const id = a.body.id;
  check('the assignee moves it along', (await patch('u4', id, { status: 'doing' })).status === 200 && db.prepare('SELECT status FROM workspace_tasks').get().status === 'doing');
  check('someone else who may only view cannot move it (403)', (await patch('u3', id, { status: 'done' })).status === 403);
  const b = await task('u1', { title: 'Review the plan', assigneeId: 'u3' });
  check('a viewer can tick off their own task', (await patch('u3', b.body.id, { status: 'done' })).status === 200);
  check('but not reassign it (403)', (await patch('u3', b.body.id, { assigneeId: 'u1' })).status === 403);
  check('an editor changes anything and can clear a date', (await patch('u2', id, { title: 'Shoot reel v2', due: null, assigneeId: null })).status === 200 && db.prepare('SELECT title, due, assignee_id FROM workspace_tasks WHERE id = ?').get(id).due === null);
  check('an unknown status is refused', (await patch('u2', id, { status: 'weird' })).status === 400);
  const it = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft());
  check('a task can point to a post, but not to one that is not there', (await patch('u2', id, { itemId: it.body.id })).status === 200 && (await patch('u2', id, { itemId: '66666666-6666-4666-8666-666666666666' })).status === 400);
  check('done tasks sort last', (await call(taskApi.onRequestGet, 'u1', '/api/cowork/tasks')).body.tasks.at(-1).status === 'done');
  check('a viewer cannot delete (403)', (await call(taskApi.onRequestDelete, 'u3', `/api/cowork/tasks?id=${id}`, 'DELETE')).status === 403);
  check('an editor deletes', (await call(taskApi.onRequestDelete, 'u2', `/api/cowork/tasks?id=${id}`, 'DELETE')).status === 200);
  check('a stranger has no workspace (404)', (await call(taskApi.onRequestGet, 'u5', '/api/cowork/tasks')).status === 404);
  db.prepare("DELETE FROM workspace_members WHERE user_id = 'u3'").run(); db.prepare("DELETE FROM users WHERE id = 'u3'").run();
  check('a task stays when its assignee is deleted, unassigned', db.prepare('SELECT COUNT(*) n, MAX(assignee_id) a FROM workspace_tasks').get().n === 1 && db.prepare('SELECT assignee_id FROM workspace_tasks').get().assignee_id === null);
  db.prepare("UPDATE subscriptions SET current_period_end = 1, status = 'canceled' WHERE user_id = 'u1'").run();
  check('while the workspace is paused nothing can be added (402) but it can be read', (await task('u1', { title: 'late' })).status === 402 && (await call(taskApi.onRequestGet, 'u1', '/api/cowork/tasks')).status === 200);
}

console.log('\nCampaigns and goals');
{
  const { db, call } = await world();
  const plan = (who, b) => call(planApi.onRequestPost, who, '/api/cowork/plan', 'POST', b);
  const c = await plan('u2', { kind: 'campaign', name: 'Winter menu', starts: '2026-12-01', ends: '2026-12-24', color: 'blue', note: 'Hot drinks' });
  check('an editor plans a campaign (201)', c.status === 201);
  check('a viewer cannot (403)', (await plan('u3', { kind: 'campaign', name: 'x', starts: '2026-12-01', ends: '2026-12-02' })).status === 403);
  check('it cannot end before it starts, and dates must be real', (await plan('u2', { kind: 'campaign', name: 'x', starts: '2026-12-10', ends: '2026-12-01' })).status === 400 && (await plan('u2', { kind: 'campaign', name: 'x', starts: 'soon', ends: '2026-12-01' })).status === 400);
  check('an unknown kind is refused', (await plan('u2', { kind: 'weird' })).status === 400);
  const g = await plan('u2', { kind: 'goal', title: 'Publish 20 posts', target: 20, current: 3, unit: 'posts', due: '2026-12-31', campaignId: c.body.id });
  check('a goal with a target (201)', g.status === 201);
  check('negative or fractional-nonsense numbers are refused', (await plan('u2', { kind: 'goal', title: 'x', target: -1 })).status === 400 && (await plan('u2', { kind: 'goal', title: 'x', target: 'many' })).status === 400);
  check('a campaign of nowhere is refused', (await plan('u2', { kind: 'goal', title: 'x', target: 1, campaignId: '55555555-5555-4555-8555-555555555555' })).status === 400);
  const got = (await call(planApi.onRequestGet, 'u3', '/api/cowork/plan')).body;
  check('everybody reads the plan', got.campaigns.length === 1 && got.campaigns[0].name === 'Winter menu' && got.goals[0].current === 3 && got.goals[0].campaignId === c.body.id);
  const upd = (who, b) => call(planApi.onRequestPatch, who, '/api/cowork/plan', 'PATCH', b);
  check('progress can be updated without resending the rest', (await upd('u2', { kind: 'goal', id: g.body.id, current: 9 })).status === 200 && db.prepare('SELECT title, current, target FROM workspace_goals').get().current === 9 && db.prepare('SELECT target FROM workspace_goals').get().target === 20);
  check('a campaign can be moved', (await upd('u2', { kind: 'campaign', id: c.body.id, ends: '2026-12-31' })).status === 200 && db.prepare('SELECT ends, name FROM workspace_campaigns').get().ends === '2026-12-31');
  check('a viewer cannot change it (403)', (await upd('u3', { kind: 'goal', id: g.body.id, current: 20 })).status === 403);
  check('a task can sit inside a campaign', (await call(taskApi.onRequestPost, 'u2', '/api/cowork/tasks', 'POST', { title: 'Plan visuals', campaignId: c.body.id })).status === 201);
  check('deleting a campaign keeps its goals and tasks', (await call(planApi.onRequestDelete, 'u2', `/api/cowork/plan?kind=campaign&id=${c.body.id}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_goals').get().n === 1 && db.prepare('SELECT campaign_id FROM workspace_tasks').get().campaign_id === null);
  check('a goal is deleted', (await call(planApi.onRequestDelete, 'u2', `/api/cowork/plan?kind=goal&id=${g.body.id}`, 'DELETE')).status === 200);
  check('a stranger has no workspace (404)', (await call(planApi.onRequestGet, 'u5', '/api/cowork/plan')).status === 404);
}

console.log('\nThe pages');
{
  const read = (f) => readFileSync(f, 'utf8');
  const html = read('public/workspace.html');
  for (const f of ['ideas', 'map', 'tasks', 'plan', 'clients', 'library']) check(`workspace.html loads workspace-${f}.js`, html.includes(`/assets/workspace-${f}.js`));
  check('tasks call the tasks API and let people tick their own', /\/api\/cowork\/tasks/.test(read('public/assets/workspace-tasks.js')) && /data-tick/.test(read('public/assets/workspace-tasks.js')));
  check('the plan reads campaigns, goals and tasks', /\/api\/cowork\/plan/.test(read('public/assets/workspace-plan.js')) && /\/api\/cowork\/tasks/.test(read('public/assets/workspace-plan.js')));
  check('clients are owner-only and the report link is shown once', /roles: \['owner'\]/.test(read('public/assets/workspace-clients.js')) && /shown only once/.test(read('public/assets/workspace-clients.js')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
