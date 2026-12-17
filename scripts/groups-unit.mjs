#!/usr/bin/env node
/** Channel groups: create, change, delete, only the person's own channels, and Inbox filtered by a group.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as g from '${root}/functions/api/lib/groups.ts'; export * as inbox from '${root}/functions/api/lib/inbox.ts'; export * as mods from '${root}/functions/api/lib/modules.ts'; export * as settings from '${root}/functions/api/lib/settings.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { g, inbox, mods, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync('schema.sql', 'utf8'));
const mk = (sql) => ({
  args: [],
  bind(...a) { const x = mk(sql); x.args = a; return x; },
  async first() { return db.prepare(sql).get(...this.args) ?? null; },
  async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...this.args) }; },
});
const env = { DB: { prepare: mk, async batch(l) { const o = []; for (const s of l) o.push(await s.run()); return o; } } };

db.prepare("INSERT INTO users (id, email) VALUES ('u1','a@x.com'), ('u2','b@x.com')").run();
const ch = (id, user, type) => db.prepare("INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, ?, 'x', 1)").run(id, user, type, id);
ch('c1', 'u1', 'bluesky'); ch('c2', 'u1', 'mastodon'); ch('c3', 'u1', 'threads'); ch('x1', 'u2', 'bluesky');

check('no groups at first', (await g.listGroups(env, 'u1')).length === 0);
const a = await g.saveGroup(env, 'u1', { name: '  My   shop ', channelIds: ['c1', 'c2'] });
check('creates a group, trims the name', a.ok && a.group.name === 'My shop' && a.group.channelIds.length === 2);
check('a name is required', !(await g.saveGroup(env, 'u1', { name: ' ', channelIds: ['c1'] })).ok);
check('at least one channel', !(await g.saveGroup(env, 'u1', { name: 'X', channelIds: [] })).ok);
const foreign = await g.saveGroup(env, 'u1', { name: 'Steal', channelIds: ['x1', 'c3'] });
check("another person's channel is dropped", foreign.ok && foreign.group.channelIds.length === 1 && foreign.group.channelIds[0] === 'c3');
check('only foreign channels is refused', !(await g.saveGroup(env, 'u1', { name: 'Steal', channelIds: ['x1'] })).ok);
const b = await g.saveGroup(env, 'u1', { id: a.group.id, name: 'Shop', channelIds: ['c1'] });
check('changes name and channels', b.ok && b.group.name === 'Shop' && (await g.listGroups(env, 'u1')).find((x) => x.id === a.group.id).channelIds.join() === 'c1');
check("cannot change somebody else's group", !(await g.saveGroup(env, 'u2', { id: a.group.id, name: 'Mine', channelIds: ['x1'] })).ok);
check('groupChannels of own group / other person / none', (await g.groupChannels(env, 'u1', a.group.id)).join() === 'c1' && (await g.groupChannels(env, 'u2', a.group.id)) === null && (await g.groupChannels(env, 'u1', null)) === null);
for (let i = 0; i < 25; i++) await g.saveGroup(env, 'u1', { name: 'g' + i, channelIds: ['c1'] });
check(`at most ${g.MAX_GROUPS} groups`, (await g.listGroups(env, 'u1')).length === g.MAX_GROUPS);

// Inbox by group
const item = (id, c, st) => db.prepare("INSERT INTO inbox_items (id, user_id, channel_id, network, kind, ext_key, author, text, status, created_at) VALUES (?, 'u1', ?, 'bluesky', 'reply', ?, 'bob', 't', ?, 1)").run(id, c, 'k' + id, st);
item('i1', 'c1', 'open'); item('i2', 'c2', 'open'); item('i3', 'c2', 'done'); item('i4', null, 'open');
check('inbox without a group sees everything', (await inbox.listInbox(env, 'u1', 'all')).length === 4);
const only = await inbox.listInbox(env, 'u1', 'open', 100, ['c2']);
check('inbox of a group shows only its channels', only.length === 1 && only[0].id === 'i2');
check('status "all" works with a group', (await inbox.listInbox(env, 'u1', 'all', 100, ['c2'])).length === 2);
check('watched items are not in a group', !(await inbox.listInbox(env, 'u1', 'all', 100, ['c1', 'c2'])).some((x) => x.id === 'i4'));
const cn = await inbox.counts(env, 'u1', ['c2']);
check('counts follow the group', cn.open === 1 && cn.done === 1);
check('an empty group shows nothing', (await inbox.listInbox(env, 'u1', 'all', 100, [])).length === 0);

const del = await g.deleteGroup(env, 'u1', a.group.id);
check('deletes a group, the channels stay', del && db.prepare("SELECT COUNT(*) n FROM channels WHERE id='c1'").get().n === 1 && db.prepare('SELECT COUNT(*) n FROM channel_group_members WHERE group_id = ?').get(a.group.id).n === 0);
check("cannot delete somebody else's group", !(await g.deleteGroup(env, 'u2', (await g.listGroups(env, 'u1'))[0].id)));
db.prepare("DELETE FROM channels WHERE id = 'c3'").run();
check('a removed channel leaves its groups', !(await g.listGroups(env, 'u1')).some((x) => x.id === foreign.group.id && x.channelIds.length));

// module stages
const s = (v) => { db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(v[0], JSON.stringify(v[1])); settings.invalidateSettings(); };
s(['modules_on', '']);
check('a preview is closed by default', (await mods.stagesOf(env)).inbox === 'closed');
check('setStage beta opens it, with the label', !(await mods.setStage(env, 'inbox', 'beta')) && (await mods.stagesOf(env)).inbox === 'beta' && (await mods.openPreviews(env)).includes('inbox') && !(await mods.disabledModules(env)).includes('inbox'));
check('released: open, no Beta label', !(await mods.setStage(env, 'inbox', 'released')) && (await mods.stagesOf(env)).inbox === 'released' && !(await mods.openPreviews(env)).includes('inbox') && !(await mods.disabledModules(env)).includes('inbox'));
check('closing drops the release too', !(await mods.setStage(env, 'inbox', 'closed')) && (await mods.stagesOf(env)).inbox === 'closed' && (await mods.disabledModules(env)).includes('inbox'));
check('a normal module has no stages', (await mods.setStage(env, 'drafts', 'beta')) !== null);
await mods.setStage(env, 'inbox', 'released'); await mods.setModule(env, 'inbox', false);
check('the old on/off switch closes a released module', (await mods.stagesOf(env)).inbox === 'closed');

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
