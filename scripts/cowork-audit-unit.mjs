#!/usr/bin/env node
/** The audit of 2026-12-11: floods, races, conflicts, rights, leaks.   npm run test:unit */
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
  `export * as delApi from '${root}/functions/api/auth/delete.ts';`,
  `export * as linkApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as comApi2 from '${root}/functions/api/cowork/comments.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as presApi from '${root}/functions/api/cowork/presence.ts';`,
  `export * as taskApi from '${root}/functions/api/cowork/tasks.ts';`,
  `export * as insApi from '${root}/functions/api/cowork/insights.ts';`,
  `export * as expApi from '${root}/functions/api/cowork/experiments.ts';`,
  `export * as mapApi from '${root}/functions/api/cowork/map.ts';`,
  `export * as ideaApi from '${root}/functions/api/cowork/ideas.ts';`,
  `export * as planApi from '${root}/functions/api/cowork/plan.ts';`,
  `export * as wsLib from '${root}/functions/api/lib/workspace.ts';`,
  `export * as noteLib from '${root}/functions/api/lib/workspacenotify.ts';`,
  `export * as limLib from '${root}/functions/api/lib/workspacelimits.ts';`,
  `export * as delLib from '${root}/functions/api/lib/accountdelete.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { taskApi, insApi, expApi, mapApi, ideaApi, planApi, wsLib, noteLib, limLib, delLib, presApi, wsApi, invApi, itemApi, delApi, linkApi, comApi2, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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






const post = (call, who, b) => call(presApi.onRequestPost, who, '/api/cowork/presence', 'POST', b);
console.log('\n1 · comments cannot flood');
{
  const { db, call, env } = await world();
  const it = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft());
  const id = it.body.id;
  let last = 0;
  for (let i = 0; i < 41; i++) last = (await call(comApi.onRequestPost, 'u3', '/api/cowork/comments', 'POST', { itemId: id, body: `c${i}` })).status;
  check('a viewer gets a stop after 40 comments an hour (429)', last === 429);
  check('the other people are not stopped by it', (await call(comApi.onRequestPost, 'u2', '/api/cowork/comments', 'POST', { itemId: id, body: 'hi' })).status === 201);
  check('a post that has 300 comments takes no more', (db.prepare("UPDATE rate_limits SET count = 0"), db.exec(`INSERT INTO workspace_comments (id, item_id, author_id, body) SELECT 'x' || value, '${id}', 'u2', 'bulk' FROM (WITH RECURSIVE s(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM s WHERE value < 300) SELECT value FROM s)`), (await call(comApi.onRequestPost, 'u2', '/api/cowork/comments', 'POST', { itemId: id, body: 'more' })).status === 409));
  const fresh = crypto.randomUUID(), ok1 = await limLib.mayNotifyComment(env, fresh), ok2 = await limLib.mayNotifyComment(env, fresh);
  check('a burst of comments sends the owner one message, not one per comment', ok1 === true && ok2 === false);
  const g = await call(itemApi.onRequestGet, 'u1', `/api/cowork/items?id=${id}`);
  check('the reply carries at most 300 comments', g.body.comments.length === 300);
}

console.log('\n2 · presence is cheap and cannot be forged');
{
  const { db, call } = await world();
  const idea = await call(ideaApi.onRequestPost, 'u2', '/api/cowork/ideas', 'POST', { title: 'An idea' });
  const node = await call(mapApi.onRequestPost, 'u2', '/api/cowork/map', 'POST', { action: 'node', label: 'N' });
  await post(call, 'u2', { view: 'map', node: node.body.id, nx: 30, ny: 30, x: 10, y: 10 });
  const r1 = db.prepare("SELECT * FROM workspace_presence WHERE user_id = 'u2'").get();
  check('a real node of the workspace is kept', r1.node === node.body.id && r1.nx === 30);
  db.prepare("UPDATE workspace_presence SET updated_at = updated_at - 2 WHERE user_id = 'u2'").run();
  const before = db.prepare("SELECT updated_at FROM workspace_presence WHERE user_id = 'u2'").get().updated_at;
  await post(call, 'u2', { view: 'map', node: node.body.id, nx: 30, ny: 30, x: 10, y: 10 });
  check('an unchanged heartbeat writes nothing', db.prepare("SELECT updated_at FROM workspace_presence WHERE user_id = 'u2'").get().updated_at === before);
  await post(call, 'u2', { view: 'map', node: '11111111-1111-4111-8111-111111111199', typing: true });
  check('a node that is not in this workspace is dropped', db.prepare("SELECT node FROM workspace_presence WHERE user_id = 'u2'").get().node === '');
  await post(call, 'u3', { view: 'map', node: node.body.id, nx: 999, ny: 999, typing: true });
  const v = db.prepare("SELECT * FROM workspace_presence WHERE user_id = 'u3'").get();
  check('a viewer is never shown holding a node or editing', v.node === '' && v.nx === null && v.typing === 0);
  await post(call, 'u2', { view: 'constructor', item: 'x' });
  check('an unknown section name is dropped', db.prepare("SELECT view FROM workspace_presence WHERE user_id = 'u2'").get().view === '');
  const a = (await call(presApi.onRequestGet, 'u1', '/api/cowork/presence')).body.rev;
  await call(ideaApi.onRequestPost, 'u3', '/api/cowork/ideas', 'POST', { action: 'vote', id: idea.body.id });
  const b = (await call(presApi.onRequestGet, 'u1', '/api/cowork/presence')).body.rev;
  check('a vote moves the fingerprint, so the board reloads', a !== b);
  await call(ideaApi.onRequestPost, 'u3', '/api/cowork/ideas', 'POST', { action: 'comment', id: idea.body.id, body: 'yes' });
  check('so does a comment on an idea', (await call(presApi.onRequestGet, 'u1', '/api/cowork/presence')).body.rev !== b);
}

console.log('\n3 · two people editing');
{
  const { call } = await world();
  const it = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ content: 'v1' }));
  const g1 = await call(itemApi.onRequestGet, 'u2', `/api/cowork/items?id=${it.body.id}`);
  const seen = g1.body.item.updatedAt;
  await new Promise((r) => setTimeout(r, 1100));
  await call(itemApi.onRequestPatch, 'u1', '/api/cowork/items', 'PATCH', { id: it.body.id, ...draft({ content: 'owner edit' }) });
  const late = await call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id: it.body.id, ifUpdated: seen, ...draft({ content: 'stale edit' }) });
  check('a post saved from an old view is refused (409), not overwritten', late.status === 409 && late.body.code === 'changed');
  const now = (await call(itemApi.onRequestGet, 'u2', `/api/cowork/items?id=${it.body.id}`)).body.item;
  check('the owner’s text is still there', now.content === 'owner edit');
  check('a save from the current view works', (await call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id: it.body.id, ifUpdated: now.updatedAt, ...draft({ content: 'fine' }) })).status === 200);

  const idea = await call(ideaApi.onRequestPost, 'u2', '/api/cowork/ideas', 'POST', { title: 'T1', body: 'B1' });
  await call(ideaApi.onRequestPatch, 'u1', '/api/cowork/ideas', 'PATCH', { id: idea.body.id, x: 200, y: 200 });
  const moved = await call(ideaApi.onRequestPatch, 'u2', '/api/cowork/ideas', 'PATCH', { id: idea.body.id, title: 'T2', body: 'B1', color: 'yellow', was: { title: 'T1', body: 'B1', color: 'yellow' } });
  check('somebody only moved the sticky: editing its text is not a conflict', moved.status === 200);
  await call(ideaApi.onRequestPatch, 'u1', '/api/cowork/ideas', 'PATCH', { id: idea.body.id, title: 'Owner title' });
  const clash = await call(ideaApi.onRequestPatch, 'u2', '/api/cowork/ideas', 'PATCH', { id: idea.body.id, title: 'T3', was: { title: 'T2' } });
  check('somebody changed the title meanwhile: refused (409)', clash.status === 409);

  const t = await call(taskApi.onRequestPost, 'u2', '/api/cowork/tasks', 'POST', { title: 'Task 1' });
  await call(taskApi.onRequestPatch, 'u1', '/api/cowork/tasks', 'PATCH', { id: t.body.id, status: 'doing' });
  check('somebody only moved the task: renaming it is fine', (await call(taskApi.onRequestPatch, 'u2', '/api/cowork/tasks', 'PATCH', { id: t.body.id, title: 'Task 1b', was: { title: 'Task 1' } })).status === 200);
  check('the title changed meanwhile: refused (409)', (await call(taskApi.onRequestPatch, 'u1', '/api/cowork/tasks', 'PATCH', { id: t.body.id, title: 'x', was: { title: 'Task 1' } })).status === 409);

  const n = await call(mapApi.onRequestPost, 'u2', '/api/cowork/map', 'POST', { action: 'node', label: 'A' });
  await call(mapApi.onRequestPatch, 'u1', '/api/cowork/map', 'PATCH', { id: n.body.id, label: 'B' });
  check('a node renamed meanwhile: refused (409)', (await call(mapApi.onRequestPatch, 'u2', '/api/cowork/map', 'PATCH', { id: n.body.id, label: 'C', was: { label: 'A' } })).status === 409);
  check('dragging it needs no check', (await call(mapApi.onRequestPatch, 'u2', '/api/cowork/map', 'PATCH', { id: n.body.id, x: 5, y: 5 })).status === 200);
}

console.log('\n5 · who may delete what');
{
  const { call } = await world();
  const t = await call(taskApi.onRequestPost, 'u2', '/api/cowork/tasks', 'POST', { title: 'Mine' });
  check('another editor cannot delete it (403)', (await call(taskApi.onRequestDelete, 'u4', `/api/cowork/tasks?id=${t.body.id}`, 'DELETE')).status === 403);
  check('its maker can', (await call(taskApi.onRequestDelete, 'u2', `/api/cowork/tasks?id=${t.body.id}`, 'DELETE')).status === 200);
  const t2 = await call(taskApi.onRequestPost, 'u2', '/api/cowork/tasks', 'POST', { title: 'Mine too' });
  check('the owner can delete anything', (await call(taskApi.onRequestDelete, 'u1', `/api/cowork/tasks?id=${t2.body.id}`, 'DELETE')).status === 200);
  const n = await call(mapApi.onRequestPost, 'u1', '/api/cowork/map', 'POST', { action: 'node', label: 'Owner node' });
  check('an editor cannot delete the owner’s map node (403)', (await call(mapApi.onRequestDelete, 'u2', `/api/cowork/map?id=${n.body.id}`, 'DELETE')).status === 403);
  const camp = await call(planApi.onRequestPost, 'u1', '/api/cowork/plan', 'POST', { kind: 'campaign', name: 'Winter', starts: '2026-12-01', ends: '2026-12-31' });
  check('an editor cannot delete the owner’s campaign', camp.status === 201 && (await call(planApi.onRequestDelete, 'u2', `/api/cowork/plan?kind=campaign&id=${camp.body.id}`, 'DELETE')).status === 403);
  const ex = await call(expApi.onRequestPost, 'u1', '/api/cowork/experiments', 'POST', { name: 'E', aLabel: 'A', bLabel: 'B' });
  check('an editor cannot delete the owner’s experiment', ex.status === 201 && (await call(expApi.onRequestDelete, 'u2', `/api/cowork/experiments?id=${ex.body.id}`, 'DELETE')).status === 403);
}

console.log('\n7 · numbers only for those who may see Analytics');
{
  const { db, call } = await world();
  const ex = await call(expApi.onRequestPost, 'u1', '/api/cowork/experiments', 'POST', { name: 'E', aLabel: 'A', bLabel: 'B' });
  const owner = await call(expApi.onRequestGet, 'u1', '/api/cowork/experiments');
  const viewer = await call(expApi.onRequestGet, 'u3', '/api/cowork/experiments');
  check('the owner sees the real verdict', owner.body.experiments[0].verdict.state === 'waiting');
  check('a viewer without Analytics sees no numbers', viewer.body.experiments[0].verdict.state === 'hidden' && viewer.body.experiments[0].a.median === null);
  const pbv = await call(insApi.onRequestGet, 'u3', '/api/cowork/insights');
  check('a viewer without Analytics gets no playbook lines', pbv.body.playbookHidden === true && pbv.body.playbook.length === 0);
  db.prepare("INSERT INTO workspace_settings (workspace_id, analytics_viewers) SELECT id, 1 FROM workspaces").run();
  check('with Analytics opened for viewers, they see the playbook again', (await call(insApi.onRequestGet, 'u3', '/api/cowork/insights')).body.playbookHidden === false);
  db.prepare("UPDATE workspace_members SET channel_ids = ?1 WHERE user_id = 'u2'").run(JSON.stringify([CH]));
  check('an editor limited to some channels gets no playbook', (await call(insApi.onRequestGet, 'u2', '/api/cowork/insights')).body.playbookHidden === true);
}

console.log('\n16 · the workspace answer');
{
  const { db, call } = await world();
  await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'newbie@example.com', role: 'viewer' });
  db.prepare("UPDATE workspace_members SET channel_ids = ?1 WHERE user_id = 'u2'").run(JSON.stringify([CH]));
  const v = await call(wsApi.onRequestGet, 'u3', '/api/cowork/workspace');
  const o = await call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace');
  check('seats used count the invitations for everybody', v.body.seats.used === o.body.seats.used && o.body.seats.used === 5);
  check('a viewer does not see who is limited to which channels', v.body.members.every((m) => m.channelIds === null) && v.body.invites.length === 0);
  check('the owner still does', o.body.members.some((m) => Array.isArray(m.channelIds)));
}

console.log('\n17–19 · races, damaged data, the board edge');
{
  const { db, call, env } = await world();
  const wid = db.prepare('SELECT id FROM workspaces').get().id;
  db.exec(`INSERT INTO workspace_items (id, workspace_id, author_id, content, channel_ids) SELECT 'i' || value, '${wid}', 'u1', 'x', '[]' FROM (WITH RECURSIVE s(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM s WHERE value < 199) SELECT value FROM s)`);
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', draft())));
  check('five posts at once at 199: exactly one gets in', rs.filter((r) => r.status === 201).length === 1 && db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 200);
  const w2 = await world();
  const idea = await w2.call(ideaApi.onRequestPost, 'u2', '/api/cowork/ideas', 'POST', { title: 'Once' });
  const both = await Promise.all([1, 2].map(() => w2.call(ideaApi.onRequestPost, 'u2', '/api/cowork/ideas', 'POST', { action: 'to_post', id: idea.body.id })));
  check('two clicks on "to post" make one draft', both.every((r) => r.status === 201) && both[0].body.itemId === both[1].body.itemId && w2.db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 1);
  const w3 = await world();
  const it = await w3.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ content: 'Hidden on purpose' }));
  w3.db.prepare("UPDATE workspace_members SET channel_ids = '{not json' WHERE user_id = 'u3'").run();
  check('damaged channel limits mean "no channel", never "every channel"', (await wsLib.allowedChannels(w3.env, w3.db.prepare('SELECT id FROM workspaces').get().id, 'u3', 'viewer')).length === 0);
  check('and the reply is not a 500', (await w3.call(itemApi.onRequestGet, 'u3', '/api/cowork/items')).status === 200);
  const i2 = await w3.call(ideaApi.onRequestPost, 'u2', '/api/cowork/ideas', 'POST', { title: 'Edge', x: -500, y: 99999 });
  const li = (await w3.call(ideaApi.onRequestGet, 'u2', '/api/cowork/ideas')).body.ideas[0];
  check('a sticky is kept on the board (no negative corner, no far away)', li.x === 0 && li.y <= 2100);
}

console.log('\n20 · the digest follows the owner’s clock');
{
  const { db, env } = await world();
  const wid = db.prepare('SELECT id FROM workspaces').get().id;
  db.prepare("INSERT INTO workspace_tasks (id, workspace_id, title, assignee_id, due, created_by) VALUES ('t1', ?, 'T', 'u2', '2026-12-11', 'u1')").run(wid);
  const now = Math.floor(Date.parse('2026-12-11T23:30:00Z') / 1000);
  const utc = await noteLib.memberDigest(env, wid, 'u2', now, 'UTC'), nz = await noteLib.memberDigest(env, wid, 'u2', now, 'Pacific/Auckland');
  check('due today by UTC, already late in Auckland', utc.late === 0 && nz.late === 1);
}

console.log('\n21 · an owner deleting the account is asked, and the team is warned');
{
  const { db, call, env } = await world();
  const refused = await call(delApi.onRequestPost, 'u1', '/api/auth/delete', 'POST', { confirm: 'user1@example.com' });
  check('the owner of a team is stopped once (409 workspace_has_members)', refused.status === 409 && refused.body.code === 'workspace_has_members' && db.prepare("SELECT COUNT(*) n FROM users WHERE id = 'u1'").get().n === 1);
  const done = await call(delApi.onRequestPost, 'u1', '/api/auth/delete', 'POST', { confirm: 'user1@example.com', teamOk: true });
  check('with the confirmation it goes through', done.status === 200 && db.prepare("SELECT COUNT(*) n FROM users WHERE id = 'u1'").get().n === 0);
  const w2 = await world();
  check('a plain member is not asked', (await w2.call(delApi.onRequestPost, 'u3', '/api/auth/delete', 'POST', { confirm: 'user3@example.com' })).status === 200);
}

console.log('\nPage policy');
{
  const h = readFileSync('public/_headers', 'utf8');
  for (const p of ['/workspace', '/approve', '/client-report', '/analytics']) check(`${p} runs no inline script`, new RegExp(`\\n${p}\\n(  [^\\n]+\\n)*  Content-Security-Policy: script-src 'self'`).test(h));
}
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
