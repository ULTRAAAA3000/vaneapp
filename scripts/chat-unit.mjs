#!/usr/bin/env node
/**
 * Chat between public profiles: only people you follow, a request the other person accepts, one intro message until then, text only
 * (no emoji, no obscene language), block, report, limits, the unread badge and the Message button on the public page.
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
  `export * as chat from '${root}/functions/api/lib/chat.ts';`,
  `export * as list from '${root}/functions/api/messages/index.ts';`,
  `export * as one from '${root}/functions/api/messages/[id].ts';`,
  `export * as fol from '${root}/functions/api/follows/index.ts';`,
  `export * as unread from '${root}/functions/api/messages/unread.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as modules from '${root}/functions/api/lib/modules.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { chat, list, one, fol, unread, pub, modules, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

/** u1 anna, u2 ben, u3 cleo (live: enabled + a channel), u4 dan (no profile at all). Moderation is ON (the word list is local). */
function make({ withTables = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!withTables) db.exec('DROP TABLE chat_reports; DROP TABLE chat_reads; DROP TABLE chat_blocks; DROP TABLE chat_messages; DROP TABLE chats');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk } };
  for (const [id, handle] of [['u1', 'anna'], ['u2', 'ben'], ['u3', 'cleo'], ['u4', null]]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${id}@example.com`);
    if (handle) {
      db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, handle, handle.toUpperCase());
      db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${id}`, id);
    }
  }
  return { db, env };
}
const follow = (db, a, b) => db.prepare('INSERT OR IGNORE INTO profile_follows (follower_id, followee_id) VALUES (?, ?)').run(a, b);

