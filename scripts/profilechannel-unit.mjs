#!/usr/bin/env node
/**
 * The channel for posting to your own Vane page has to be among the channels you pick in the composer, without connecting anything. It used to
 * be made only when the profile was saved, so a profile switched on earlier (or saved before the migration) had no such option. Listing the
 * channels now makes it, and says why it is missing when it is.   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as channels from '${root}/functions/api/channels/index.ts';`,
  `export * as v1 from '${root}/functions/api/v1/channels/index.ts';`,
  `export * as pp from '${root}/functions/api/lib/profileposts.ts';`,
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { channels, pp, feed, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

/** u1 has a real Telegram channel and a profile; `old` = a database from before the migration (its channels table refuses the type 'vane'). */
function make({ old = false, profile = 'on' } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  let schema = read('schema.sql');
  if (old) schema = schema.replace("'hashnode', 'vane'))", "'hashnode'))");
  db.exec(schema);
  db.prepare("INSERT INTO users (id, email) VALUES ('u1', 'u1@example.com')").run();
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('c1', 'u1', 'telegram', '@real', 'x', 1)`).run();
  if (profile) db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, ?)').run('u1', 'anna', 'Anna', profile === 'on' ? 1 : 0);
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  return { db, env: { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk, batch: (l) => Promise.all(l.map((s) => s.all())) } } };
}
async function list(env) {
  const cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), 'u1')}`;
  const req = new Request('https://vaneapp.dev/api/channels', { headers: { cookie, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' } });
  const res = await channels.handleListChannels({ request: req, env, params: {}, waitUntil() {} });
  return res.json();
}

console.log('\nA profile that was switched on before this existed');
{
  const { env, db } = make();
  check('there is no page channel yet', db.prepare("SELECT COUNT(*) AS n FROM channels WHERE type = 'vane'").get().n === 0);
  const r = await list(env);
  const page = r.channels.find((c) => c.platform === 'vane');
  check('listing the channels makes it: it is in the list, named @handle and on', !!page && page.name === '@anna' && page.isActive === true && r.profileChannel === 'ready', JSON.stringify(r));
  check('the real channel is still there beside it', r.channels.some((c) => c.platform === 'telegram'));
  await list(env);
  check('listing again does not make a second one', db.prepare("SELECT COUNT(*) AS n FROM channels WHERE type = 'vane'").get().n === 1);
  db.prepare("UPDATE channels SET is_active = 0 WHERE type = 'vane'").run();
  check('a page channel that was left off is switched back on while the profile is on', (await list(env)).channels.find((c) => c.platform === 'vane').isActive === true);
  db.prepare("UPDATE profiles SET handle = 'anna2'").run();
  check('and it follows a changed handle', (await list(env)).channels.find((c) => c.platform === 'vane').name === '@anna2');
}

console.log('\nWhen it is not offered, the answer says why');
{
  const off = make({ profile: 'off' });
  const r = await list(off.env);
  check('profile switched off: no page channel is made, and the state says "off"', !r.channels.some((c) => c.platform === 'vane') && r.profileChannel === 'off');
  const none = make({ profile: null });
  const r2 = await list(none.env);
  check('no profile at all: nothing is made ("none")', !r2.channels.some((c) => c.platform === 'vane') && r2.profileChannel === 'none');
  const old = make({ old: true });
  const r3 = await list(old.env);
  check('a database from before the migration: the list still works, the state says "needs_migration"', r3.ok === true && r3.profileChannel === 'needs_migration' && r3.channels.length === 1, JSON.stringify(r3));
  check('and the same call on that database never throws for the API-key route either', (await pp.ensureProfileChannel(old.env, 'u1')) === 'needs_migration');
}

console.log('\nTwo requests at once, and a page that already has copies');
{
  const { env, db } = make();
  await Promise.all([list(env), list(env), list(env), list(env), list(env)]);
  check('the dashboard asks for the channels several times while it loads: still exactly one page channel', db.prepare("SELECT COUNT(*) AS n FROM channels WHERE type = 'vane'").get().n === 1);

  // what the race used to leave behind: four page channels, and one post sent to all of them (one group, four rows)
  const { env: e2, db: d2 } = make();
  const group = randomUUID(), other = randomUUID(), posts = [];
  for (let i = 0; i < 4; i++) {
    d2.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, 'u1', 'vane', '@anna', '{}', 1)`).run(`v${i}`);
    const id = randomUUID(); posts.push(id);
    d2.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u1', ?, 'WE CONNECTED VANE ON VANE!', 1, 'sent', 1780000000)").run(id, group, `v${i}`);
  }
  d2.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u1', 'v0', 'another post', 1, 'sent', 1779999000)").run(randomUUID(), other);
  const cookie = `vane_session=${await session.createSession(e2, new Request('https://vaneapp.dev/'), 'u1')}`;
  const get = async (q) => (await feed.onRequestGet({ request: new Request(`https://vaneapp.dev/api/feed?${q}`, { headers: { cookie } }), env: e2, params: {}, waitUntil() {} })).json();
  const before = await get('handle=anna&tab=posts');
  check('a post that went to four page channels shows once in the feed, not four times', before.posts.filter((p) => p.content.startsWith('WE CONNECTED')).length === 1 && before.posts.length === 2, JSON.stringify(before.posts.map((p) => p.content)));
  const r = await list(e2);
  check('listing the channels merges the copies into one, so the composer shows a single option', r.channels.filter((c) => c.platform === 'vane').length === 1 && d2.prepare("SELECT COUNT(*) AS n FROM channels WHERE type = 'vane'").get().n === 1);
  check('no post was lost on the way: all five are still there, on the one channel', d2.prepare("SELECT COUNT(*) AS n FROM posts WHERE channel_id = (SELECT id FROM channels WHERE type = 'vane')").get().n === 5);
  const after = await get('handle=anna&tab=posts');
  check('and the feed is the same afterwards: the announcement once, the other post once', after.posts.length === 2 && new Set(after.posts.map((p) => p.id)).size === 2);
}

console.log('\nThe composer');
{
  const js = read('public/assets/dashboard.js');
  check('it keeps the state and tells the person what to do instead of just hiding the option', /S\.profileChannel = r\.data\.profileChannel/.test(js) && /Turn it on in Profile/.test(js) && /db:migrate:profile-posts/.test(js));
  check('the option is a normal chip among the channels (not a connect button)', /c\.platform === 'vane' && c\.isActive === false/.test(js) && /data-id="' \+ esc\(c\.id\)/.test(js));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
