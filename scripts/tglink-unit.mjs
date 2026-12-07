#!/usr/bin/env node
/**
 * Quick Connect without a code in the channel: pressing Start in the bot links the Telegram account, adding the bot to a channel
 * proves the channel, the dashboard lists it and "Connect" turns it into a channel. Real code and the real schema.sql
 * (in-memory SQLite); Telegram is a fake fetch.   npm run test:unit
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
  `export * as hook from '${root}/functions/api/telegram/webhook.ts';`,
  `export * as link from '${root}/functions/api/channels/quick/link.ts';`,
  `export * as detected from '${root}/functions/api/channels/quick/detected.ts';`,
  `export * as add from '${root}/functions/api/channels/add.ts';`,
  `export * as tg from '${root}/functions/api/lib/tglink.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { hook, link, detected, add, tg, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const quiet = console.error; console.error = () => {};

const NOW = Math.floor(Date.now() / 1000);
const BOT_TOKEN = '1234567890:' + 'A'.repeat(35);
const SECRET = 's'.repeat(32);
const BOT_ID = 777;

// ───────────────────────── a fake Telegram ─────────────────────────
const sent = [];                      // messages the bot sent: { to, text }
let admins = new Set();               // `${chatId}:${userId}` that Telegram reports as administrators
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const m = /^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/.exec(String(url));
  if (!m) return realFetch(url, init);
  const body = init?.body ? JSON.parse(init.body) : {};
  const ok = (result) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
  if (m[1] === 'sendMessage') { sent.push({ to: body.chat_id, text: body.text }); return ok({ message_id: 1 }); }
  if (m[1] === 'getMe') return ok({ id: BOT_ID, username: 'VanePublishBot' });
  if (m[1] === 'getChat') return ok({ id: Number(body.chat_id), type: Number(body.chat_id) === -1005 ? 'supergroup' : 'channel', title: `Chat ${body.chat_id}` });
  if (m[1] === 'getChatMember') {
    if (body.user_id === BOT_ID) return ok({ status: 'administrator', can_post_messages: true });
    return ok({ status: admins.has(`${body.chat_id}:${body.user_id}`) ? 'administrator' : 'member' });
  }
  return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'unexpected' }), { status: 400 });
};

// ───────────────────────── a fake D1 on in-memory SQLite ─────────────────────────
function fresh(extra = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const wrap = (sql) => { let args = []; const st = {
    bind(...a) { args = a; return st; },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
  }; return st; };
  const DB = {
    prepare: wrap,
    async batch(stmts) { db.exec('BEGIN'); try { const out = []; for (const s of stmts) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB, SYSTEM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, ...extra };
  for (const id of ['alice', 'bob']) db.prepare(`INSERT INTO users (id, email) VALUES (?, ?)`).run(id, `${id}@example.com`);
  return { db, env };
}

async function call(env, handler, { method = 'GET', path, user, body, headers: extra = {} }) {
  const headers = { 'cf-connecting-ip': '203.0.113.7', ...extra };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  if (method !== 'GET') { headers.origin = 'https://vaneapp.dev'; headers['sec-fetch-site'] = 'same-origin'; headers['content-type'] = 'application/json'; }
  const req = new Request(`https://vaneapp.dev${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, data, text };
}

const getLink = (env, user) => call(env, link.onRequestPost, { method: 'POST', path: '/api/channels/quick/link', user, body: {} });
const getDetected = (env, user) => call(env, detected.onRequestGet, { path: '/api/channels/quick/detected', user });
const codeOf = (url) => /start=([A-Z0-9]+)$/.exec(url)?.[1];
let uid = 0;
const hook1 = (env, update, secret = SECRET) => call(env, hook.onRequestPost, { method: 'POST', path: '/api/telegram/webhook', body: update, headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {} });
const startMsg = (from, text, lang = 'ru') => ({ update_id: ++uid, message: { message_id: 1, from: { id: from, is_bot: false, first_name: 'A', username: `tg${from}`, language_code: lang }, chat: { id: from, type: 'private' }, date: NOW, text } });
const botAdded = (by, chat, o = {}, lang = 'en') => ({ update_id: ++uid, my_chat_member: { chat, from: { id: by, is_bot: false, first_name: 'A', language_code: lang }, date: NOW, old_chat_member: { user: { id: BOT_ID, is_bot: true }, status: 'left' }, new_chat_member: { user: { id: BOT_ID, is_bot: true }, status: 'administrator', can_post_messages: true, ...o } } });
const channel = (id, title = `Chat ${id}`) => ({ id, type: 'channel', title });
const rows = (db, sql, ...a) => db.prepare(sql).all(...a);

/** alice has pressed Start with her Telegram account 1001 (an administrator of channel -1001). */
async function linkedWorld() {
  const w = fresh();
  admins = new Set(['-1001:1001', '-1002:1001']);
  sent.length = 0;
  const l = await getLink(w.env, 'alice');
  await hook1(w.env, startMsg(1001, `/start ${codeOf(l.data.url)}`));
  return w;
}