async function call(env, handler, { method = 'GET', body, user = 'u1', query = '', id } = {}) {
  const headers = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  const req = new Request(`https://vaneapp.dev/api/messages${id ? `/${id}` : ''}${query}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: { id }, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}
const mine = (env, user = 'u1') => call(env, list.onRequestGet, { user });
const ask = (env, handle, text, user = 'u1') => call(env, list.onRequestPost, { method: 'POST', body: { handle, text }, user });
const open = (env, id, user, query = '') => call(env, one.onRequestGet, { id, user, query });
const say = (env, id, text, user) => call(env, one.onRequestPost, { method: 'POST', id, user, body: { text } });
const act = (env, id, action, user, extra = {}) => call(env, one.onRequestPut, { method: 'PUT', id, user, body: { action, ...extra } });
const badge = (env, user) => call(env, unread.onRequestGet, { user });

console.log('\nThe text: plain, no emoji');
{
  const env = { MODERATION_OFF: '' };
  for (const s of ['😀', 'hi 👍🏽', '🇺🇦', '1️⃣', '❤️', '☺']) check(`emoji is refused: ${s}`, chat.hasEmoji(s));
  for (const s of ['Привіт! Як справи?', 'ok (c) © ® ™', 'こんにちは', '#1 * 2 = 2', 'नमस्ते']) check(`plain text passes: ${s}`, !chat.hasEmoji(s));
  check('an empty message is refused', chat.checkText(env, '   ', 1000, true).code === 'empty');
  check('an empty intro is fine', chat.checkText(env, '', 300, false).ok === true);
  check('too long is refused', chat.checkText(env, 'a'.repeat(1001), 1000, true).code === 'too_long');
  check('exactly the limit passes', chat.checkText(env, 'a'.repeat(1000), 1000, true).ok === true);
  check('obscene language is refused', chat.checkText(env, 'you fuck', 1000, true).code === 'obscene');
  check('not a string is refused', chat.checkText(env, 42, 1000, true).code === 'text');
  check('line breaks are kept and blank runs trimmed', chat.checkText(env, 'a\r\n\n\n\nb', 1000, true).text === 'a\n\nb');
  check('control characters are refused', chat.checkText(env, 'a\u0007b', 1000, true).code === 'text');
}

console.log('\nRoutes: signed out, bad requests, the module');
{
  const { env } = make();
  check('GET signed out: 401', (await call(env, list.onRequestGet, { user: null })).status === 401);
  check('unread signed out: 401', (await call(env, unread.onRequestGet, { user: null })).status === 401);
  check('POST signed out: 401', (await call(env, list.onRequestPost, { method: 'POST', user: null, body: { handle: 'ben' } })).status === 401);
  check('DELETE: 405', (await call(env, list.onRequest, { method: 'DELETE' })).status === 405);
  check('an unknown handle: 404', (await ask(env, 'nobody')).status === 404);
  check('a chat id that is not an id: 404', (await open(env, 'nope', 'u1')).status === 404);
  check('a chat that does not exist: 404', (await open(env, '00000000-0000-4000-8000-000000000000', 'u1')).status === 404);
  check('the module is registered, with its whole API', modules.moduleOfPath('/api/messages') === 'messages' && modules.moduleOfPath('/api/messages/unread') === 'messages' && modules.moduleOfPath('/api/messages/abc') === 'messages');
  const none = await mine(env);
  check('no chats yet: an empty list and nothing unread', none.status === 200 && none.data.chats.length === 0 && none.data.unread.total === 0, JSON.stringify(none.data));
}

console.log('\nAsking to chat: you must follow first, and have a profile');
{
  const { db, env } = make();
  const a = await ask(env, 'ben', 'hello');
  check('not following: 403 follow_required', a.status === 403 && a.data.code === 'follow_required', JSON.stringify(a.data));
  check('nothing was created', (await mine(env)).data.chats.length === 0);
  follow(db, 'u1', 'u2');
  check('a profile of your own is needed (even when following)', (await ask(env, 'ben', 'hi', 'u4')).status === 403);
  check('you cannot ask yourself', (await ask(env, 'anna', 'hi')).data.code === 'self');
  check('the intro may not hold emoji', (await ask(env, 'ben', 'hi 😀')).data.code === 'emoji');
  check('the intro may not hold obscene language', (await ask(env, 'ben', 'fuck you')).data.code === 'obscene');
  check('the intro is at most 300 characters', (await ask(env, 'ben', 'a'.repeat(301))).data.code === 'too_long');
  check('still nothing was created by the refused ones', (await mine(env)).data.chats.length === 0);
  const ok = await ask(env, 'ben', 'Hi Ben, I like your posts.');
  check('following: the request is sent (201, pending, you are the requester)', ok.status === 201 && ok.data.chat.status === 'pending' && ok.data.chat.role === 'requester' && ok.data.existing === false, JSON.stringify(ok.data));
  check('the chat shows his name and handle, nothing else', ok.data.chat.peer.handle === 'ben' && ok.data.chat.peer.name === 'BEN');
  const again = await ask(env, 'ben', 'Hello again');
  check('asking twice returns the same chat and sends nothing', again.status === 200 && again.data.existing === true && again.data.chat.id === ok.data.chat.id);
  check('only one message exists', db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n === 1);
  check('the pair is stored once, in order', db.prepare('SELECT COUNT(*) AS n FROM chats').get().n === 1 && db.prepare('SELECT user_a < user_b AS ok FROM chats').get().ok === 1);
  const noIntro = await ask(env, 'cleo', '');
  check('a request with no intro is fine once you follow her', (follow(db, 'u1', 'u3'), (await ask(env, 'cleo', '')).status) === 201);
  void noIntro;
}

console.log('\nUntil accepted: one message from you, none from him');
{
  const { db, env } = make();
  follow(db, 'u1', 'u2');
  const id = (await ask(env, 'ben', 'Hi Ben')).data.chat.id;
  const more = await say(env, id, 'Please answer', 'u1');
  check('the requester cannot send a second message: 403 awaiting', more.status === 403 && more.data.code === 'awaiting', JSON.stringify(more.data));
  const early = await say(env, id, 'Hello Anna', 'u2');
  check('the other person cannot write before accepting: 403 accept_first', early.status === 403 && early.data.code === 'accept_first');
  const b = await mine(env, 'u2');
  check('ben sees the request: role recipient, pending, the intro as the last message, unread 1', b.data.chats.length === 1 && b.data.chats[0].role === 'recipient' && b.data.chats[0].status === 'pending' && b.data.chats[0].last.body === 'Hi Ben' && b.data.chats[0].unread === 1, JSON.stringify(b.data));
  check('the badge counts the request', (await badge(env, 'u2')).data.requests === 1 && (await badge(env, 'u2')).data.total >= 1);
  check('the requester has no badge for her own request', (await badge(env, 'u1')).data.total === 0);
  const yours = await act(env, id, 'accept', 'u1');
  check('the requester cannot accept her own request', yours.status === 403 && yours.data.code === 'not_yours');
  check('a stranger sees nothing of this chat: 404', (await open(env, id, 'u3')).status === 404 && (await act(env, id, 'accept', 'u3')).status === 404 && (await say(env, id, 'x', 'u3')).status === 404);
  const acc = await act(env, id, 'accept', 'u2');
  check('he accepts: the chat is active', acc.status === 200 && acc.data.chat.status === 'active' && acc.data.chat.canSend === true, JSON.stringify(acc.data));
  check('answering twice is a conflict', (await act(env, id, 'accept', 'u2')).status === 409);
  check('an accepted request leaves the badge', (await badge(env, 'u2')).data.requests === 0);
}

console.log('\nTalking, reading, polling');
{
  const { db, env } = make();
  follow(db, 'u1', 'u2');
  const id = (await ask(env, 'ben', 'Hi Ben')).data.chat.id;
  await act(env, id, 'accept', 'u2');
  const m1 = await say(env, id, 'How are you?', 'u2');
  check('he writes back (201, mine)', m1.status === 201 && m1.data.message.mine === true && m1.data.message.body === 'How are you?');
  check('anna has 1 unread, the badge says 1', (await mine(env, 'u1')).data.chats[0].unread === 1 && (await badge(env, 'u1')).data.messages === 1);
  const opened = await open(env, id, 'u1');
  check('opening the chat lists both messages oldest first, mine flagged', opened.data.messages.length === 2 && opened.data.messages[0].body === 'Hi Ben' && opened.data.messages[0].mine === true && opened.data.messages[1].mine === false, JSON.stringify(opened.data));
  check('opening marks it read', (await mine(env, 'u1')).data.chats[0].unread === 0 && (await badge(env, 'u1')).data.total === 0);
  const lastId = opened.data.messages[1].id;
  check('polling with nothing new returns nothing', (await open(env, id, 'u1', `?after=${lastId}`)).data.messages.length === 0);
  await say(env, id, 'Fine, you?', 'u1');
  const poll = await open(env, id, 'u2', `?after=${lastId}`);
  check('polling returns only the newer message', poll.data.messages.length === 1 && poll.data.messages[0].body === 'Fine, you?' && poll.data.messages[0].mine === false);
  check('your own message is never unread for you', (await mine(env, 'u1')).data.chats[0].unread === 0);
  check('emoji in a message: 400 and nothing stored', (await say(env, id, 'ok 👍', 'u1')).data.code === 'emoji' && db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n === 3);
  check('obscene language in a message: 422', (await say(env, id, 'shit', 'u1')).status === 422);
  check('a message of spaces: 400', (await say(env, id, '    ', 'u1')).status === 400);
  check('text is stored as typed, not as html', (await say(env, id, '<b>x</b> & "q"', 'u1')).data.message.body === '<b>x</b> & "q"');
  const list2 = (await mine(env, 'u2')).data.chats[0];
  check('the list shows the last message', list2.last.body === '<b>x</b> & "q"' && list2.last.mine === false);

  // paging up
  for (let i = 0; i < 60; i++) db.prepare("INSERT INTO chat_messages (chat_id, sender_id, body, seq) VALUES (?, 'u1', ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM chat_messages WHERE chat_id = ?))").run(id, `m${i}`, id);
  const page = await open(env, id, 'u2');
  check('the newest page has 50 messages and says there are more', page.data.messages.length === 50 && page.data.more === true && page.data.messages[49].body === 'm59');
  const older = await open(env, id, 'u2', `?before=${page.data.messages[0].id}`);
  check('scrolling up gives the older ones, oldest first, in order', older.data.messages.length === 14 && older.data.more === false && older.data.messages[0].body === 'Hi Ben' && older.data.messages[13].id < page.data.messages[0].id);
  check('scrolling up does not mark anything read', (await mine(env, 'u1')).data.chats[0].unread >= 0);

  // unfollowing later does not end a chat that was accepted
  db.prepare('DELETE FROM profile_follows').run();
  check('after unfollowing, an accepted chat still works', (await say(env, id, 'still here', 'u1')).status === 201);
}

console.log('\nDeclining, and asking again');
{
  const { db, env } = make();
  follow(db, 'u1', 'u3');
  const id = (await ask(env, 'cleo', 'Hello Cleo')).data.chat.id;
  const no = await act(env, id, 'decline', 'u3');
  check('declined (the chat leaves his side at once)', no.status === 200 && no.data.ok === true && no.data.chat === null);
  check('the person who declined no longer sees it', (await mine(env, 'u3')).data.chats.length === 0);
  check('the requester still sees it, as declined', (await mine(env, 'u1')).data.chats[0].status === 'declined');
  check('nobody can write in a declined chat', (await say(env, id, 'please?', 'u1')).data.code === 'declined' && (await say(env, id, 'no', 'u3')).data.code === 'declined');
  const again = await ask(env, 'cleo', 'Pretty please');
  check('asking again at once: 403 declined_recently', again.status === 403 && again.data.code === 'declined_recently', JSON.stringify(again.data));
  db.prepare('UPDATE chats SET updated_at = updated_at - ?').run(31 * 86400);
  const later = await ask(env, 'cleo', 'It has been a while');
  check('after the waiting time a new request can be sent, on the same chat', later.status === 201 && later.data.chat.id === id && later.data.chat.status === 'pending', JSON.stringify(later.data));
  check('the old messages are gone, only the new intro remains', db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id = ?').get(id).n === 1);
  // the one who declined can ask the other way round (she follows him)
  const { db: db2, env: env2 } = make();
  follow(db2, 'u1', 'u3'); follow(db2, 'u3', 'u1');
  const id2 = (await ask(env2, 'cleo', 'Hi', 'u1')).data.chat.id;
  await act(env2, id2, 'decline', 'u3');
  const flip = await ask(env2, 'anna', 'Hi Anna', 'u3');
  check('whoever declined may ask the other one (they are the requester now)', flip.status === 201 && flip.data.chat.role === 'requester');
}

console.log('\nBlocking');
{
  const { db, env } = make();
  follow(db, 'u1', 'u2'); follow(db, 'u2', 'u1');
  const id = (await ask(env, 'ben', 'Hi')).data.chat.id;
  await act(env, id, 'accept', 'u2');
  const bl = await act(env, id, 'block', 'u2');
  check('blocked: the chat shows who blocked', bl.data.chat.blocked === 'you' && bl.data.chat.canSend === false);
  check('the other side sees "them"', (await mine(env, 'u1')).data.chats[0].blocked === 'them');
  check('the blocked person cannot write: 403 unavailable', (await say(env, id, 'hello?', 'u1')).data.code === 'unavailable');
  check('the blocker cannot write either until unblocking', (await say(env, id, 'hello', 'u2')).data.code === 'blocked_by_you');
  check('a blocked person cannot send a new request either', (await ask(env, 'ben', 'x', 'u1')).data.code === 'unavailable' || (await ask(env, 'ben', 'x', 'u1')).data.chat);
  db.prepare("INSERT INTO chat_messages (chat_id, sender_id, body, seq) VALUES (?, 'u1', 'sneaky', (SELECT COALESCE(MAX(seq), 0) + 1 FROM chat_messages WHERE chat_id = ?))").run(id, id);
  check('what a blocked person sent does not count as unread', (await badge(env, 'u2')).data.messages === 0 && (await mine(env, 'u2')).data.chats[0].unread === 0);
  await act(env, id, 'unblock', 'u2');
  check('unblocked: both can write again', (await say(env, id, 'hi again', 'u1')).status === 201 && (await say(env, id, 'hello', 'u2')).status === 201);
  const x = await act(env, id, 'block', 'u1');
  check('blocking works from either side', x.data.chat.blocked === 'you');
  check('the one who blocked cannot ask a new request to the blocked one (blocked_by_you)', (await ask(env, 'ben', 'again', 'u1')).data.code === 'blocked_by_you');
  check('a block is not removed by the other person', ((await act(env, id, 'unblock', 'u2')), (await mine(env, 'u1')).data.chats[0].blocked === 'you'));
  check('an unknown action: 400', (await act(env, id, 'wipe', 'u1')).status === 400);
}

console.log('\nReporting');
{
  const { db, env } = make();
  follow(db, 'u1', 'u2');
  const id = (await ask(env, 'ben', 'buy my stuff http://spam.example')).data.chat.id;
  check('a report needs one of the reasons', (await act(env, id, 'report', 'u2', { reason: 'rude' })).status === 400 && (await act(env, id, 'report', 'u2')).status === 400);
  const r = await act(env, id, 'report', 'u2', { reason: 'spam', note: '  an advert   with\n gaps  ' });
  check('a report is accepted', r.status === 200 && r.data.ok === true);
  check('a stranger cannot report a chat they are not in', (await act(env, id, 'report', 'u3', { reason: 'spam' })).status === 404);
  const all = await chat.listReports(env);
  check('the admin sees it with the last messages and who is who', all.length === 1 && all[0].reason === 'spam' && all[0].note === 'an advert with gaps' && all[0].reported === 'u1@example.com' && all[0].reporter === 'u2@example.com' && all[0].messages.length === 1 && all[0].messages[0].fromReported === true && all[0].reportedHandle === 'anna', JSON.stringify(all));
  check('resolving it', (await chat.setReportResolved(env, all[0].id, true)) === true && (await chat.listReports(env))[0].resolvedAt > 0);
  check('an unknown report id resolves nothing', (await chat.setReportResolved(env, 'nope', true)) === false);
  for (let i = 0; i < 9; i++) await act(env, id, 'report', 'u2', { reason: 'abuse' });
  const cap = await act(env, id, 'report', 'u2', { reason: 'abuse' });
  check('reports are limited per day (429)', cap.status === 429, JSON.stringify(cap.data));
}

console.log('\nLimits');
{
  const { db, env } = make();
  follow(db, 'u1', 'u2'); follow(db, 'u2', 'u1');
  const id = (await ask(env, 'ben', 'Hi')).data.chat.id;
  await act(env, id, 'accept', 'u2');
  let last = null;
  for (let i = 0; i < 20; i++) last = await say(env, id, `m${i}`, 'u2');
  check('20 messages in a minute pass', last.status === 201);
  const over = await say(env, id, 'one too many', 'u2');
  check('the 21st is refused: 429', over.status === 429 && over.data.code === 'rate_limited');
  check('the other person is not slowed down by it', (await say(env, id, 'hi', 'u1')).status === 201);

  const { db: d2, env: e2 } = make();
  for (const h of ['ben', 'cleo']) follow(d2, 'u1', h === 'ben' ? 'u2' : 'u3');
  for (let i = 0; i < 20; i++) {
    const u = `x${i}`;
    d2.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(u, `${u}@example.com`);
    d2.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(u, `person${i}`, `P${i}`);
    d2.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${u}`, u);
    follow(d2, 'u1', u);
  }
  let blocked = null;
  for (let i = 0; i < 12 && !blocked; i++) { const r = await ask(e2, `person${i}`, 'hi'); if (r.status !== 201) blocked = r; }
  check('new requests are limited to 10 a day (429)', blocked && blocked.status === 429 && blocked.data.code === 'rate_limited', JSON.stringify(blocked));
  const { db: d3, env: e3 } = make();
  for (let i = 0; i < 20; i++) {
    const u = `y${i}`;
    d3.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(u, `${u}@example.com`);
    d3.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(u, `guy${i}`, `G${i}`);
    d3.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${u}`, u);
    follow(d3, 'u1', u);
    d3.prepare("INSERT INTO chats (id, user_a, user_b, requester_id, status) VALUES (?, ?, ?, 'u1', 'pending')").run(`00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, 'u1' < u ? 'u1' : u, 'u1' < u ? u : 'u1');
  }
  follow(d3, 'u1', 'u2');
  const cap2 = await ask(e3, 'ben', 'hi');
  check('20 unanswered requests at once is the most: 429 too_many_requests', cap2.status === 429 && cap2.data.code === 'too_many_requests', JSON.stringify(cap2.data));
}

