#!/usr/bin/env node
/** Cowork stage 3: items, the approval flow, comments, the journal, and that an editor can never schedule.   npm run test:unit */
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
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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

console.log('\nCreating and editing');
{
  const { db, call } = await world();
  const mk = (who, body) => call(itemApi.onRequestPost, who, '/api/cowork/items', 'POST', body);
  check('an editor creates a draft (201)', (await mk('u2', draft())).status === 201);
  check('an owner too', (await mk('u1', draft())).status === 201);
  check('a viewer cannot (403)', (await mk('u3', draft())).status === 403);
  check('a stranger has no workspace (404)', (await mk('u5', draft())).status === 404);
  check('the text is required', (await mk('u2', draft({ content: '  ' }))).status === 400);
  check('channel ids must be ids', (await mk('u2', draft({ channelIds: ['x'] }))).status === 400);
  check('a bad time is refused', (await mk('u2', draft({ scheduledAt: 'tomorrow' }))).status === 400);
  const list = await call(itemApi.onRequestGet, 'u3', '/api/cowork/items');
  check('a viewer sees the items, the role and the owner’s channels (names only)', list.status === 200 && list.body.items.length === 2 && list.body.role === 'viewer' && list.body.channels.length === 1 && list.body.channels[0].name === '@owner_chan' && !JSON.stringify(list.body).includes('credentials'));
  const mine = list.body.items.find((i) => i.authorEmail === 'user2@example.com');
  const patch = (who, id, body) => call(itemApi.onRequestPatch, who, '/api/cowork/items', 'PATCH', { id, ...body });
  check('the author edits a draft', (await patch('u2', mine.id, draft({ content: 'New text' }))).status === 200 && db.prepare('SELECT content FROM workspace_items WHERE id = ?').get(mine.id).content === 'New text');
  check('another editor cannot (403)', (await patch('u4', mine.id, draft())).status === 403);
  check('the owner can', (await patch('u1', mine.id, draft({ content: 'Owner fix' }))).status === 200);
  check('a viewer cannot (403)', (await patch('u3', mine.id, draft())).status === 403);
  const del = (who, id) => call(itemApi.onRequestDelete, who, `/api/cowork/items?id=${id}`, 'DELETE');
  check('another editor cannot delete (403)', (await del('u4', mine.id)).status === 403);
  check('the author deletes', (await del('u2', mine.id)).status === 200 && db.prepare('SELECT COUNT(*) n FROM workspace_items').get().n === 1);
}

console.log('\nThe flow');
{
  const { db, call } = await world();
  const act = (who, id, action, comment) => call(itemApi.onRequestPost, who, '/api/cowork/items', 'POST', { id, action, comment });
  const id = (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft())).body.id;
  const st = () => db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(id).status;
  const posts = () => db.prepare('SELECT COUNT(*) n FROM posts').get().n;

  check('an editor cannot approve (403)', (await act('u2', id, 'approve')).status === 403);
  check('nor schedule a draft (403)', (await act('u2', id, 'schedule')).status === 403);
  check('a viewer cannot submit (403)', (await act('u3', id, 'submit')).status === 403);
  check('another editor cannot submit someone else’s post (403)', (await act('u4', id, 'submit')).status === 403);
  check('a draft cannot be approved (409)', (await act('u1', id, 'approve')).status === 409 && st() === 'draft');
  check('a draft cannot be scheduled (409): approval comes first', (await act('u1', id, 'schedule')).status === 409 && posts() === 0);
  check('the author sends it to review', (await act('u2', id, 'submit')).status === 200 && st() === 'review');
  check('a post in review cannot be edited (409)', (await call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id, ...draft() })).status === 409);
  check('the editor still cannot approve or schedule it (403)', (await act('u2', id, 'approve')).status === 403 && (await act('u2', id, 'schedule')).status === 403 && posts() === 0);
  check('returning needs a comment (400)', (await act('u1', id, 'return', '  ')).status === 400 && st() === 'review');
  check('the owner returns it with a comment', (await act('u1', id, 'return', 'Use the new logo')).status === 200 && st() === 'returned');
  const d = await call(itemApi.onRequestGet, 'u2', `/api/cowork/items?id=${id}`);
  check('the comment is on the post', d.body.comments.length === 1 && d.body.comments[0].body === 'Use the new logo' && d.body.comments[0].authorEmail === 'user1@example.com');
  check('the author edits a returned post', (await call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id, ...draft({ content: 'With the new logo' }) })).status === 200);
  check('and sends it again', (await act('u2', id, 'submit')).status === 200 && st() === 'review');
  check('the owner approves', (await act('u1', id, 'approve')).status === 200 && st() === 'approved' && posts() === 0);
  check('an approved post cannot be edited either (409)', (await call(itemApi.onRequestPatch, 'u1', '/api/cowork/items', 'PATCH', { id, ...draft() })).status === 409);
  check('the editor withdraws it: it needs a new review', (await act('u2', id, 'withdraw')).status === 200 && st() === 'draft');
  await act('u2', id, 'submit'); await act('u1', id, 'approve');
  check('only now the owner schedules it', (await act('u2', id, 'schedule')).status === 403 && posts() === 0);
  const sch = await act('u1', id, 'schedule');
  check('scheduling makes a real post in the OWNER’s account', sch.status === 200 && sch.body.status === 'scheduled' && posts() === 1 && db.prepare('SELECT user_id, channel_id, status, content FROM posts').get().user_id === 'u1');
  check('the post carries the approved text and the group id is kept', db.prepare('SELECT content FROM posts').get().content === 'With the new logo' && db.prepare('SELECT group_id FROM workspace_items WHERE id = ?').get(id).group_id === sch.body.groupId);
  check('a second schedule makes no second post (409)', (await act('u1', id, 'schedule')).status === 409 && posts() === 1);
  check('a scheduled post cannot be deleted from here (409)', (await call(itemApi.onRequestDelete, 'u1', `/api/cowork/items?id=${id}`, 'DELETE')).status === 409);
  const log = db.prepare('SELECT action FROM workspace_log WHERE item_id = ? ORDER BY id').all(id).map((r) => r.action).join();
  check('the journal has every step', log === 'created,submitted,returned,edited,submitted,approved,withdrawn,submitted,approved,scheduled', log);
  check('unknown actions and ids are refused', (await act('u1', id, 'delete')).status === 400 && (await act('u1', crypto.randomUUID(), 'approve')).status === 404 && (await act('u1', 'x', 'approve')).status === 400);
}