// ───────────────────────── 1. the t.me link ─────────────────────────
console.log('\nThe link in step 1');
{
  const { env, db } = fresh();
  check('signed out: 401', (await call(env, link.onRequestPost, { method: 'POST', path: '/api/channels/quick/link', body: {} })).status === 401);
  const off = fresh({ SYSTEM_BOT_TOKEN: undefined });
  check('without the shared bot configured: 503 (the dashboard offers Custom bot)', (await getLink(off.env, 'alice')).status === 503);
  const a = await getLink(env, 'alice');
  check('it is a t.me link to the shared bot with a 16-character one-time code', a.status === 200 && /^https:\/\/t\.me\/VanePublishBot\?start=[A-HJKMNP-Z2-9]{16}$/.test(a.data.url) && a.data.expiresAt > NOW + 800 && a.data.expiresAt <= NOW + 905, JSON.stringify(a.data));
  const named = fresh({ SYSTEM_BOT_USERNAME: '@MyOtherBot' });
  check('another bot name works (SYSTEM_BOT_USERNAME, with or without @)', (await getLink(named.env, 'alice')).data.url.startsWith('https://t.me/MyOtherBot?start='));
  const b = await getLink(env, 'alice');
  check('a new link replaces the old code', codeOf(a.data.url) !== codeOf(b.data.url) && rows(db, 'select code from telegram_link_codes where user_id = ?', 'alice').length === 1 && rows(db, 'select code from telegram_link_codes')[0].code === codeOf(b.data.url));
  const d = await getDetected(env, 'alice');
  check('before Start: not linked, no channels, and the "choose a channel" link opens Telegram\'s picker with Post messages on', d.status === 200 && d.data.linked === false && d.data.channels.length === 0 && d.data.addUrl === 'https://t.me/VanePublishBot?startchannel&admin=post_messages', JSON.stringify(d.data));
  check('the listing needs a signed-in user', (await call(env, detected.onRequestGet, { path: '/api/channels/quick/detected' })).status === 401);
}