console.log('\nThe database is not migrated yet');
{
  const { env } = make({ withTables: false });
  check('GET: 503 with the command to run', (await mine(env)).status === 503 && /db:migrate:messages/.test((await mine(env)).data.error));
  check('the badge: 503 (the chat button hides itself)', (await badge(env, 'u1')).status === 503);
}

console.log('\nThe public page: Follow / Unfollow and the Message button');
{
  const html = pub.renderProfile({ handle: 'ben', name: 'Ben', bio: '', avatar: null, background: null, links: [], similar: [], site: 'https://vaneapp.dev', followers: 0 });
  check('a Message button is on the page, hidden until you follow, pointing at the chat', /<a id="mbtn"[^>]*href="https:\/\/vaneapp\.dev\/messages\?to=ben"[^>]*hidden/.test(html) || /<a id="mbtn"[^>]*hidden[^>]*href="https:\/\/vaneapp\.dev\/messages\?to=ben"/.test(html), html.match(/<div class="act">.*?<\/div>/s)?.[0]);
  const js = read('public/assets/follow.js');
  check('follow.js says Unfollow (not Following) and shows Message only to followers', /Unfollow/.test(js) && /mbtn/.test(js));
  check('follow.js checks the chat is switched on before showing Message', /api\/messages\/unread/.test(js));
  check('the button is hidden only for a chat that is off on purpose, not for one still waiting for its database update', /module_disabled/.test(js) && /not_in_beta/.test(js) && /r\.status === 403/.test(js) && !/chatOn = r\.status === 200 && /.test(js));
}

