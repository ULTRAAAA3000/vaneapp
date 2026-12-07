#!/usr/bin/env node
/**
 * The conversion funnel (lib/funnel.ts) and the rule that keeps Cloudflare's own traffic out of the numbers (lib/trafficfilter.ts).
 * On the REAL code and the REAL schema.sql (in-memory SQLite).
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as funnel from '${root}/functions/api/lib/funnel.ts';`,
  `export * as filter from '${root}/functions/api/lib/trafficfilter.ts';`,
  `export * as range from '${root}/functions/api/lib/range.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { funnel, filter, range } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const NOW = 1_800_000_000;
const DAY = 86400;
const HOUR = 3600;

function make() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  return { db, env: { DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } } };
}

const { db, env } = make();
const user = (id, at) => db.prepare(`INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)`).run(id, `${id}@example.com`, at);
const channel = (id, u, type, at) => db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, created_at) VALUES (?, ?, ?, 'C', 'x', ?)`).run(id, u, type, at);
const post = (id, u, c, status, at, sentAt = null) => db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at, created_at) VALUES (?, ?, ?, ?, 'hi', ?, ?, ?, ?)`).run(id, id, u, c, at, status, sentAt, at);
const order = (id, u, paidAt) => db.prepare(`INSERT INTO orders (id, user_id, plan_id, provider, status, amount_cents, expires_at, paid_at, created_at) VALUES (?, ?, 'pro', 'monobank', 'paid', 500, ?, ?, ?)`).run(id, u, paidAt + DAY, paidAt, paidAt);
const view = (id, vid, path, asn, at = NOW - DAY) => db.prepare(`INSERT INTO web_views (id, sid, visitor_id, path, asn, started_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, `s-${id}`, vid, path, asn, at, at);

const since = NOW - 30 * DAY;

console.log('Cloudflare traffic');
check('a Cloudflare ASN is not human', filter.isNonHuman({ asn: 13335, asOrg: '', ua: 'Mozilla/5.0 Chrome/120' }));
check('every listed Cloudflare ASN is not human', filter.CLOUDFLARE_ASNS.every((a) => filter.isNonHuman({ asn: a, asOrg: '', ua: 'Mozilla/5.0' })));
check('the network name is enough', filter.isNonHuman({ asn: null, asOrg: 'Cloudflare, Inc.', ua: 'Mozilla/5.0' }));
check('a Cloudflare probe name is enough', filter.isNonHuman({ asn: 64500, asOrg: 'Example', ua: 'Cloudflare-Healthchecks/1.0' }));
check('an ordinary visitor is human', !filter.isNonHuman({ asn: 3320, asOrg: 'Deutsche Telekom AG', ua: 'Mozilla/5.0 (iPhone) Safari' }));
check('no network known is human', !filter.isNonHuman({ asn: null, asOrg: '', ua: 'Mozilla/5.0' }));

view('a', 'v-human', '/login', 3320);
view('b', 'v-cf', '/login', 13335);
view('c', 'v-cf2', '/', 209242);
view('d', 'v-unknown', '/', null);
const kept = db.prepare(`SELECT COUNT(*) n FROM web_views WHERE ${filter.HUMAN_VIEWS}`).get().n;
check('stored views: Cloudflare rows are left out, the rest stay', kept === 2, `kept=${kept}`);
const aliased = db.prepare(`SELECT COUNT(*) n FROM web_views v WHERE ${filter.humanViews('v.')}`).get().n;
check('the aliased form filters the same way', aliased === 2, `aliased=${aliased}`);

console.log('Funnel window');
// A goes all the way inside a day.
user('A', NOW - 20 * DAY); channel('cA', 'A', 'telegram', NOW - 20 * DAY + HOUR); post('pA', 'A', 'cA', 'sent', NOW - 20 * DAY + 2 * HOUR, NOW - 20 * DAY + 3 * HOUR); order('oA', 'A', NOW - 20 * DAY + DAY);
// B connects a channel ten days after signing up, then posts.
user('B', NOW - 20 * DAY); channel('cB', 'B', 'bluesky', NOW - 10 * DAY); post('pB', 'B', 'cB', 'scheduled', NOW - 10 * DAY + HOUR);
// C never does anything.
user('C', NOW - 15 * DAY);
// D only posts to its own profile channel (type 'vane'), never connects a network.
user('D', NOW - 15 * DAY); channel('cD', 'D', 'vane', NOW - 15 * DAY); post('pD', 'D', 'cD', 'sent', NOW - 15 * DAY + HOUR, NOW - 15 * DAY + HOUR);
// E signed up yesterday: its window is still open.
user('E', NOW - DAY); channel('cE', 'E', 'telegram', NOW - DAY + HOUR);
// F signed up before the period.
user('F', NOW - 40 * DAY); channel('cF', 'F', 'telegram', NOW - 40 * DAY);

const by = (f, key) => f.steps.find((s) => s.key === key);
const w7 = await funnel.buildFunnel(env, since, NOW, 7);
check('visitors count people only', by(w7, 'visitors').count === 2, JSON.stringify(by(w7, 'visitors')));
check('sign-in views count people only', by(w7, 'login').count === 1);
check('signed up counts the period, not the accounts before it', by(w7, 'registered').count === 5);
check('channel, 7 d: A and E (B took ten days, D has only the profile)', by(w7, 'channel').count === 2, JSON.stringify(by(w7, 'channel')));
check('channel: three stopped here', by(w7, 'channel').dropped === 3);
check('channel: average time from the sign-up is 1 hour', by(w7, 'channel').avgHours === 1);
check('scheduled counts only who passed the channel step', by(w7, 'posted').count === 1);
check('first post sent', by(w7, 'sent').count === 1 && by(w7, 'sent').avgHours === 3);
check('paid, with its time from the sign-up (24 h)', by(w7, 'paid').count === 1 && by(w7, 'paid').avgHours === 24);
check('the bars only go down', w7.steps.slice(2).every((s, i, a) => !i || s.count <= a[i - 1].count));
check('one sign-up is still inside its window', w7.open === 1, `open=${w7.open}`);
check('the window is reported', w7.windowDays === 7);

const w14 = await funnel.buildFunnel(env, since, NOW, 14);
check('channel, 14 d: B now counts too', by(w14, 'channel').count === 3, JSON.stringify(by(w14, 'channel')));
check('scheduled, 14 d: B posted an hour after its channel', by(w14, 'posted').count === 2);
const w1 = await funnel.buildFunnel(env, since, NOW, 1);
check('1 d window: paid on day 1 still counts (exactly 24 h)', by(w1, 'paid').count === 1);
check('1 d window keeps the same sign-ups', by(w1, 'registered').count === 5);

console.log('Window parameter');
const win = (q) => range.windowParam(new URL(`https://vaneapp.dev/x${q}`));
check('default is 7 days', win('') === 7);
check('an allowed value is taken', win('?window=14') === 14);
check('anything else falls back to 7', win('?window=999') === 7 && win('?window=abc') === 7);

if (failed.length) { console.error(`\n${failed.length} failed: ${failed.join('; ')}`); process.exit(1); }
console.log(`\n${passed} passed`);
