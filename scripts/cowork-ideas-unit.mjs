#!/usr/bin/env node
/** Workspace ideas board and mind map.   npm run test:unit */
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
  `export * as ideaApi from '${root}/functions/api/cowork/ideas.ts';`,
  `export * as mapApi from '${root}/functions/api/cowork/map.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, ideaApi, mapApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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


console.log('\nIdeas');
{
  const { db, call } = await world();
  const idea = (who, body) => call(ideaApi.onRequestPost, who, '/api/cowork/ideas', 'POST', body);
  const a = await idea('u2', { title: 'Behind the scenes reel', body: 'Show the roasting', color: 'pink', x: 120, y: 80 });
  check('an editor adds an idea (201)', a.status === 201);
  check('a viewer cannot (403)', (await idea('u3', { title: 'x' })).status === 403);
  check('a title is required, and not too long', (await idea('u2', { title: ' ' })).status === 400 && (await idea('u2', { title: 'x'.repeat(121) })).status === 400);
  const list = (await call(ideaApi.onRequestGet, 'u3', '/api/cowork/ideas')).body;
  check('everybody sees the board', list.ideas.length === 1 && list.ideas[0].title === 'Behind the scenes reel' && list.ideas[0].color === 'pink' && list.ideas[0].authorEmail === 'user2@example.com');
  const id = a.body.id;
  const vote = (who) => idea(who, { action: 'vote', id });
  check('anybody votes, even a viewer', (await vote('u3')).body.voted === true && (await vote('u4')).body.voted === true);
  check('the same call takes the vote back', (await vote('u4')).body.voted === false);
  const after = (await call(ideaApi.onRequestGet, 'u3', '/api/cowork/ideas')).body.ideas[0];
  check('votes are counted and "mine" is per person', after.votes === 1 && after.voted === true && (await call(ideaApi.onRequestGet, 'u4', '/api/cowork/ideas')).body.ideas[0].voted === false);
  check('a viewer comments', (await idea('u3', { action: 'comment', id, body: 'Love it' })).status === 201);
  check('an empty or huge comment is refused', (await idea('u3', { action: 'comment', id, body: '' })).status === 400 && (await idea('u3', { action: 'comment', id, body: 'x'.repeat(601) })).status === 400);
  const det = (await call(ideaApi.onRequestGet, 'u1', `/api/cowork/ideas?id=${id}`)).body;
  check('the detail has the comments', det.comments.length === 1 && det.comments[0].body === 'Love it');
  const patch = (who, body) => call(ideaApi.onRequestPatch, who, '/api/cowork/ideas', 'PATCH', { id, ...body });
  check('another editor can move it', (await patch('u4', { x: 500, y: 400 })).status === 200 && db.prepare('SELECT x FROM workspace_ideas').get().x === 500);
  check('but not rewrite it (403)', (await patch('u4', { title: 'Mine now' })).status === 403);
  check('the author rewrites it', (await patch('u2', { title: 'Reel v2' })).status === 200 && db.prepare('SELECT title FROM workspace_ideas').get().title === 'Reel v2');
  check('the owner too', (await patch('u1', { body: 'Owner edit' })).status === 200);
  check('a viewer cannot move (403)', (await patch('u3', { x: 1 })).status === 403);
  check('coordinates are clamped', (await patch('u2', { x: 999999 })).status === 200 && db.prepare('SELECT x FROM workspace_ideas').get().x === 6000);
  check('a status must be known', (await patch('u2', { status: 'weird' })).status === 400 && (await patch('u2', { status: 'planned' })).status === 200);
  // to a draft
  const dr = await idea('u2', { action: 'to_post', id });
  check('an idea becomes a draft post (201), written by the person who pressed it', dr.status === 201 && db.prepare('SELECT status, author_id, content FROM workspace_items').get().status === 'draft' && db.prepare('SELECT author_id FROM workspace_items').get().author_id === 'u2' && /Reel v2/.test(db.prepare('SELECT content FROM workspace_items').get().content));
  check('the idea is marked as used and pressing again makes no second draft', db.prepare('SELECT status FROM workspace_ideas').get().status === 'used' && (await idea('u2', { action: 'to_post', id })).status === 201 && db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 1);
  check('a viewer cannot make a draft (403)', (await idea('u3', { action: 'to_post', id })).status === 403);
  check('nothing was scheduled', db.prepare("SELECT COUNT(*) n FROM posts").get().n === 0);
  check('another editor cannot delete it (403)', (await call(ideaApi.onRequestDelete, 'u4', `/api/cowork/ideas?id=${id}`, 'DELETE')).status === 403);
  check('the author deletes it, votes and comments go with it', (await call(ideaApi.onRequestDelete, 'u2', `/api/cowork/ideas?id=${id}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_idea_votes').get().n === 0 && db.prepare('SELECT COUNT(*) n FROM workspace_idea_comments').get().n === 0);
  check('a stranger has no workspace (404)', (await call(ideaApi.onRequestGet, 'u5', '/api/cowork/ideas')).status === 404);
  // when the author leaves, the idea stays
  const b = await idea('u2', { title: 'Stays' });
  db.prepare("DELETE FROM workspace_members WHERE user_id = 'u2'").run();
  db.prepare("DELETE FROM users WHERE id = 'u2'").run();
  check('an idea stays when its author is deleted', db.prepare('SELECT COUNT(*) n FROM workspace_ideas').get().n === 1);
}