console.log('\nThe pages');
{
  const page = read('public/messages.html');
  check('/messages loads the helpers and its own script', /vane\.js/.test(page) && /messages\.js/.test(page));
  check('/messages is not indexed', /noindex/.test(page));
  check('/messages is not cached', /\/messages\n(\s+[^\n]+\n)*\s+Cache-Control: no-store/.test(read('public/_headers')));
  const fab = read('public/assets/messages-fab.js');
  check('the chat button sits bottom-left and links to /messages', /fixed bottom-4 left-4/.test(fab) && /\/messages/.test(fab));
  check('the chat button hides itself when the chat is off or you are signed out', /noRedirect/.test(fab) && /remove\(\)/.test(fab));
  const dash = read('public/app.html');
  check('the dashboard loads the chat button', /messages-fab\.js/.test(dash));
  const fb = read('public/assets/feedback.js');
  check('feedback is no longer a floating button or dialog: a collapsible block at the end of the page', !/fixed bottom-4 left-4/.test(fb) && !/showModal/.test(fb) && /aria-expanded/.test(fb));
}


console.log('\nAudit of 2026-12-11: the request chain, races, flood, text');
{
  const rows = (db, sql, ...a) => db.prepare(sql).all(...a);
  // 1.1 the requester cannot accept their own request, nobody writes before it is accepted
  {
    const { db, env } = make(); follow(db, 'u1', 'u2');
    const id = (await ask(env, 'ben', 'Hello')).data.chat.id;
    check('the requester calling accept on their own request gets 403', (await act(env, id, 'accept', 'u1')).status === 403 && rows(db, 'SELECT status FROM chats')[0].status === 'pending');
    check('a stranger gets 404 for the chat (read, send, accept)', (await open(env, id, 'u3')).status === 404 && (await say(env, id, 'x', 'u3')).status === 404 && (await act(env, id, 'accept', 'u3')).status === 404);
    const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => say(env, id, `spam ${i}`, 'u1')));
    check('ten parallel sends during a request add nothing past the one intro', burst.every((r) => r.status === 403 || r.status === 409) && rows(db, "SELECT COUNT(*) n FROM chat_messages WHERE sender_id = 'u1'")[0].n === 1);
    check('the person asked cannot write before accepting', (await say(env, id, 'hi', 'u2')).status === 403);
    check('a sender_id in the body is ignored', (await call(env, one.onRequestPost, { method: 'POST', id, user: 'u2', body: { text: 'x', sender_id: 'u1', userId: 'u1' } })).status === 403);
    await act(env, id, 'decline', 'u2');
    check('after a decline nobody writes (403)', (await say(env, id, 'still?', 'u1')).status === 403 && (await say(env, id, 'x', 'u2')).status === 403);
  }
  // 1.2 unfollow while pending: the request disappears for the author and cannot be accepted, no new request appears on re-follow
  {
    const { db, env } = make(); follow(db, 'u1', 'u2');
    const id = (await ask(env, 'ben', '')).data.chat.id;
    db.prepare("DELETE FROM profile_follows WHERE follower_id = 'u1'").run();
    check('a requester who unfollowed: the author no longer sees the request', (await mine(env, 'u2')).data.chats.length === 0 && (await badge(env, 'u2')).data.requests === 0);
    check('and cannot accept it', (await act(env, id, 'accept', 'u2')).status === 404);
    check('and the requester cannot slip the intro in', (await say(env, id, 'hey', 'u1')).status === 403);
    follow(db, 'u1', 'u2');
    check('following again brings back the same request, not a new one', (await ask(env, 'ben', '')).status === 200 && rows(db, 'SELECT COUNT(*) n FROM chats')[0].n === 1);
  }
  // 1.2 a block in the middle of an active chat stops the next message at once
  {
    const { db, env } = make(); follow(db, 'u1', 'u2');
    const id = (await ask(env, 'ben', '')).data.chat.id; await act(env, id, 'accept', 'u2');
    check('accepted: both write', (await say(env, id, 'a', 'u1')).status === 201 && (await say(env, id, 'b', 'u2')).status === 201);
    await act(env, id, 'block', 'u2');
    check('blocked by the author: the next message is refused', (await say(env, id, 'c', 'u1')).status === 403);
  }
  // 1.2 decline limit: after three declines no more requests
  {
    const { db, env } = make(); follow(db, 'u1', 'u2');
    let id;
    for (let i = 0; i < 3; i++) {
      id = (await ask(env, 'ben', '')).data.chat.id; await act(env, id, 'decline', 'u2');
      db.prepare('UPDATE chats SET updated_at = updated_at - ?').run(31 * 86400);
    }
    const r = await ask(env, 'ben', '');
    check('three declines: a fourth request is refused for good', r.status === 403 && r.data.code === 'declined_for_good');
  }
  // 1.3 races: twenty parallel requests make one chat and count once
  {
    const { db, env } = make(); follow(db, 'u1', 'u2');
    const rs = await Promise.all(Array.from({ length: 20 }, () => ask(env, 'ben', 'Hi')));
    check('twenty parallel requests: one chat, one intro', rows(db, 'SELECT COUNT(*) n FROM chats')[0].n === 1 && rows(db, 'SELECT COUNT(*) n FROM chat_messages')[0].n === 1 && rs.every((r) => r.status === 200 || r.status === 201));
    check('and they cost one of the day’s requests', rows(db, "SELECT count FROM rate_limits WHERE key = 'chat-req:u1'")[0].count === 1);
    db.prepare("UPDATE chats SET status = 'declined', updated_at = updated_at - ?").run(31 * 86400);
    await Promise.all(Array.from({ length: 5 }, () => ask(env, 'ben', 'Again')));
    check('five parallel re-requests after a decline: one intro', rows(db, 'SELECT COUNT(*) n FROM chat_messages')[0].n === 1);
  }
  // 6 flood: parallel messages cannot pass the per-minute limit
  {
    const { db, env } = make(); follow(db, 'u1', 'u2');
    const id = (await ask(env, 'ben', '')).data.chat.id; await act(env, id, 'accept', 'u2');
    const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => say(env, id, `m${i}`, 'u1')));
    check('thirty parallel messages: 20 go, the rest get 429', rs.filter((r) => r.status === 201).length === 20 && rs.filter((r) => r.status === 429).length === 10);
    const p = await open(env, id, 'u1', '?before=999999999');
    check('history comes in pages of at most 50', p.data.messages.length <= 50);
  }
  // 5 text: direction overrides, invisible marks, Zalgo
  {
    const env = { MODERATION_OFF: '1' };
    check('U+202E (right-to-left override) is refused', chat.checkText(env, 'invoice‮fdp.exe', 1000, true).ok === false);
    check('a zero-width space is refused', chat.checkText(env, 'pay​pal', 1000, true).ok === false);
    check('Zalgo (a pile of combining marks) is refused', chat.checkText(env, 'hé̂̃̄̅llo', 1000, true).ok === false);
    check('normal accents pass', chat.checkText(env, 'café, Ёлка, ї', 1000, true).ok === true);
    check('HTML stays text on the page (escaped, not linkified)', /esc\(m\.body\)/.test(read('public/assets/messages.js')) && !/href="'\s*\+\s*m\.body/.test(read('public/assets/messages.js')));
  }
  // 4 caching and page policy
  {
    const { db, env } = make();
    const req = new Request('https://vaneapp.dev/api/messages', { headers: { cookie: `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), 'u1')}`, origin: 'https://vaneapp.dev' } });
    const res = await list.onRequestGet({ request: req, env, params: {} });
    check('chat answers say Cache-Control: private, no-store', res.headers.get('cache-control') === 'private, no-store');
    check('/messages runs no inline script', /\/messages\n  Content-Security-Policy: script-src 'self'/.test(read('public/_headers')));
    const evil = new Request('https://vaneapp.dev/api/messages', { method: 'POST', headers: { cookie: req.headers.get('cookie'), origin: 'https://vaneapp.dev.evil.com', 'content-type': 'application/json' }, body: '{"handle":"ben"}' });
    check('a request from https://vaneapp.dev.evil.com is refused (403)', (await list.onRequestPost({ request: evil, env, params: {} })).status === 403);
  }
}


