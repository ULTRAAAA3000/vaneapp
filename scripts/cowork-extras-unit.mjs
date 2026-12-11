#!/usr/bin/env node
/** Cowork: more roles (manager, analyst), names and duties, the dashboard's AI inside the workspace, Notion connected by the owner.   npm run test:unit */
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
  `export * as aiApi from '${root}/functions/api/cowork/ai.ts';`,
  `export * as notionApi from '${root}/functions/api/cowork/notion.ts';`,
  `export * as memApi from '${root}/functions/api/cowork/members.ts';`,
  `export * as brandApi from '${root}/functions/api/cowork/brand.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { aiApi, notionApi, memApi, brandApi, taskApi, insApi, expApi, mapApi, ideaApi, planApi, wsLib, noteLib, limLib, delLib, presApi, wsApi, invApi, itemApi, delApi, linkApi, comApi2, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
  return { db, env, call, cookie };
}
const soon = () => Math.floor(Date.now() / 1000) + 3 * 86400;
const draft = (extra = {}) => ({ content: 'Autumn menu is live', channelIds: [CH], scheduledAt: soon(), ...extra });






const post = (call, who, b) => call(presApi.onRequestPost, who, '/api/cowork/presence', 'POST', b);

const patch = (call, who, b) => call(memApi.onRequestPatch, who, '/api/cowork/members', 'PATCH', b);
const wsGet = (call, who) => call(wsApi.onRequestGet, who, '/api/cowork/workspace');

console.log('\nRoles: manager and analyst');
{
  const { db, call } = await world();
  check('the owner makes u4 a manager', (await patch(call, 'u1', { userId: 'u4', role: 'manager' })).status === 200 && (await wsGet(call, 'u4')).body.role === 'manager');
  check('stored as an editor with a team role (the old column is untouched)', db.prepare("SELECT role, team_role FROM workspace_members WHERE user_id = 'u4'").get().team_role === 'manager' && db.prepare("SELECT role FROM workspace_members WHERE user_id = 'u4'").get().role === 'editor');
  const it = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft());
  await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: it.body.id, action: 'submit' });
  check('an editor cannot approve (403)', (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: it.body.id, action: 'approve' })).status === 403);
  check('a manager approves', (await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', { id: it.body.id, action: 'approve' })).status === 200);
  check('a manager cannot schedule (403): that spends the owner’s channels', (await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', { id: it.body.id, action: 'schedule' })).status === 403);
  const it2 = await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', draft({ content: 'Manager post' }));
  check('a manager writes posts and can send them to review', it2.status === 201 && (await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', { id: it2.body.id, action: 'submit' })).status === 200);
  check('a manager returns a post with a comment', (await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', { id: it2.body.id, action: 'return', comment: 'Shorter please' })).status === 200);
  check('a manager cannot invite, change roles or settings (403)', (await call(invApi.onRequestPost, 'u4', '/api/cowork/invites', 'POST', { email: 'x@example.com', role: 'viewer' })).status === 403 && (await patch(call, 'u4', { userId: 'u2', role: 'viewer' })).status === 403);
  check('a manager cannot make a link for a client or connect Notion (403)', (await call(linkApi.onRequestPost, 'u4', '/api/cowork/links', 'POST', { itemIds: [it.body.id], label: '' })).status === 403 && (await call(notionApi.onRequestPut, 'u4', '/api/cowork/notion', 'PUT', { token: 'x', database: 'y' })).status === 403);

  check('the owner makes u3 an analyst', (await patch(call, 'u1', { userId: 'u3', role: 'analyst' })).status === 200 && (await wsGet(call, 'u3')).body.role === 'analyst');
  check('an analyst changes nothing: no posts, no tasks (403)', (await call(itemApi.onRequestPost, 'u3', '/api/cowork/items', 'POST', draft())).status === 403 && (await call(taskApi.onRequestPost, 'u3', '/api/cowork/tasks', 'POST', { title: 'x' })).status === 403);
  check('but reads, and comments', (await call(itemApi.onRequestGet, 'u3', '/api/cowork/items')).status === 200 && (await call(comApi.onRequestPost, 'u3', '/api/cowork/comments', 'POST', { itemId: it.body.id, body: 'Looks good' })).status === 201);
  await call(expApi.onRequestPost, 'u1', '/api/cowork/experiments', 'POST', { name: 'E', aLabel: 'A', bLabel: 'B' });
  check('an analyst sees the experiment numbers a plain viewer does not', (await call(expApi.onRequestGet, 'u3', '/api/cowork/experiments')).body.experiments[0].verdict.state !== 'hidden');
  check('an analyst is never shown holding anything (like a viewer)', (await call(presApi.onRequestPost, 'u3', '/api/cowork/presence', 'POST', { view: 'map', typing: true })).status === 200 && db.prepare("SELECT typing FROM workspace_presence WHERE user_id = 'u3'").get().typing === 0);
  check('the owner’s own role cannot change', (await patch(call, 'u1', { userId: 'u1', role: 'viewer' })).status === 409);
  check('an unknown role is refused', (await patch(call, 'u1', { userId: 'u2', role: 'admin' })).status === 400);
  const inv = await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'user5@example.com', role: 'manager', title: 'Content lead' });
  check('an invitation can carry a manager role and a title', inv.status === 201 && (await wsGet(call, 'u1')).body.invites.some((i) => i.role === 'manager' && i.title === 'Content lead'));
  check('a role that does not exist cannot be invited (400)', (await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'q@example.com', role: 'god' })).status === 400);
  await call(invApi.onRequestPost, 'u5', '/api/cowork/invites', 'POST', { accept: inv.body.link.split('/').pop() });
  const m5 = (await wsGet(call, 'u5')).body;
  check('who accepts becomes a manager with the title', m5.role === 'manager' && m5.members.find((m) => m.userId === 'u5').title === 'Content lead');
}

console.log('\nManagers are told what waits for them');
{
  const { db, env, call } = await world();
  await patch(call, 'u1', { userId: 'u4', role: 'manager' });
  const wid = db.prepare('SELECT id FROM workspaces').get().id;
  const ids = async (ev, author, actor) => (await noteLib.recipientsFor(env, wid, 'u1', author, actor, ev)).map((r) => r.userId).sort().join();
  check('a post sent to review: the owner and the manager, not the editor who sent it, not a viewer', (await ids('submitted', 'u2', 'u2')) === 'u1,u4');
  check('a manager who sent it is not told about it', (await ids('submitted', 'u4', 'u4')) === 'u1');
  check('a client’s answer: the owner, the author and the manager', (await ids('client_approved', 'u2', null)) === 'u1,u2,u4');
  check('approved or returned: still only the author', (await ids('approved', 'u2', 'u1')) === 'u2');
}

console.log('\nSecond audit fixes');
{
  const { db, env, call } = await world();
  await patch(call, 'u1', { userId: 'u4', role: 'manager' });
  const wid = db.prepare('SELECT id FROM workspaces').get().id;
  // a manager cannot approve their own post; the owner and other managers still can
  const mine = (await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', draft())).body.id;
  await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', { id: mine, action: 'submit' });
  check('a manager cannot approve their own post (403)', (await call(itemApi.onRequestPost, 'u4', '/api/cowork/items', 'POST', { id: mine, action: 'approve' })).status === 403);
  check('the owner approves it', (await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id: mine, action: 'approve' })).status === 200);
  // the e-mail about a post goes only to people who may see the post
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { if (String(url).startsWith('https://api.resend.com')) { sent.push(JSON.parse(init.body).to); return new Response('{"id":"x"}', { status: 200 }); } return realFetch(url, init); };
  env.RESEND_API_KEY = 're_test'; env.EMAIL_FROM = 'Vane <no-reply@vaneapp.dev>'; env.UNSUBSCRIBE_SECRET = 'u'.repeat(40);
  try {
    const it = (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ content: 'Closed channel post' }))).body.id;
    db.prepare("UPDATE workspace_members SET channel_ids = '[]' WHERE user_id = 'u4'").run();
    await noteLib.notify(env, { workspaceId: wid, ownerId: 'u1', itemId: it, event: 'submitted', actorId: 'u2', actor: 'user2@example.com', origin: 'https://vaneapp.dev' });
    const flat = JSON.stringify(sent);
    check('a manager without that channel is not told about the post', flat.includes('user1@example.com') && !flat.includes('user4@example.com'));
    db.prepare("UPDATE workspace_members SET channel_ids = NULL WHERE user_id = 'u4'").run();
    sent.length = 0;
    await noteLib.notify(env, { workspaceId: wid, ownerId: 'u1', itemId: it, event: 'submitted', actorId: 'u2', actor: 'user2@example.com', origin: 'https://vaneapp.dev' });
    check('a manager with every channel is told', JSON.stringify(sent).includes('user4@example.com'));
  } finally { globalThis.fetch = realFetch; }
  // names: no copies of somebody else's, no look-alikes with hidden characters, duties keep their lines
  check('a name that is the owner’s e-mail name is refused (409)', (await patch(call, 'u2', { userId: 'u2', displayName: 'USER1' })).status === 409);
  check('"Owner" is refused as a name', (await patch(call, 'u2', { userId: 'u2', displayName: 'Owner' })).status === 409);
  check('a hidden character does not make a copy different', (await patch(call, 'u2', { userId: 'u2', displayName: 'us​er1' })).status === 409 || db.prepare("SELECT display_name FROM workspace_members WHERE user_id = 'u2'").get().display_name === 'user1');
  check('a fair name is taken, hidden characters are cut out', (await patch(call, 'u2', { userId: 'u2', displayName: 'An​na‮' })).status === 200 && db.prepare("SELECT display_name FROM workspace_members WHERE user_id = 'u2'").get().display_name === 'Anna');
  await patch(call, 'u1', { userId: 'u2', duties: 'Write posts\nReels on Friday\n\n\n\nStories' });
  check('duties keep their lines', db.prepare("SELECT duties FROM workspace_members WHERE user_id = 'u2'").get().duties === 'Write posts\nReels on Friday\n\nStories');
}

console.log('\nNames and duties');
{
  const { call } = await world();
  check('everybody can set their own name for the team', (await patch(call, 'u2', { userId: 'u2', displayName: '  Anna  K. ' })).status === 200 && (await wsGet(call, 'u3')).body.members.find((m) => m.userId === 'u2').displayName === 'Anna K.');
  check('but not somebody else’s (403)', (await patch(call, 'u2', { userId: 'u4', displayName: 'Hacked' })).status === 403);
  check('nor their own title or duties (403): that is the owner’s', (await patch(call, 'u2', { userId: 'u2', title: 'CEO' })).status === 403 && (await patch(call, 'u2', { userId: 'u2', duties: 'Everything' })).status === 403);
  check('the owner sets title and duties', (await patch(call, 'u1', { userId: 'u2', title: 'Copywriter', duties: 'Writes the weekly posts and checks the facts.' })).status === 200);
  const seen = (await wsGet(call, 'u3')).body.members.find((m) => m.userId === 'u2');
  check('everybody sees them', seen.title === 'Copywriter' && seen.duties.startsWith('Writes the weekly'));
  check('the owner may set a member’s name too', (await patch(call, 'u1', { userId: 'u4', displayName: 'Ben' })).status === 200);
  check('too long or not text: refused', (await patch(call, 'u2', { userId: 'u2', displayName: 'x'.repeat(200) })).status === 400 && (await patch(call, 'u2', { userId: 'u2', displayName: 5 })).status === 400);
  await patch(call, 'u2', { userId: 'u2', displayName: 'Ann‮o\u0000a' });
  check('direction overrides and control characters are cleaned out', !/[‮\u0000]/.test((await wsGet(call, 'u1')).body.members.find((m) => m.userId === 'u2').displayName));
  check('the presence label is the team name', (await call(presApi.onRequestPost, 'u2', '/api/cowork/presence', 'POST', { view: 'posts' })).status === 200 && (await call(presApi.onRequestPost, 'u1', '/api/cowork/presence', 'POST', { view: 'posts' })).body.peers[0].label.startsWith('Ann'));
}

console.log('\nThe dashboard’s AI inside the workspace');
{
  const { call, env } = await world();
  const ai = (who, b) => call(aiApi.onRequestPost, who, '/api/cowork/ai', 'POST', b);
  check('a viewer cannot use it (403)', (await ai('u3', { tool: 'clean', text: 'hello' })).status === 403);
  check('tools that read the person’s own account stay out (winners, ideas)', (await ai('u2', { tool: 'winners', text: 'x' })).status === 400 && (await ai('u2', { tool: 'ideas', text: 'x' })).status === 400 && (await ai('u2', { tool: 'nope', text: 'x' })).status === 400);
  check('without an AI binding it says so (503), it does not crash', (await ai('u2', { tool: 'clean', text: 'helo wrld' })).status === 503);
  env.AI = { run: async () => ({ response: 'Hello world' }) };
  const ok = await ai('u2', { tool: 'clean', text: 'helo wrld' });
  check('with it, the free tool answers like /api/ai does', ok.status === 200 && ok.body.text === 'Hello world');
  const seen = []; env.AI = { run: async (_m, o) => { seen.push(o.messages.map((m) => m.content).join('\n')); return { response: '1. Hello world\n2. Second line\n3. Third line' }; } };
  await call(brandApi.onRequestPatch, 'u1', '/api/cowork/brand', 'PATCH', { tone: 'Warm and short', banned: 'cheap, discount', requiredTags: '#roma' });
  const h = await ai('u2', { tool: 'hook', text: 'Autumn menu is live' });
  check('a tool that costs a credit spends the person’s OWN credit (not the workspace’s)', h.status === 200 && h.body.ai.used === 1 && h.body.options.length >= 1);
  check('the team’s brand rules go to the tools that write new text', /Warm and short/.test(seen.at(-1)) && /cheap, discount/.test(seen.at(-1)) && /#roma/.test(seen.at(-1)));
  await ai('u2', { tool: 'clean', text: 'helo wrld' });
  check('the free clean-up tool gets no brand rules (it only fixes your text)', !/Warm and short/.test(seen.at(-1)));
  check('another person’s credits are separate', (await ai('u4', { tool: 'hook', text: 'Autumn menu' })).body.ai.used === 1);
  check('the AI settings read works for people who write', (await call(aiApi.onRequestGet, 'u2', '/api/cowork/ai')).body.available === true && (await call(aiApi.onRequestGet, 'u3', '/api/cowork/ai')).status === 403);
}

console.log('\nNotion, connected by the owner');
{
  const { db, call } = await world();
  const DB_ID = '0123456789abcdef0123456789abcdef', DB_DASHED = '01234567-89ab-cdef-0123-456789abcdef', TOKEN = 'secret_' + 'a'.repeat(40);
  const log = [], pages = [
    { id: 'p1', url: 'https://www.notion.so/p1', properties: { Name: { type: 'title', title: [{ plain_text: 'Winter menu' }] }, Text: { type: 'rich_text', rich_text: [{ plain_text: 'Hot drinks are back.' }] } } },
    { id: 'p2', url: 'https://www.notion.so/p2', archived: true, properties: { Name: { type: 'title', title: [{ plain_text: 'Old' }] } } },
    { id: 'p3', url: 'https://www.notion.so/p3', properties: { Name: { type: 'title', title: [] }, Text: { type: 'rich_text', rich_text: [] } } },
    { id: 'p4', url: 'https://www.notion.so/p4', properties: { Name: { type: 'title', title: [{ plain_text: 'Live music' }] }, Text: { type: 'rich_text', rich_text: [{ plain_text: 'Friday‮ at 8.' }] } } },
  ];
  let mode = 'ok';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); if (!u.startsWith('https://api.notion.com/v1')) return realFetch(url, init);
    const path = u.replace('https://api.notion.com/v1', ''), body = init.body ? JSON.parse(init.body) : null;
    log.push({ method: init.method, path, auth: init.headers.Authorization, body });
    const j = (s, o) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
    if (mode === '401') return j(401, { code: 'unauthorized' });
    if (init.headers.Authorization !== `Bearer ${TOKEN}`) return j(401, {});
    if (path === '/users/me') return j(200, { id: 'bot' });
    if (path === `/databases/${DB_DASHED}` && init.method === 'GET') return path.includes('0123') ? j(200, { title: [{ plain_text: 'Content calendar' }], properties: { Name: { type: 'title' }, Text: { type: 'rich_text' }, Status: { type: 'select' } } }) : j(404, {});
    if (path === `/databases/${DB_DASHED}/query`) return j(200, { results: pages });
    if (path === '/pages' && init.method === 'POST') return j(200, { id: 'new-' + log.length, url: 'https://www.notion.so/new' });
    return j(404, {});
  };
  try {
    const get = (who) => call(notionApi.onRequestGet, who, '/api/cowork/notion');
    check('not connected: everybody sees that, only the owner can manage', (await get('u2')).body.connected === false && (await get('u2')).body.canManage === false && (await get('u1')).body.canManage === true);
    const put = (who, b) => call(notionApi.onRequestPut, who, '/api/cowork/notion', 'PUT', b);
    check('an editor cannot connect (403)', (await put('u2', { token: TOKEN, database: DB_ID })).status === 403);
    check('a wrong-looking secret is refused before Notion is asked', (await put('u1', { token: 'hunter2', database: DB_ID })).status === 400 && log.length === 0);
    check('a database link without an id is refused', (await put('u1', { token: TOKEN, database: 'https://example.com/nothing' })).status === 400);
    check('a secret Notion rejects is refused (400)', (await put('u1', { token: 'secret_' + 'b'.repeat(40), database: DB_ID })).status === 400);
    const link = `https://www.notion.so/My-calendar-${DB_ID}?v=abc`;
    const c = await put('u1', { token: TOKEN, database: link });
    check('the owner connects with the link of the database', c.status === 200 && c.body.databaseTitle === 'Content calendar');
    check('the secret is stored encrypted, never in plain text', !JSON.stringify(db.prepare('SELECT * FROM workspace_notion').all()).includes(TOKEN) && db.prepare('SELECT title_prop, text_prop FROM workspace_notion').get().text_prop === 'Text');
    const g = await get('u2');
    check('the team sees the title but never the secret', g.body.connected === true && g.body.databaseTitle === 'Content calendar' && !JSON.stringify(g.body).includes(TOKEN) && !JSON.stringify(g.body).includes('0123'));
    check('a viewer cannot bring pages in (403)', (await call(notionApi.onRequestPost, 'u3', '/api/cowork/notion', 'POST', { action: 'import' })).status === 403);
    const imp = await call(notionApi.onRequestPost, 'u2', '/api/cowork/notion', 'POST', { action: 'import' });
    check('an editor brings pages in: archived and empty ones are left', imp.status === 200 && imp.body.added === 2 && db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 2);
    const rows = db.prepare('SELECT content, author_id, channel_ids, status FROM workspace_items ORDER BY created_at, content').all();
    check('they are drafts of that editor, with the title and the text, no channel, no hidden characters', rows.every((r) => r.author_id === 'u2' && r.status === 'draft' && r.channel_ids === '[]') && rows.some((r) => r.content === 'Winter menu\n\nHot drinks are back.') && rows.some((r) => r.content === 'Live music\n\nFriday at 8.'));
    const again = await call(notionApi.onRequestPost, 'u2', '/api/cowork/notion', 'POST', { action: 'import' });
    check('pressing again brings nothing twice', again.body.added === 0 && db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 2);
    pages.push({ id: 'p5', url: 'https://www.notion.so/p5', properties: { Name: { type: 'title', title: [{ plain_text: 'New one' }] }, Text: { type: 'rich_text', rich_text: [{ plain_text: 'Fresh.' }] } } });
    const race = await Promise.all([1, 2, 3].map(() => call(notionApi.onRequestPost, 'u4', '/api/cowork/notion', 'POST', { action: 'import' })));
    check('three presses at once bring the new page in once', race.reduce((n, r) => n + (r.body.added || 0), 0) === 1 && db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 3);

    const mine = db.prepare("SELECT id FROM workspace_items WHERE author_id = 'u2' LIMIT 1").get().id;
    const send = (who, itemId) => call(notionApi.onRequestPost, who, '/api/cowork/notion', 'POST', { action: 'send', itemId });
    const s1 = await send('u2', mine);
    const posted = log.filter((l) => l.path === '/pages').pop();
    check('a post goes to the Notion database as a page', s1.status === 200 && s1.body.url === 'https://www.notion.so/new' && posted.body.parent.database_id === DB_DASHED && posted.body.properties.Name.title[0].text.content.length > 0);
    check('sending it again says it is already there (409)', (await send('u2', mine)).status === 409);
    check('the page shows where it went', (await get('u2')).body.sent[mine] === 'https://www.notion.so/new');
    const two = await Promise.all([1, 2, 3].map(async () => send('u4', db.prepare("SELECT id FROM workspace_items WHERE author_id = 'u4' LIMIT 1").get().id)));
    check('three sends at once make one page', two.filter((r) => r.status === 200).length === 1 && log.filter((l) => l.path === '/pages').length === 2);
    const foreign = (await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', draft({ content: 'Owner secret' }))).body.id;
    db.prepare("UPDATE workspace_members SET channel_ids = '[]' WHERE user_id = 'u2'").run();
    check('a post an editor cannot see is not sendable for them (404)', (await send('u2', foreign)).status === 404);

    // the page shows links only for posts the person may see
    db.prepare("UPDATE workspace_members SET channel_ids = '[]' WHERE user_id = 'u4'").run();
    check('a person who cannot see a post gets no Notion link for it', !(await get('u4')).body.sent[mine] && (await get('u1')).body.sent[mine] === 'https://www.notion.so/new');
    db.prepare("UPDATE workspace_members SET channel_ids = NULL WHERE user_id = 'u4'").run();
    // a send that never finished is let go after two minutes
    const stuck = db.prepare("SELECT id FROM workspace_items WHERE author_id = 'u4' LIMIT 1").get().id;
    db.prepare("DELETE FROM workspace_notion_pages WHERE item_id = ?").run(stuck);
    db.prepare("INSERT INTO workspace_notion_pages (workspace_id, notion_page_id, item_id, direction, created_at) VALUES ((SELECT id FROM workspaces), ?, ?, 'out', unixepoch())").run('pending:' + stuck, stuck);
    check('a send under way blocks a second one (409)', (await send('u4', stuck)).status === 409);
    db.prepare("UPDATE workspace_notion_pages SET created_at = unixepoch() - 600 WHERE item_id = ?").run(stuck);
    check('an old unfinished send is let go: the post can be sent again', (await send('u4', stuck)).status === 200);
    mode = '401'; pages.length = 0;
    const dead = await call(notionApi.onRequestPost, 'u4', '/api/cowork/notion', 'POST', { action: 'import' });
    check('when Notion stops accepting the secret, the team is told to ask the owner (409)', dead.status === 409 && dead.body.code === 'notion_token');
    mode = 'ok';
    check('an editor cannot disconnect (403)', (await call(notionApi.onRequestDelete, 'u2', '/api/cowork/notion', 'DELETE')).status === 403);
    check('the owner disconnects: the secret is deleted', (await call(notionApi.onRequestDelete, 'u1', '/api/cowork/notion', 'DELETE')).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_notion').get().n === 0);
    check('then nothing works until it is connected again (409)', (await call(notionApi.onRequestPost, 'u2', '/api/cowork/notion', 'POST', { action: 'import' })).body.code === 'not_connected');
    check('the posts that came in stay', db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n >= 3);
  } finally { globalThis.fetch = realFetch; }
}

