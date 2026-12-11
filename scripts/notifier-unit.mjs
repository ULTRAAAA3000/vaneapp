#!/usr/bin/env node
/** Your own Telegram bot for messages from your assistant: connecting, the encrypted token, sending, the daily cap.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as n from '${root}/functions/api/lib/notifier.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { n } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };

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
const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk } };
db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run('u1', 'a@example.com', 'Anna');
db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run('u2', 'b@example.com', 'Bob');

// a fake Telegram
const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
let calls = [], started = true, sendOk = true;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(u);
  const body = init?.body ? JSON.parse(init.body) : {};
  calls.push({ token: m?.[1], method: m?.[2], body });
  const reply = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  if (!m || m[1] !== TOKEN) return reply({ ok: false, description: 'Unauthorized' }, 401);
  if (m[2] === 'getMe') return reply({ ok: true, result: { username: 'anna_notes_bot' } });
  if (m[2] === 'getUpdates') return reply({ ok: true, result: started ? [{ message: { chat: { id: 555, type: 'private' } } }, { message: { chat: { id: -100, type: 'group' } } }] : [] });
  if (m[2] === 'sendMessage') return sendOk ? reply({ ok: true, result: {} }) : reply({ ok: false, description: 'bot was blocked by the user' }, 403);
  return reply({ ok: false }, 404);
};

console.log('\nConnecting');
check('nothing is connected at first', (await n.getNotifier(env, 'u1')) === null);
check('a token that is not a bot token is refused before Telegram is asked', (await n.connectNotifier(env, 'u1', 'hello')).ok === false && calls.length === 0);
check('a token Telegram does not know is refused', (await n.connectNotifier(env, 'u1', '999999999:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB')).ok === false);
started = false;
const early = await n.connectNotifier(env, 'u1', TOKEN);
check('without pressing Start the answer says to press Start, and nothing is stored', early.ok === false && /press Start/.test(early.error) && (await n.getNotifier(env, 'u1')) === null);
started = true; calls = [];
const ok = await n.connectNotifier(env, 'u1', `  ${TOKEN}  `);
check('with Start pressed it connects and names the bot', ok.ok === true && ok.botName === 'anna_notes_bot');
check('it says hello in the private chat (not the group)', calls.some((c) => c.method === 'sendMessage' && c.body.chat_id === '555'));
const row = db.prepare('SELECT token_enc, chat_id FROM notifier_bots WHERE user_id = ?').get('u1');
check('the token is stored encrypted, the chat is stored', row.chat_id === '555' && !row.token_enc.includes('AAAA') && row.token_enc.length > 40);
const info = await n.getNotifier(env, 'u1');
check('what the page can read has no token', info.botName === 'anna_notes_bot' && info.sentToday === 0 && !JSON.stringify(info).includes('AAAA'));

console.log('\nSending');
calls = [];
check('a message goes to the stored chat, with the real token', (await n.notify(env, 'u1', 'Three leads today')) === 'ok' && calls.length === 1 && calls[0].token === TOKEN && calls[0].body.chat_id === '555' && calls[0].body.text === 'Three leads today');
check('a long text is cut to the limit', (await n.notify(env, 'u1', 'x'.repeat(9000)), calls[1].body.text.length === n.MAX_TEXT));
check('the counter went up', (await n.getNotifier(env, 'u1')).sentToday === 2);
check('another account has no bot to write to', (await n.notify(env, 'u2', 'hi')) === 'not_set');
sendOk = false;
check('Telegram refusing is reported, not hidden', (await n.notify(env, 'u1', 'hi')) === 'fail');
sendOk = true;

console.log('\nThe daily cap');
db.prepare("UPDATE notifier_bots SET sent = ?, day = ? WHERE user_id = 'u1'").run(n.DAILY_CAP, new Date().toISOString().slice(0, 10));
calls = [];
check('at the cap nothing is sent', (await n.notify(env, 'u1', 'one more')) === 'limit' && calls.length === 0);
db.prepare("UPDATE notifier_bots SET day = '2020-01-01' WHERE user_id = 'u1'").run();
check('a new day starts from zero', (await n.notify(env, 'u1', 'new day')) === 'ok' && (await n.getNotifier(env, 'u1')).sentToday === 1);

console.log('\nRun now from the bot');
calls = [];
const again = await n.connectNotifier(env, 'u1', TOKEN, 'https://post.example.dev');
check('connecting with an address sets a webhook with a secret in the path', again.ok === true && calls.some((c) => c.method === 'setWebhook' && /^https:\/\/post\.example\.dev\/api\/notifier\/hook\/[0-9a-f]{32}$/.test(c.body.url)));
const secret = db.prepare('SELECT hook_secret FROM notifier_bots WHERE user_id = ?').get('u1').hook_secret;
const say = (chat, text) => n.handleHook(env, secret, { message: { text, chat: { id: chat } } });
calls = [];
await say(555, '/run only Reddit');
check('/run from the connected chat queues a request with its focus', db.prepare("SELECT text FROM agent_requests WHERE user_id = 'u1' AND taken_at IS NULL").get()?.text === 'only Reddit' && calls.some((c) => c.method === 'sendMessage' && /Queued/.test(c.body.text)));
calls = [];
await say(999, '/run');
check('a message from any other chat is ignored', db.prepare("SELECT COUNT(*) AS n FROM agent_requests WHERE user_id = 'u1'").get().n === 1 && calls.length === 0);
await n.handleHook(env, '0'.repeat(32), { message: { text: '/run', chat: { id: 555 } } });
check('a wrong secret does nothing', db.prepare('SELECT COUNT(*) AS n FROM agent_requests').get().n === 1);
calls = [];
await say(555, '/status');
check('/status says what is waiting', calls.some((c) => /Waiting: 1/.test(c.body.text)));
await say(555, '/run'); await say(555, '/run');
calls = [];
await say(555, '/run');
check('at most three requests wait at once', db.prepare("SELECT COUNT(*) AS n FROM agent_requests WHERE taken_at IS NULL").get().n === 3 && calls.some((c) => /already waiting/.test(c.body.text)));
const t1 = await n.takeRequest(env, 'u1');
check('the assistant takes the oldest request once', t1 && t1.text === 'only Reddit' && t1.waitingMore === 2);
check('nothing for another account', (await n.takeRequest(env, 'u2')) === null);
await n.takeRequest(env, 'u1'); await n.takeRequest(env, 'u1');
check('when all are taken there is none', (await n.takeRequest(env, 'u1')) === null);

console.log('\nChosen hours');
check('the default hours are 8, 13, 19', JSON.stringify((await n.getNotifier(env, 'u1')).hours) === '[8,13,19]');
check('typed hours are cleaned', JSON.stringify(n.cleanHours('14, 9 20 9').hours) === '[9,14,20]' && JSON.stringify(n.cleanHours('9:00 15:00').hours) === '[9,15]');
check('bad hours are refused', n.cleanHours('25').ok === false && n.cleanHours('3').ok === false && n.cleanHours('').ok === false && n.cleanHours('7 8 9 10 11 12 13 14 15').ok === false);
calls = [];
await say(555, '/times 10 16');
check('/times sets the hours', JSON.stringify((await n.getNotifier(env, 'u1')).hours) === '[10,16]' && calls.some((c) => /10:41, 16:41/.test(c.body.text)));
calls = [];
await say(555, '/times');
check('/times alone shows them', calls.some((c) => /10:41, 16:41/.test(c.body.text) && /Europe\/Kyiv/.test(c.body.text)));
check('PATCH-style save works', (await n.setHours(env, 'u1', [9, 14, 20])) === true && (await n.setHours(env, 'u2', [9])) === false);
const at = (iso) => new Date(iso);   // Kyiv is UTC+2 in December
check('an hour that is not chosen is not due', (await n.takeScheduledRun(env, 'u1', at('2026-12-11T10:41:00Z'))) === null);   // 12:41 Kyiv
const first = await n.takeScheduledRun(env, 'u1', at('2026-12-11T07:41:00Z'));   // 09:41 Kyiv
check('a chosen hour is due once, as run 1 of 3', first && first.index === 1 && first.total === 3);
check('the same hour does not run twice', (await n.takeScheduledRun(env, 'u1', at('2026-12-11T07:50:00Z'))) === null);
const last = await n.takeScheduledRun(env, 'u1', at('2026-12-11T18:41:00Z'));   // 20:41 Kyiv
check('the last hour is run 3 of 3', last && last.index === 3);
check('the next day runs again', (await n.takeScheduledRun(env, 'u1', at('2026-12-12T07:41:00Z'))) !== null);
check('another account has nothing due', (await n.takeScheduledRun(env, 'u2', at('2026-12-11T07:41:00Z'))) === null);

console.log('\nLeads with a button and a copy block');
const lm = n.leadMessage({ kind: 'lead', title: 'Needs a <Bluesky> scheduler', url: 'https://news.ycombinator.com/item?id=1', who: 'anna', why: 'asks directly', reply: 'Try this & that' });
check('a lead is HTML with an escaped title, a <pre> reply and an Open button', lm.parse_mode === 'HTML' && lm.text.includes('&lt;Bluesky&gt;') && lm.text.includes('<pre>Try this &amp; that</pre>') && lm.reply_markup.inline_keyboard[0][0].url === 'https://news.ycombinator.com/item?id=1');
check('bad lead lists are refused', n.cleanLeads([]).ok === false && n.cleanLeads([{ kind: 'lead', title: 'x', url: 'javascript:alert(1)' }]).ok === false && n.cleanLeads([{ kind: 'spam', title: 'x', url: 'https://a.b' }]).ok === false);
const good = n.cleanLeads([{ kind: 'conversation', title: 'How to grow on Mastodon', url: 'https://mastodon.social/@a/1', reply: 'Hi' }, { kind: 'weak', title: 'Old thread', url: 'https://lemmy.world/post/2' }]);
calls = [];
const sl = await n.sendLeads(env, 'u1', good.leads, 'Run 1 of 3');
check('the intro and every lead go out as separate messages', sl.sent === 2 && sl.stopped === null && calls.filter((c) => c.method === 'sendMessage').length === 3);
calls = [];
await n.notify(env, 'u1', 'Reply:\n```\nCopy <me>\n```');
check('a fenced block in a plain report becomes a tap-to-copy <pre>', calls[0].body.parse_mode === 'HTML' && calls[0].body.text.includes('<pre>Copy &lt;me&gt;</pre>'));

console.log('\nDisconnecting');
check('removing it leaves nothing to send to', (await n.removeNotifier(env, 'u1')) && (await n.notify(env, 'u1', 'hi')) === 'not_set' && (await n.getNotifier(env, 'u1')) === null);
check('a database without the table does not break the page', (await n.getNotifier({ DB: { prepare: () => { throw new Error('no such table'); } } }, 'u1')) === null);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { for (const f of failed) console.log(` FAILED: ${f}`); process.exit(1); }