// ───────────────────────── 2. pressing Start ─────────────────────────
console.log('\nPressing Start in the bot');
{
  const w = fresh(); admins = new Set(); sent.length = 0;
  const l = await getLink(w.env, 'alice');
  check('the webhook refuses a request without Telegram\'s secret', (await hook1(w.env, startMsg(1001, '/start x'), '')).status === 401 && (await hook1(w.env, startMsg(1001, '/start x'), 'wrong')).status === 401);
  const r = await hook1(w.env, startMsg(1001, `/start ${codeOf(l.data.url)}`));
  const acc = rows(w.db, 'select user_id, tg_user_id, tg_username from telegram_accounts');
  check('Start with the code links the Telegram account to the Vane account', r.status === 200 && acc.length === 1 && acc[0].user_id === 'alice' && acc[0].tg_user_id === '1001' && acc[0].tg_username === 'tg1001', JSON.stringify(acc));
  check('the bot answers in the person\'s language and says what to do next', sent.length === 1 && sent[0].to === 1001 && /привязан/.test(sent[0].text) && /Выбрать канал/.test(sent[0].text), JSON.stringify(sent));
  check('the code is single use', rows(w.db, 'select * from telegram_link_codes').length === 0);
  sent.length = 0;
  await hook1(w.env, startMsg(1002, `/start ${codeOf(l.data.url)}`, 'en'));
  check('using it again links nobody and says the link is used up', rows(w.db, 'select * from telegram_accounts').length === 1 && /expired or was already used/.test(sent[0]?.text ?? ''), JSON.stringify(sent));
  sent.length = 0;
  await hook1(w.env, startMsg(1003, '/start', 'uk'));
  check('a bare /start explains where to begin (no account is linked)', /Vane/.test(sent[0]?.text ?? '') && /Відкрити Telegram/.test(sent[0].text) && rows(w.db, 'select * from telegram_accounts').length === 1);
  sent.length = 0;
  await hook1(w.env, startMsg(1003, 'hello there'));
  check('anything else said to the bot gets no answer', sent.length === 0);
  const d = await getDetected(w.env, 'alice');
  check('the dashboard now sees the link', d.data.linked === true && d.data.account.username === 'tg1001' && d.data.account.linkedAt >= NOW - 5, JSON.stringify(d.data));
  await hook1(w.env, startMsg(1001, '/start NOTACODE'));
  check('a made-up code does nothing', rows(w.db, 'select * from telegram_accounts').length === 1);

  // codes expire
  const l2 = await getLink(w.env, 'bob');
  w.db.prepare('update telegram_link_codes set expires_at = ?').run(NOW - 1);
  sent.length = 0;
  await hook1(w.env, startMsg(2002, `/start ${codeOf(l2.data.url)}`, 'en'));
  check('an expired code does nothing', rows(w.db, 'select * from telegram_accounts where user_id = ?', 'bob').length === 0 && /expired/.test(sent[0]?.text ?? ''));

  // re-linking
  const l3 = await getLink(w.env, 'alice');
  await hook1(w.env, startMsg(1004, `/start ${codeOf(l3.data.url)}`));
  const a2 = rows(w.db, 'select tg_user_id from telegram_accounts where user_id = ?', 'alice');
  check('a different Telegram account replaces the old one ("Use a different account")', a2.length === 1 && a2[0].tg_user_id === '1004');
  const l4 = await getLink(w.env, 'bob');
  await hook1(w.env, startMsg(1004, `/start ${codeOf(l4.data.url)}`));
  const owner = rows(w.db, 'select user_id from telegram_accounts where tg_user_id = ?', '1004');
  check('one Telegram account belongs to one Vane account: the latest link wins', owner.length === 1 && owner[0].user_id === 'bob' && rows(w.db, 'select * from telegram_accounts where user_id = ?', 'alice').length === 0);
}

// ───────────────────────── 3. the bot is added to a channel ─────────────────────────
console.log('\nAdding the bot to a channel');
{
  const w = await linkedWorld();
  await hook1(w.env, botAdded(1001, channel(-1001, 'My News'), {}, 'ru'));
  const d = await getDetected(w.env, 'alice');
  check('a linked administrator adds the bot: the channel is proven and listed', d.data.channels.length === 1 && d.data.channels[0].title === 'My News' && d.data.channels[0].type === 'channel' && /^[0-9a-f-]{36}$/.test(d.data.channels[0].verificationId), JSON.stringify(d.data));
  check('the bot tells them to go back and press Connect', /My News/.test(sent.at(-1)?.text ?? '') && /Подключить/.test(sent.at(-1).text), JSON.stringify(sent.at(-1)));
  const v = rows(w.db, 'select user_id, chat_id, chat_type, verified_at from telegram_verifications');
  check('it is stored as a verified proof for exactly that user and chat', v.length === 1 && v[0].user_id === 'alice' && v[0].chat_id === '-1001' && v[0].verified_at >= NOW - 5);
  check('bob sees nothing of it', (await getDetected(w.env, 'bob')).data.channels.length === 0);

  await hook1(w.env, botAdded(1001, channel(-1001, 'My News renamed')));
  const again = (await getDetected(w.env, 'alice')).data.channels;
  check('adding it again refreshes the same entry (no duplicates, new title)', again.length === 1 && again[0].title === 'My News renamed' && rows(w.db, 'select * from telegram_verifications').length === 1);

  const before = sent.length;
  await hook1(w.env, botAdded(3003, channel(-1003)));
  check('added by someone who never pressed Start: nothing is recorded, nobody is messaged', rows(w.db, 'select * from telegram_verifications where chat_id = ?', '-1003').length === 0 && sent.length === before);

  await hook1(w.env, botAdded(1001, channel(-1009, 'Not mine')));
  check('a linked person who is NOT an administrator of that chat: not recorded, and told so', rows(w.db, 'select * from telegram_verifications where chat_id = ?', '-1009').length === 0 && /not an administrator/.test(sent.at(-1)?.text ?? ''), JSON.stringify(sent.at(-1)));

  await hook1(w.env, botAdded(1001, channel(-1002, 'No post right'), { can_post_messages: false }));
  check('a channel where the bot lacks "Post messages" is ignored', rows(w.db, 'select * from telegram_verifications where chat_id = ?', '-1002').length === 0);

  admins.add('-1005:1001');
  await hook1(w.env, botAdded(1001, { id: -1005, type: 'supergroup', title: 'The group' }, { status: 'member', can_post_messages: undefined }));
  check('a group works with the bot as a plain member', rows(w.db, 'select chat_type from telegram_verifications where chat_id = ?', '-1005').length === 1);

  await hook1(w.env, botAdded(1001, { id: 1001, type: 'private' }));
  check('a private chat is ignored', rows(w.db, 'select * from telegram_verifications where chat_id = ?', '1001').length === 0);

  await hook1(w.env, botAdded(1001, channel(-1001), { status: 'kicked' }));
  check('when the bot is removed, the waiting entry for that chat goes away', rows(w.db, 'select * from telegram_verifications where chat_id = ?', '-1001').length === 0);

  admins.add('-1001:1001');
  await hook1(w.env, botAdded(1001, channel(-1001, 'My News')));
  w.db.prepare('update telegram_verifications set verified_at = ? where chat_id = ?').run(NOW - 25 * 3600, '-1001');
  check('an entry nobody connected within a day is no longer offered', (await getDetected(w.env, 'alice')).data.channels.every((c) => c.title !== 'My News'));
}