console.log('\nThe pages are wired');
{
  const read = (f) => readFileSync(f, 'utf8');
  const html = read('public/workspace.html');
  check('the workspace page loads the AI and Notion scripts', /workspace-ai\.js/.test(html) && /workspace-notion\.js/.test(html));
  check('the post editor attaches the AI row and the drawer has the Notion button', /WS\.ai\.attach/.test(read('public/assets/workspace-posts.js')) && /Send to Notion/.test(read('public/assets/workspace-posts.js')));
  check('Team offers all four roles and the title', /value="manager"/.test(read('public/assets/workspace-team.js')) && /value="analyst"/.test(read('public/assets/workspace-team.js')) && /invTitle/.test(read('public/assets/workspace-team.js')));
  check('search is loaded, bound to Ctrl+K and offered in the sidebar', /workspace-search\.js/.test(html) && /ctrlKey \|\| e\.metaKey/.test(read('public/assets/workspace-search.js')) && /data-search/.test(read('public/assets/workspace.js')));
  check('the mobile top bar no longer stretches on short pages', /\.ws-app \{ grid-template-columns: minmax\(0,1fr\); align-content: start; \}/.test(read('public/assets/workspace.css')));
  check('the new endpoints belong to the Cowork module', /'\/api\/cowork\/ai', '\/api\/cowork\/notion'/.test(read('functions/api/lib/modules.ts')));
}
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
