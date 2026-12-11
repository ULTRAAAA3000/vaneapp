#!/usr/bin/env node
/** Link click counts: short links in posts, the redirect and its counter, the list, and the media kit.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as lc from '${root}/functions/api/lib/linkclicks.ts';`,
  `export * as create from '${root}/functions/api/posts/create.ts';`,
  `export * as redirect from '${root}/functions/l/[code].ts';`,
  `export * as creator from '${root}/functions/api/lib/creator.ts';`,
  `export * as pages from '${root}/functions/api/lib/creatorpages.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { lc, create, redirect, creator, pages } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };
const NOW = Math.floor(Date.now() / 1000);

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
const env = { DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } } };
db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run('u1', 'a@example.com', 'Anna');
db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run('u2', 'b@example.com', 'Bob');
db.prepare("INSERT INTO creator_pass (user_id, status, current_period_end) VALUES ('u1', 'active', NULL)").run();
const CH1 = '11111111-1111-4111-8111-111111111111', CH2 = '22222222-2222-4222-8222-222222222222';
db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@anna', 'x')").run(CH1);
db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'bluesky', 'bsky', 'x')").run(CH2);

console.log('\nThe text');
{
  const t = 'Read https://example.com/a?x=1, and (https://example.com/b). Again https://example.com/a?x=1.';
  check('links are found without the sentence punctuation, once each', JSON.stringify(lc.linksIn(t)) === JSON.stringify(['https://example.com/a?x=1', 'https://example.com/b']));
  const out = lc.swapLinks(t, (u) => `<${u.length}>`);
  check('swapping keeps the text around the links', out === 'Read <25>, and (<21>). Again <25>.');
  check('a link that is already a short link is left alone', lc.swapLinks('go https://vaneapp.dev/l/abcdefg now', () => 'X') === 'go https://vaneapp.dev/l/abcdefg now');
  check('the length check uses the length the short link will have', lc.withShortLength('x https://example.com/very/long/path/that/goes/on/and/on/forever').length === 2 + 'https://vaneapp.dev/l/'.length + lc.CODE_LEN);
  const c = lc.newCode();
  check('a code is 7 characters from a readable alphabet', /^[abcdefghjkmnpqrstuvwxyz23456789]{7}$/.test(c));
}

console.log('\nA post with "count clicks"');
const base = { content: 'Hello https://example.com/shop and https://example.com/blog', mediaUrl: null, channels: [{ id: CH1, type: 'telegram' }, { id: CH2, type: 'bluesky' }], scheduledAt: NOW + 3600, now: NOW, utm: true, track: true };
const r = await create.insertPostGroup(env, 'u1', base);
check('the post is saved', r.ok === true);
const posts = db.prepare('SELECT channel_id, content FROM posts ORDER BY channel_id').all();
check('each channel gets short links instead of the real ones', posts.length === 2 && posts.every((p) => (p.content.match(/https:\/\/vaneapp\.dev\/l\/[a-z0-9]{7}/g) ?? []).length === 2 && !p.content.includes('example.com')));
const rows = db.prepare('SELECT code, network, url, target, clicks FROM link_clicks ORDER BY network, url').all();
check('four rows: two links on two channels, so the networks can be told apart', rows.length === 4 && new Set(rows.map((x) => x.code)).size === 4);
const t0 = rows.find((x) => x.network === 'telegram' && x.url.includes('/shop'));
check('the visitor lands on the real link with the utm_source of the network, the list keeps the link as written', t0.target === 'https://example.com/shop?utm_source=telegram&utm_medium=social' && t0.url === 'https://example.com/shop');
check('every counter starts at zero', rows.every((x) => x.clicks === 0));

const plain = await create.insertPostGroup(env, 'u1', { ...base, track: false, utm: false });
check('without it nothing is counted and the text is left alone', plain.ok && db.prepare("SELECT count(*) n FROM link_clicks").get().n === 4 && db.prepare("SELECT content FROM posts WHERE group_id = ?").get(plain.groupId).content === base.content);

console.log('\nThe redirect');
const tg = rows.find((x) => x.network === 'telegram' && x.url.includes('/shop'));
const go = (code, ua = 'Mozilla/5.0 (iPhone) Safari/604.1', method = 'GET') => redirect.onRequest({ request: new Request(`https://vaneapp.dev/l/${code}`, { method, headers: ua ? { 'user-agent': ua } : {} }), env, params: { code }, waitUntil() {}, data: {} });
const a = await go(tg.code);
check('opening the short link sends the visitor to the real page', a.status === 302 && a.headers.get('location') === tg.target && a.headers.get('cache-control') === 'no-store');
check('and counts one click', db.prepare('SELECT clicks, last_click_at FROM link_clicks WHERE code = ?').get(tg.code).clicks === 1);
await go(tg.code, 'TelegramBot (like TwitterBot)');
await go(tg.code, 'Mozilla/5.0 (compatible; Googlebot/2.1)');
await go(tg.code, null);
await go(tg.code, 'Mozilla/5.0 Safari', 'HEAD');
check('link previews, crawlers, a missing user agent and HEAD requests are not counted', db.prepare('SELECT clicks FROM link_clicks WHERE code = ?').get(tg.code).clicks === 1);
const bot = await go(tg.code, 'Slackbot-LinkExpanding 1.0');
check('they still get the redirect, so previews work', bot.status === 302);
await go(tg.code); await go(tg.code);
check('real visitors keep adding up', db.prepare('SELECT clicks FROM link_clicks WHERE code = ?').get(tg.code).clicks === 3);
check('an unknown code and a malformed one are 404', (await go('zzzzzzz')).status === 404 && (await go("a'b")).status === 404 && (await go('ABCDEFG')).status === 404);

console.log('\nThe list');
const bsk = rows.find((x) => x.network === 'bluesky' && x.url.includes('/shop'));
await go(bsk.code);
const list = await lc.listLinks(env, 'u1', 0);
check('one line per link, the channels added up, the most clicked first', list.links.length === 2 && list.links[0].url === 'https://example.com/shop' && list.links[0].clicks === 4);
check('with the clicks of each network', list.links[0].networks[0].network === 'telegram' && list.links[0].networks[0].clicks === 3 && list.links[0].networks[1].clicks === 1);
check('and the total', list.total === 4);
check('another account sees none of it', (await lc.listLinks(env, 'u2', 0)).links.length === 0);
check('an old link is outside a short window', (await lc.listLinks(env, 'u1', NOW + 10)).links.length === 0);
check('a database without the table gives an empty list, not an error', (await lc.listLinks({ DB: { prepare: () => { throw new Error('no such table: link_clicks'); } } }, 'u1', 0)).links.length === 0);

console.log('\nThe media kit');
const kit = await creator.saveKit(env, 'u1', { slug: 'anna', title: 'Anna', show: { links: true }, published: true });
check('"link clicks" is a switch of the kit, off by default', kit.ok && kit.value.show.links === true && creator.DEFAULT_SHOW.links === false);
const pub = await creator.publicKit(env, 'anna');
check('the public kit carries the most clicked links', pub.links.length === 1 && pub.links[0].clicks === 4 && pub.links[0].url.includes('/shop'));
const html = pages.renderKit(pub);
check('the page shows host and path with the count, and no query string', html.includes('example.com/shop') && html.includes('4 clicks') && !html.includes('utm_source'));
await creator.saveKit(env, 'u1', { slug: 'anna', title: 'Anna', show: { links: false }, published: true });
const off = await creator.publicKit(env, 'anna');
check('switched off, the links are not in the page', off.links === undefined && !pages.renderKit(off).includes('clicks'));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { for (const f of failed) console.log(` FAILED: ${f}`); process.exit(1); }