// ───────────────────────── 4. pressing Connect ─────────────────────────
console.log('\nPressing Connect');
{
  const w = await linkedWorld();
  await hook1(w.env, botAdded(1001, channel(-1001, 'My News')));
  const vid = (await getDetected(w.env, 'alice')).data.channels[0].verificationId;
  const bad = await call(w.env, add.onRequestPost, { method: 'POST', path: '/api/channels/add', user: 'bob', body: { platform: 'telegram', method: 'quick', name: 'x', credentials: { verificationId: vid } } });
  check('someone else cannot connect it with the id', bad.status === 404, `${bad.status} ${bad.text}`);
  const ok = await call(w.env, add.onRequestPost, { method: 'POST', path: '/api/channels/add', user: 'alice', body: { platform: 'telegram', method: 'quick', name: 'My News', credentials: { verificationId: vid } } });
  check('the owner connects it through the shared bot', (ok.status === 200 || ok.status === 201) && ok.data.channel?.name === 'My News', `${ok.status} ${ok.text}`);
  const ch = rows(w.db, "select user_id, type from channels");
  check('a channel row exists for alice and the proof is used up', ch.length === 1 && ch[0].user_id === 'alice' && rows(w.db, 'select * from telegram_verifications').length === 0);
  const twice = await call(w.env, add.onRequestPost, { method: 'POST', path: '/api/channels/add', user: 'alice', body: { platform: 'telegram', method: 'quick', name: 'My News', credentials: { verificationId: vid } } });
  check('the same proof cannot be used twice', twice.status === 404, `${twice.status}`);
  await hook1(w.env, botAdded(1001, channel(-1001, 'My News')));
  check('a channel that is already connected is not offered again', (await getDetected(w.env, 'alice')).data.channels.length === 0);
}

// ───────────────────────── 5. the older proof still works ─────────────────────────
console.log('\nThe code posted in a channel (older way, still accepted)');
{
  const w = fresh(); admins = new Set(); sent.length = 0;
  w.db.prepare(`INSERT INTO telegram_verifications (id, user_id, chat_id, chat_title, chat_type, code, created_at, expires_at) VALUES ('00000000-0000-4000-8000-000000000001','alice','-1001','News','channel','VANE-ABCDEFGH',?1,?2)`).run(NOW, NOW + 900);
  await hook1(w.env, { update_id: ++uid, channel_post: { message_id: 5, chat: channel(-1001), date: NOW, text: 'VANE-ABCDEFGH' } });
  check('a code posted in the right channel verifies it', rows(w.db, 'select verified_at from telegram_verifications')[0].verified_at !== null);
  const l = await getLink(w.env, 'alice');
  await hook1(w.env, startMsg(1001, `/start ${codeOf(l.data.url)}`));
  const listed = (await getDetected(w.env, 'alice')).data.channels;
  check('and, once the account is linked, the dashboard lists it like any other', listed.length === 1 && listed[0].title === 'News', JSON.stringify(listed));
}

globalThis.fetch = realFetch;
console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