console.log('\nMind map');
{
  const { db, call } = await world();
  const post = (who, body) => call(mapApi.onRequestPost, who, '/api/cowork/map', 'POST', body);
  const root = await post('u1', { action: 'node', label: 'My coffee blog', x: 0, y: 0 });
  check('the owner adds a node (201)', root.status === 201);
  const kid = await post('u2', { action: 'node', label: 'Recipes', x: 200, y: 50, color: 'green', parentId: root.body.id });
  check('an editor adds a child that is linked to its parent', kid.status === 201 && db.prepare('SELECT COUNT(*) n FROM workspace_map_edges').get().n === 1);
  check('a viewer cannot (403)', (await post('u3', { action: 'node', label: 'x' })).status === 403);
  check('a name is required, 80 at most', (await post('u2', { action: 'node', label: ' ' })).status === 400 && (await post('u2', { action: 'node', label: 'x'.repeat(81) })).status === 400);
  const m = (await call(mapApi.onRequestGet, 'u3', '/api/cowork/map')).body;
  check('everybody reads the map', m.nodes.length === 2 && m.edges.length === 1 && m.nodes.some((n) => n.color === 'green'));
  const third = await post('u1', { action: 'node', label: 'Reviews', x: -200, y: 40 });
  const edge = (who, from, to) => post(who, { action: 'edge', from, to });
  check('two nodes are joined', (await edge('u1', root.body.id, third.body.id)).status === 201);
  check('not twice, not in reverse, not to itself', (await edge('u1', root.body.id, third.body.id)).status === 400 && (await edge('u1', third.body.id, root.body.id)).status === 400 && (await edge('u1', root.body.id, root.body.id)).status === 400);
  check('a node of nowhere is 404', (await edge('u1', root.body.id, '44444444-4444-4444-8444-444444444444')).status === 404);
  const mv = (who, id, body) => call(mapApi.onRequestPatch, who, '/api/cowork/map', 'PATCH', { id, ...body });
  check('a node is moved and renamed', (await mv('u2', kid.body.id, { x: 300, y: 90, label: 'Recipes & tips' })).status === 200 && db.prepare("SELECT x, label FROM workspace_map_nodes WHERE id = ?").get(kid.body.id).label === 'Recipes & tips');
  check('a bad name is 400, a viewer 403', (await mv('u2', kid.body.id, { label: '' })).status === 400 && (await mv('u3', kid.body.id, { x: 1 })).status === 403);
  // from an idea
  const idea = await call(ideaApi.onRequestPost, 'u2', '/api/cowork/ideas', 'POST', { title: 'Latte art series' });
  const fromIdea = await post('u2', { action: 'node', ideaId: idea.body.id, x: 10, y: 10 });
  check('a node can be made from an idea and takes its title', fromIdea.status === 201 && db.prepare('SELECT label, idea_id FROM workspace_map_nodes WHERE id = ?').get(fromIdea.body.id).label === 'Latte art series');
  check('an idea of nowhere is refused', (await post('u2', { action: 'node', ideaId: '44444444-4444-4444-8444-444444444444' })).status === 400);
  check('deleting the idea keeps the node', (await call(ideaApi.onRequestDelete, 'u2', `/api/cowork/ideas?id=${idea.body.id}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_map_nodes WHERE id = ?').get(fromIdea.body.id).n === 1);
  const eid = db.prepare('SELECT id FROM workspace_map_edges LIMIT 1').get().id;
  check('one line is removed', (await call(mapApi.onRequestDelete, 'u1', `/api/cowork/map?edgeId=${eid}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_map_edges').get().n === 1);
  check('deleting a node removes its lines', (await call(mapApi.onRequestDelete, 'u1', `/api/cowork/map?id=${root.body.id}`, 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_map_edges').get().n === 0);
  check('a stranger has no workspace (404)', (await call(mapApi.onRequestGet, 'u5', '/api/cowork/map')).status === 404);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
