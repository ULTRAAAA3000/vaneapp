#!/usr/bin/env node
/**
 * vane_cancel_post, end to end: JSON-RPC requests to the real MCP handler (functions/api/v1/mcp.ts) with real API keys, on an in-memory
 * SQLite copy of schema.sql. A post that went to several channels together is one group of rows (one per channel); the tool cancels
 * some of those rows and leaves the others, and changes nothing until confirm is true. No network.  npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const out = join(dir, 'mcp.mjs');
await build({
  stdin: { contents: "export { onRequestPost } from './functions/api/v1/mcp.ts'; export { generateApiKey } from './functions/api/lib/apikeys.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
});
const m = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

const NOW = Math.floor(Date.now() / 1000);
const db = new DatabaseSync(':memory:');
db.exec(readFileSync('schema.sql', 'utf8'));
db.exec(`INSERT INTO users (id, email) VALUES ('live', 'l@example.com'), ('tst', 't@example.com'), ('other', 'o@example.com')`);
db.exec(`INSERT INTO subscriptions (user_id, plan, status, current_period_end) VALUES ('live', 'api', 'active', ${NOW + 86400 * 20}), ('tst', 'api', 'active', ${NOW + 86400 * 20}), ('other', 'api', 'active', ${NOW + 86400 * 20})`);
const wrap = (sql) => { const make = (args) => ({
  bind: (...a) => make(a),
  async first() { return db.prepare(sql).get(...args) ?? null; },
  async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...args) }; },
  _exec() { return db.prepare(sql).run(...args); },
}); return make([]); };
const env = { MODERATION_OFF: '1', ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: wrap, async batch(list) { db.exec('BEGIN'); try { for (const s of list) s._exec(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return []; } } };

const keys = {};
for (const [user, mode] of [['live', 'live'], ['tst', 'test'], ['other', 'live']]) {
  const k = await m.generateApiKey('post', mode);
  db.prepare(`INSERT INTO api_keys (id, user_id, name, scope, mode, key_hash, hint) VALUES (?, ?, 'k', 'post', ?, ?, ?)`).run(`key-${user}`, user, mode, k.hash, k.hint);
  keys[user] = k.secret;
}
const ch = {};
for (const u of ['live', 'tst', 'other']) {
  ch[u] = { tg: crypto.randomUUID(), dt: crypto.randomUUID(), bs: crypto.randomUUID() };
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, ?, 'telegram', 'My Telegram', '{}'), (?, ?, 'devto', 'My Dev.to', '{}'), (?, ?, 'bluesky', 'My Bluesky', '{}')`).run(ch[u].tg, u, ch[u].dt, u, ch[u].bs, u);
}
// One post, scheduled together on three channels = one group of three rows.
const group = (user, status = 'scheduled', channels = ['tg', 'dt', 'bs'], statuses = {}) => {
  const g = crypto.randomUUID();
  const rows = {};
  for (const c of channels) {
    rows[c] = crypto.randomUUID();
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status) VALUES (?, ?, ?, ?, 'Launch day post', ?, ?)`).run(rows[c], g, user, ch[user][c], NOW + 3600, statuses[c] ?? status);
  }
  return { g, rows };
};
const status = (id) => db.prepare('SELECT status FROM posts WHERE id = ?').get(id).status;

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
console.error = () => {};
let rpcId = 0;
async function rpc(user, method, params) {
  const req = new Request('https://x.dev/api/v1/mcp', { method: 'POST', headers: { authorization: `Bearer ${keys[user]}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const res = await m.onRequestPost({ request: req, env, waitUntil: () => {} });
  return res.json();
}
const call = async (user, name, args = {}) => (await rpc(user, 'tools/call', { name, arguments: args })).result;
const txt = (r) => r.content.map((c) => c.text).join('\n');
const cancel = (user, args) => call(user, 'vane_cancel_post', args);
// the channels of a group come in no fixed order, so "stays scheduled on A, B" is checked as a set
const stays = (t, names) => { const m = /stays scheduled on ([^.]*\))\./.exec(t.replace(/\)\s*\./g, ').')); return !!m && names.every((n) => m[1].includes(n)) && m[1].split('), ').length === names.length; };

console.log('The tool');
{
  const tool = (await rpc('live', 'tools/list')).result.tools.find((t) => t.name === 'vane_cancel_post');
  check('it is listed, with a title and destructive hints', !!tool && tool.title === 'Cancel a scheduled post' && tool.annotations.destructiveHint === true && tool.annotations.readOnlyHint === false);
  check('it takes group_id, channels and confirm; only group_id is required', !!tool && Object.keys(tool.inputSchema.properties).join() === 'group_id,channels,confirm' && tool.inputSchema.required.join() === 'group_id');
  const a = group('live');
  const list = txt(await call('live', 'vane_list_posts', { view: 'upcoming' }));
  check('the upcoming list shows the group id to cancel by', list.includes(`group=${a.g}`), list.slice(0, 200));
  check('one line per post, with all three channels in it', list.split('\n').filter((l) => l.includes(a.g)).length === 1 && ['Telegram', 'Dev.to', 'Bluesky'].every((n) => list.includes(n)));
}

console.log('Preview: nothing changes until confirm is true');
{
  const a = group('live');
  const r = await cancel('live', { group_id: a.g, channels: ['devto'] });
  check('without confirm it only previews', !r.isError && /^Preview, nothing was cancelled/.test(txt(r)), txt(r));
  check('the preview says where it would be cancelled and where it stays', /from My Dev\.to \(devto\)\./.test(txt(r)) && stays(txt(r), ['My Telegram (telegram)', 'My Bluesky (bluesky)']), txt(r));
  check('nothing changed in the database', Object.values(a.rows).every((id) => status(id) === 'scheduled'));
  const r2 = await cancel('live', { group_id: a.g, channels: ['devto'], confirm: false });
  check('confirm: false is a preview too', /^Preview/.test(txt(r2)) && status(a.rows.dt) === 'scheduled');
  const r3 = await cancel('live', { group_id: a.g, channels: ['devto'], confirm: 'yes' });
  check('anything but true is a preview (a string is not a yes)', /^Preview/.test(txt(r3)) && status(a.rows.dt) === 'scheduled');
}

console.log('Cancelling on one network only (kept on Telegram, removed on Dev.to)');
{
  const a = group('live');
  const r = await cancel('live', { group_id: a.g, channels: ['devto'], confirm: true });
  check('it answers what was cancelled and what stays', !r.isError && /Cancelled on My Dev\.to \(devto\)\./.test(txt(r)) && stays(txt(r), ['My Telegram (telegram)', 'My Bluesky (bluesky)']), txt(r));
  check('Dev.to is cancelled, Telegram and Bluesky are still scheduled', status(a.rows.dt) === 'cancelled' && status(a.rows.tg) === 'scheduled' && status(a.rows.bs) === 'scheduled');
  const list = txt(await call('live', 'vane_list_posts', { view: 'upcoming' }));
  check('the list now shows the post on the two channels that are left', list.includes(a.g) && !list.split('\n').find((l) => l.includes(a.g)).includes('Dev.to'));
  const again = await cancel('live', { group_id: a.g, channels: ['devto'], confirm: true });
  check('asking for Dev.to again is refused, saying where it is still scheduled', again.isError && /not scheduled on: devto/.test(txt(again)) && /My Telegram/.test(txt(again)), txt(again));
}

console.log('Naming the channels');
{
  const a = group('live');
  const byName = await cancel('live', { group_id: a.g, channels: ['my bluesky'], confirm: true });
  check('by channel name (any case)', !byName.isError && status(a.rows.bs) === 'cancelled' && status(a.rows.tg) === 'scheduled');
  const byId = await cancel('live', { group_id: a.g, channels: [ch.live.tg], confirm: true });
  check('by channel id', !byId.isError && status(a.rows.tg) === 'cancelled' && status(a.rows.dt) === 'scheduled');
  const b = group('live');
  const two = await cancel('live', { group_id: b.g, channels: ['telegram', 'devto'], confirm: true });
  check('two at once; the third stays', !two.isError && status(b.rows.tg) === 'cancelled' && status(b.rows.dt) === 'cancelled' && status(b.rows.bs) === 'scheduled');
  const c = group('live');
  const bad = await cancel('live', { group_id: c.g, channels: ['devto', 'mastodon'], confirm: true });
  check('one unknown channel refuses the whole call and cancels nothing', bad.isError && /mastodon/.test(txt(bad)) && Object.values(c.rows).every((id) => status(id) === 'scheduled'), txt(bad));
}

console.log('The whole post');
{
  const a = group('live');
  const r = await cancel('live', { group_id: a.g, confirm: true });
  check('no channels: every channel it was scheduled to', !r.isError && Object.values(a.rows).every((id) => status(id) === 'cancelled') && !/stays scheduled/.test(txt(r)), txt(r));
  const b = group('live');
  const p = await cancel('live', { group_id: b.g });
  check('no channels and no confirm: a preview of the whole post', /^Preview/.test(txt(p)) && ['My Telegram', 'My Dev.to', 'My Bluesky'].every((n) => txt(p).includes(n)) && Object.values(b.rows).every((id) => status(id) === 'scheduled'));
}

console.log('What cannot be cancelled');
{
  const sent = group('live', 'sent');
  const r = await cancel('live', { group_id: sent.g, channels: ['devto'], confirm: true });
  check('a sent post is not touched, and the answer points to the history', r.isError && /No scheduled post/.test(txt(r)) && /history/.test(txt(r)) && status(sent.rows.dt) === 'sent', txt(r));
  const busy = group('live', 'processing');
  const rb = await cancel('live', { group_id: busy.g, confirm: true });
  check('a post that is being sent is refused', rb.isError && /already being sent/.test(txt(rb)) && Object.values(busy.rows).every((id) => status(id) === 'processing'), txt(rb));
  const mixed = group('live', 'scheduled', ['tg', 'dt', 'bs'], { tg: 'processing' });
  const ask = await cancel('live', { group_id: mixed.g, channels: ['telegram'], confirm: true });
  check('one channel already being sent cannot be named', ask.isError && /not scheduled on: telegram/.test(txt(ask)) && status(mixed.rows.tg) === 'processing', txt(ask));
  const rest = await cancel('live', { group_id: mixed.g, confirm: true });
  check('cancelling the rest leaves the channel that is being sent alone', !rest.isError && status(mixed.rows.dt) === 'cancelled' && status(mixed.rows.bs) === 'cancelled' && status(mixed.rows.tg) === 'processing' && /stays scheduled on My Telegram/.test(txt(rest)), txt(rest));
  const gone = await cancel('live', { group_id: crypto.randomUUID(), confirm: true });
  check('an unknown group id says so', gone.isError && /No scheduled post/.test(txt(gone)));
}

console.log('Input and isolation');
{
  const none = await cancel('live', {});
  check('group_id is required', none.isError && /group_id is required/.test(txt(none)));
  const junk = await cancel('live', { group_id: "x'; DROP TABLE posts; --", confirm: true });
  check('a group id that is not an id is refused', junk.isError && /group_id is required/.test(txt(junk)) && db.prepare('SELECT COUNT(*) n FROM posts').get().n > 0);
  const notList = await cancel('live', { group_id: crypto.randomUUID(), channels: 'devto' });
  check('channels must be a list', notList.isError && /list of channel/.test(txt(notList)));
  const theirs = group('other');
  const r = await cancel('live', { group_id: theirs.g, confirm: true });
  check("another account's post cannot be cancelled", r.isError && /No scheduled post/.test(txt(r)) && Object.values(theirs.rows).every((id) => status(id) === 'scheduled'), txt(r));
}

console.log('A test key');
{
  const a = group('tst');
  const r = await cancel('tst', { group_id: a.g, channels: ['devto'], confirm: true });
  check('it says TEST MODE and changes nothing', !r.isError && /TEST MODE/.test(txt(r)) && Object.values(a.rows).every((id) => status(id) === 'scheduled'), txt(r));
}

console.log('Agent log');
{
  const lines = db.prepare(`SELECT message FROM agent_events WHERE message LIKE '%vane_cancel_post%'`).all().map((x) => x.message).join('\n');
  check('every call leaves a line, without the post text', /vane_cancel_post\(1 of 3 channels\)/.test(lines) && !/Launch day post/.test(lines), lines.split('\n').slice(0, 3).join(' | '));
}

if (failed.length) { console.log(`\n${failed.length} failed: ${failed.join('; ')}`); process.exit(1); }
console.log(`\n${passed} passed, 0 failed`);