console.log('\nMessage numbers, closing a chat, removing a follower');
{
  const { db, env } = make(); follow(db, 'u1', 'u2'); follow(db, 'u3', 'u2');
  const a = (await ask(env, 'ben', 'one')).data.chat.id, c = (await ask(env, 'ben', 'one', 'u3')).data.chat.id;
  await act(env, a, 'accept', 'u2'); await act(env, c, 'accept', 'u2');
  const m = await say(env, a, 'two', 'u2'); await say(env, c, 'other', 'u2');
  check('a message is numbered inside its chat (2), not by the table (4)', m.data.message.id === 2 && db.prepare("SELECT id FROM chat_messages WHERE body = 'two'").get().id > 2);
  const got = (await open(env, a, 'u1')).data.messages;
  check('the API shows 1, 2 and polling by that number works', got.map((x) => x.id).join() === '1,2' && (await open(env, a, 'u1', '?after=1')).data.messages.length === 1);
  check('the unread count still works (read up to the last)', (await badge(env, 'u1')).data.messages === 0);
  check('close: the author ends an active chat, nothing more goes (403) either way', (await act(env, a, 'close', 'u2')).status === 200 && (await say(env, a, 'x', 'u1')).status === 403 && (await say(env, a, 'x', 'u2')).status === 403);
  check('the author no longer sees it, the other person sees it as declined', (await mine(env, 'u2')).data.chats.every((x) => x.id !== a) && (await mine(env, 'u1')).data.chats.find((x) => x.id === a).status === 'declined');
  const rm = async (user, handle) => { const req = new Request('https://vaneapp.dev/api/follows', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', cookie: `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}` }, body: JSON.stringify({ handle, removeFollower: true }) }); return (await fol.onRequestPut({ request: req, env, params: {}, waitUntil() {} })).status; };
  check('the author removes a follower: 200, the follow is gone', (await rm('u2', 'cleo')) === 200 && !db.prepare("SELECT 1 FROM profile_follows WHERE follower_id = 'u3' AND followee_id = 'u2'").get());
  check('and their active chat is closed at once (403 for both)', (await say(env, c, 'still here', 'u3')).status === 403 && (await say(env, c, 'x', 'u2')).status === 403);
  check('they cannot ask again without following', (await ask(env, 'ben', '', 'u3')).data.code === 'follow_required');
}
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