console.log('\nScheduling is checked against the owner’s account');
{
  const { db, call } = await world();
  const act = (who, id, action) => call(itemApi.onRequestPost, who, '/api/cowork/items', 'POST', { id, action });
  const mkApproved = async (body) => {
    const id = (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', body)).body.id;
    await act('u2', id, 'submit'); await act('u1', id, 'approve');
    return id;
  };
  const stranger = await mkApproved(draft({ channelIds: ['22222222-2222-4222-8222-222222222222'] }));
  const r1 = await act('u1', stranger, 'schedule');
  check('a channel that is not the owner’s is refused and nothing is made', r1.status === 422 && db.prepare('SELECT COUNT(*) n FROM posts').get().n === 0 && db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(stranger).status === 'approved');
  const late = await mkApproved(draft());
  db.prepare('UPDATE workspace_items SET scheduled_at = unixepoch() - 60 WHERE id = ?').run(late);
  check('a time that has passed is refused, the post stays approved', (await act('u1', late, 'schedule')).status === 422 && db.prepare('SELECT status FROM workspace_items WHERE id = ?').get(late).status === 'approved');
  const none = await mkApproved(draft({ scheduledAt: null }));
  check('a post without a time cannot be scheduled (400)', (await act('u1', none, 'schedule')).status === 400);
  const empty = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft({ channelIds: [] }));
  check('a post with no channel cannot go to review (400)', (await act('u2', empty.body.id, 'submit')).status === 400);
}

console.log('\nComments');
{
  const { db, call } = await world();
  const id = (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', draft())).body.id;
  const com = (who, body) => call(comApi.onRequestPost, who, '/api/cowork/comments', 'POST', body);
  check('a viewer may comment', (await com('u3', { itemId: id, body: 'Looks good' })).status === 201);
  check('empty and long comments are refused', (await com('u2', { itemId: id, body: ' ' })).status === 400 && (await com('u2', { itemId: id, body: 'x'.repeat(1001) })).status === 400);
  check('a stranger cannot comment (404)', (await com('u5', { itemId: id, body: 'hi' })).status === 404);
  check('an unknown post is 404', (await com('u2', { itemId: crypto.randomUUID(), body: 'hi' })).status === 404);
  const d = await call(itemApi.onRequestGet, 'u1', `/api/cowork/items?id=${id}`);
  check('the comment and the journal are on the post', d.body.comments.length === 1 && d.body.log.map((l) => l.action).join() === 'commented,created');
  db.prepare("DELETE FROM users WHERE id = 'u1'").run();
  check('deleting the owner deletes items, comments and the journal', ['workspace_items', 'workspace_comments', 'workspace_log'].every((t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n === 0));
}

console.log('\nFiles');
{
  const s = readFileSync('schema.sql', 'utf8'), m = readFileSync('migrations/0024-cowork-approval.sql', 'utf8');
  check('schema.sql and the migration create the same tables', ['workspace_items', 'workspace_comments', 'workspace_log'].every((t) => s.includes(`CREATE TABLE IF NOT EXISTS ${t}`) && m.includes(`CREATE TABLE IF NOT EXISTS ${t}`)));
  check('the npm script exists', /"db:migrate:cowork-approval"/.test(readFileSync('package.json', 'utf8')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
