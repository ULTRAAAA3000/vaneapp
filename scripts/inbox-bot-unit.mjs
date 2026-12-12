#!/usr/bin/env node
/** The Vane Inbox bot (its own bot, not Analytics): linking, /stop and /resume, alerts to the linked chat only.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as bot from '${root}/functions/api/lib/inboxbot.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { bot } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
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
const DB = { prepare: mk, async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };
const env = { DB, INBOX_BOT_TOKEN: 'inbox-token', INBOX_BOT_SECRET: 's', INBOX_BOT_USERNAME: 'MyInboxBot', ANALYTICS_BOT_TOKEN: 'analytics-token' };
db.prepare("INSERT INTO users (id, email) VALUES ('u1', 'a@example.com'), ('u2', 'b@example.com')").run();

const sent = [];
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init?.body ?? '{}') }); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }); };
const upd = (chat, text, lang = 'en') => bot.handleUpdate(env, { message: { text, chat: { id: chat, type: 'private' }, from: { language_code: lang } } });

check('configured needs token and secret', bot.botConfigured(env) && !bot.botConfigured({ DB }));
check('username without @, with default', bot.botUsername({ INBOX_BOT_USERNAME: '@X' }) === 'X' && bot.botUsername({}) === 'VaneInboxBot');
check('not linked at first', (await bot.inboxBot(env, 'u1')) === null);

const l = await bot.newLinkCode(env, 'u1');
check('link code is 14 chars', /^[A-Z2-9]{14}$/.test(l.code));
const l2 = await bot.newLinkCode(env, 'u1');
check('a new code replaces the old one', db.prepare('SELECT COUNT(*) n FROM inbox_bot_links').get().n === 1 && l2.code !== l.code);

await upd(111, `/start ${l.code}`);
check('an old code does not link', (await bot.inboxBot(env, 'u1')) === null);
await upd(111, `/start ${l2.code}`, 'ru');
const b = await bot.inboxBot(env, 'u1');
check('a valid code links the chat (alerts on, language guessed)', b?.chatId === '111' && b.alerts === true && b.lang === 'ru');
check('replies come from the Inbox bot token', sent.length > 0 && sent.every((s) => s.url.includes('inbox-token')) && !sent.some((s) => s.url.includes('analytics-token')));
check('the code is used up', db.prepare('SELECT COUNT(*) n FROM inbox_bot_links').get().n === 0);

const item = { network: 'bluesky', author: 'bob', text: 'Nice <b>post</b>', url: 'https://bsky.app/x', on_text: 'my post' };
sent.length = 0;
check('alert goes to the linked chat', (await bot.alertUser(env, 'u1', item, 'Bluesky')) === true && sent[0].body.chat_id === '111' && sent[0].url.includes('inbox-token'));
check('html in the item is escaped, button has the link', sent[0].body.text.includes('&lt;b&gt;') && sent[0].body.reply_markup.inline_keyboard[0][0].url === 'https://bsky.app/x');
check('no alert for an account that did not link', (await bot.alertUser(env, 'u2', item, 'Bluesky')) === false);

await upd(111, '/stop');
sent.length = 0;
check('/stop pauses the alerts', (await bot.alertUser(env, 'u1', item, 'Bluesky')) === false && sent.length === 0 && (await bot.inboxBot(env, 'u1')).alerts === false);
await upd(111, '/resume');
check('/resume turns them on', (await bot.inboxBot(env, 'u1')).alerts === true);
check('setAlerts false for an unlinked account', (await bot.setAlerts(env, 'u2', true)) === false);

await upd(222, '/start NOPE');
check('a stranger chat is not linked', db.prepare('SELECT COUNT(*) n FROM inbox_bot WHERE chat_id = ?').get('222').n === 0);

const l3 = await bot.newLinkCode(env, 'u2');
await upd(111, `/start ${l3.code}`);
check('one chat belongs to one account', (await bot.inboxBot(env, 'u1')) === null && (await bot.inboxBot(env, 'u2'))?.chatId === '111');

await upd(111, '/unlink');
check('/unlink forgets the chat', (await bot.inboxBot(env, 'u2')) === null);

globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot was blocked by the user' }), { status: 403, headers: { 'content-type': 'application/json' } });
const l4 = await bot.newLinkCode(env, 'u1');
db.prepare("INSERT INTO inbox_bot (user_id, chat_id) VALUES ('u1', '333')").run();
await bot.alertUser(env, 'u1', item, 'Bluesky');
check('a blocked bot drops the chat', (await bot.inboxBot(env, 'u1')) === null);

const st = await bot.botState(env, 'u1');
check('botState shape', st.configured === true && st.username === 'MyInboxBot' && st.linked === false);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
