#!/usr/bin/env node
/** Cowork stage 6: who is told, per-channel permissions, the report and Monday's cron.   npm run test:unit */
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
  `export * as memApi from '${root}/functions/api/cowork/members.ts';`,
  `export * as prefApi from '${root}/functions/api/cowork/prefs.ts';`,
  `export * as repApi from '${root}/functions/api/cowork/report.ts';`,
  `export * as linkApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as clientApi from '${root}/functions/api/cowork/client.ts';`,
  `export * as note from '${root}/functions/api/lib/workspacenotify.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, comApi, memApi, prefApi, repApi, linkApi, clientApi, note, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const CH = '11111111-1111-4111-8111-111111111111', CH2 = '33333333-3333-4333-8333-333333333333';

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
  for (let i = 1; i <= 4; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`u${i}`, `user${i}@example.com`);
    db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'cowork', 'active', ?, 'manual')").run(`u${i}`, Math.floor(Date.now() / 1000) + 30 * 86400);   // creating a workspace needs the Cowork plan (scripts/cowork-launch-unit.mjs covers that)
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@one', 'x')").run(CH);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@two', 'x')").run(CH2);
  const call = async (fn, who, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  await call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  for (const [u, role] of [['u2', 'editor'], ['u3', 'viewer']]) {
    const r = await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: `user${u.slice(1)}@example.com`, role });
    await call(invApi.onRequestPost, u, '/api/cowork/invites', 'POST', { accept: r.body.link.split('/').pop() });
  }
  const ws = db.prepare('SELECT id FROM workspaces').get().id;
  return { db, env, call, ws, cookie };
}
const soon = () => Math.floor(Date.now() / 1000) + 86400;
const post = (extra = {}) => ({ content: 'Autumn menu', channelIds: [CH], scheduledAt: soon(), ...extra });

console.log('\nWho is told');
{
  const { db, env, ws } = await world();
  const ids = async (author, actor, ev) => (await note.recipientsFor(env, ws, 'u1', author, actor, ev)).map((r) => r.userId).sort().join();
  check('a post sent to review: the owner', await ids('u2', 'u2', 'submitted') === 'u1');
  check('approved, returned, scheduled: the author', await ids('u2', 'u1', 'approved') === 'u2' && await ids('u2', 'u1', 'returned') === 'u2' && await ids('u2', 'u1', 'scheduled') === 'u2');
  check('the owner’s own post: nobody else to tell', await ids('u1', 'u1', 'approved') === '');
  check('the client: the owner and the author', await ids('u2', null, 'client_approved') === 'u1,u2' && await ids('u2', null, 'client_commented') === 'u1,u2');
  check('a comment: the owner and the author, not the commenter', await ids('u2', 'u3', 'commented') === 'u1,u2' && await ids('u2', 'u2', 'commented') === 'u1');
  check('a person who left is not told', (db.prepare("DELETE FROM workspace_members WHERE user_id = 'u2'").run(), await ids('u2', 'u1', 'approved')) === '');
}

console.log('\nWhat they chose');
{
  const { db, env, call, ws } = await world();
  const r0 = (await note.recipientsFor(env, ws, 'u1', 'u2', 'u1', 'approved'))[0];
  check('by default e-mail is on and Telegram has nothing linked', r0.sendEmail === true && r0.chatId === null && r0.email === 'user2@example.com');
  db.prepare("INSERT INTO analytics_bot (user_id, chat_id) VALUES ('u2', '555')").run();
  check('a linked bot is used', (await note.recipientsFor(env, ws, 'u1', 'u2', 'u1', 'approved'))[0].chatId === '555');
  const g = await call(prefApi.onRequestGet, 'u2', '/api/cowork/prefs');
  check('the prefs show it', g.body.email === true && g.body.telegram === true && g.body.telegramLinked === true);
  const p = await call(prefApi.onRequestPatch, 'u2', '/api/cowork/prefs', 'PATCH', { email: false, telegram: false });
  check('a member switches both off', p.status === 200 && p.body.email === false && p.body.telegram === false);
  const r1 = (await note.recipientsFor(env, ws, 'u1', 'u2', 'u1', 'approved'))[0];
  check('then nothing is sent to them', r1.sendEmail === false && r1.chatId === null);
  check('bad prefs are refused', (await call(prefApi.onRequestPatch, 'u2', '/api/cowork/prefs', 'PATCH', { email: 'yes' })).status === 400 && (await call(prefApi.onRequestPatch, 'u2', '/api/cowork/prefs', 'PATCH', {})).status === 400);
  check('a stranger has no workspace (404)', (await call(prefApi.onRequestGet, 'u4', '/api/cowork/prefs')).status === 404);
  const flow = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', post());
  const resp = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: flow.body.id, action: 'submit' });
  check('the step itself does not depend on e-mail being configured', resp.status === 200);
  const com = await call(comApi.onRequestPost, 'u3', '/api/cowork/comments', 'POST', { itemId: flow.body.id, body: 'Nice' });
  check('commenting works the same', com.status === 201);
}

console.log('\nMail is really sent when configured');
{
  const { env, call, ws } = await world();
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (String(url).includes('resend')) { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); } return new Response('{}', { status: 200 }); };
  env.RESEND_API_KEY = 're_test'; env.EMAIL_FROM = 'Vane <no-reply@vaneapp.dev>'; env.UNSUBSCRIBE_SECRET = 'u'.repeat(40);
  try {
    const id = (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', post())).body.id;
    await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id, action: 'submit' });
    check('submitting mails the owner', sent.length === 1 && sent[0].to[0] === 'user1@example.com' && /sent a post to review/.test(sent[0].text) && /Autumn menu/.test(sent[0].text) && /\/workspace/.test(sent[0].text));
    await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id, action: 'return', comment: 'Fix' });
    check('returning mails the author, not the owner', sent.length === 2 && sent[1].to[0] === 'user2@example.com' && /returned your post/.test(sent[1].text));
    const link = await call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [(await (async () => { await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id, action: 'submit' }); return id; })())], label: 'Cafe' });
    sent.length = 0;
    const tok = link.body.link.split('#')[1];
    const r = await clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.1' }, body: JSON.stringify({ token: tok, action: 'approve', itemId: id }) }), env });
    check('the client approving mails the owner and the author', r.status === 200 && sent.map((m) => m.to[0]).sort().join() === 'user1@example.com,user2@example.com' && /The client approved/.test(sent[0].text));
    sent.length = 0;
    const out = await call(repApi.onRequestPost, 'u1', '/api/cowork/report', 'POST', { days: 7 });
    check('“send me the report” mails the owner', out.body.sent.email === true && sent.length === 1 && /Cowork · Agency · last 7 days/.test(sent[0].text));
  } finally { globalThis.fetch = realFetch; }
}

console.log('\nChannels per member');
{
  const { db, env, call } = await world();
  const patch = (body) => call(memApi.onRequestPatch, 'u1', '/api/cowork/members', 'PATCH', body);
  check('the owner limits an editor to one channel', (await patch({ userId: 'u2', channelIds: [CH2] })).status === 200 && db.prepare("SELECT channel_ids FROM workspace_members WHERE user_id = 'u2'").get().channel_ids === JSON.stringify([CH2]));
  check('the member list shows it', (await call(wsApi.onRequestGet, 'u1', '/api/cowork/workspace')).body.members.find((m) => m.userId === 'u2').channelIds[0] === CH2);
  check('an editor cannot change it (403)', (await call(memApi.onRequestPatch, 'u2', '/api/cowork/members', 'PATCH', { userId: 'u2', channelIds: null })).status === 403);
  check('a stranger’s channel is refused (400)', (await patch({ userId: 'u2', channelIds: ['44444444-4444-4444-8444-444444444444'] })).status === 400 && (await patch({ userId: 'u2', channelIds: ['x'] })).status === 400);
  check('the owner cannot be limited (409)', (await patch({ userId: 'u1', channelIds: [CH] })).status === 409);
  check('nothing to change is 400', (await patch({ userId: 'u2' })).status === 400);
  const items = await call(itemApi.onRequestGet, 'u2', '/api/cowork/items');
  check('the editor sees only the channels they may use', items.body.channels.length === 1 && items.body.channels[0].id === CH2);
  check('the owner sees both', (await call(itemApi.onRequestGet, 'u1', '/api/cowork/items')).body.channels.length === 2);
  check('the viewer is not limited in what they see', (await call(itemApi.onRequestGet, 'u3', '/api/cowork/items')).body.channels.length === 2);
  check('a proposal for another channel is refused (403)', (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', post({ channelIds: [CH] }))).status === 403);
  const ok = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', post({ channelIds: [CH2] }));
  check('and for the allowed one it works', ok.status === 201, JSON.stringify(ok));
  check('editing it to another channel is refused (403)', (await call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id: ok.body.id, ...post({ channelIds: [CH, CH2] }) })).status === 403);
  const old = await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', post({ channelIds: [CH] }));
  db.prepare("UPDATE workspace_items SET author_id = 'u2' WHERE id = ?").run(old.body.id);
  check('a post made before the limit cannot be sent to review (403)', (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: old.body.id, action: 'submit' })).status === 403);
  check('null gives every channel back', (await patch({ userId: 'u2', channelIds: null })).status === 200 && (await call(itemApi.onRequestGet, 'u2', '/api/cowork/items')).body.channels.length === 2);
  check('a role and channels can change together', (await patch({ userId: 'u2', role: 'viewer', channelIds: [CH] })).status === 200 && db.prepare("SELECT role FROM workspace_members WHERE user_id = 'u2'").get().role === 'viewer');
  void env;
}

console.log('\nThe report');
{
  const { db, env, call, ws } = await world();
  const id = (await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', post())).body.id;
  await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id, action: 'submit' });
  await call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id, action: 'approve' });
  await call(comApi.onRequestPost, 'u3', '/api/cowork/comments', 'POST', { itemId: id, body: 'Great' });
  const base = Math.floor(Date.now() / 1000);
  db.prepare("UPDATE workspace_log SET created_at = ? WHERE action = 'submitted'").run(base - 7200);
  db.prepare("UPDATE workspace_log SET created_at = ? WHERE action = 'approved'").run(base - 3600);
  const r = await call(repApi.onRequestGet, 'u1', '/api/cowork/report?days=7');
  const t = r.body.report.totals;
  check('the counts match what happened', r.status === 200 && t.created === 1 && t.submitted === 1 && t.approved === 1 && t.commented === 1 && t.scheduled === 0);
  check('the average time to a decision is 1 hour', r.body.report.reviewHours === 1);
  check('the most active member is named, with counts', r.body.report.byMember[0].email.startsWith('user') && r.body.report.byMember.reduce((s, m) => s + m.actions, 0) === 4);
  check('the status of every post is counted', r.body.report.status.approved === 1);
  check('an editor cannot read the report (403)', (await call(repApi.onRequestGet, 'u2', '/api/cowork/report')).status === 403);
  db.prepare('UPDATE workspace_log SET created_at = created_at - 864000').run();
  check('old activity is outside the 7 days, inside the 30', (await call(repApi.onRequestGet, 'u1', '/api/cowork/report?days=7')).body.report.totals.created === 0 && (await call(repApi.onRequestGet, 'u1', '/api/cowork/report?days=30')).body.report.totals.created === 1);
  check('the text names the workspace and the numbers', /Cowork · Agency · last 7 days/.test(note.reportText(r.body.report, 'Agency')) && /Average time to a decision: 1 h/.test(note.reportText(r.body.report, 'Agency')));
  void env; void ws;
}

console.log('\nMonday’s cron');
{
  const { db, env, call, ws } = await world();
  const monday = Math.floor(Date.UTC(2026, 11, 14, 10, 0, 0) / 1000);   // Monday 14 December 2026, 10:00 UTC
  const tuesday = monday + 86400;
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (String(url).includes('resend')) sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  env.RESEND_API_KEY = 're_test'; env.EMAIL_FROM = 'Vane <no-reply@vaneapp.dev>'; env.UNSUBSCRIBE_SECRET = 'u'.repeat(40);
  try {
    check('a quiet week sends nothing, but is marked done', (await note.runCoworkReports(env, monday)) === 0 && sent.length === 0 && db.prepare('SELECT report_sent_at FROM workspaces').get().report_sent_at === monday);
    db.prepare('UPDATE workspaces SET report_sent_at = NULL').run();
    db.prepare("INSERT INTO workspace_log (workspace_id, user_id, action, created_at) VALUES (?, 'u2', 'created', ?)").run(ws, monday - 86400);
    check('not on Tuesday', (await note.runCoworkReports(env, tuesday)) === 0 && sent.length === 0);
    check('not before 9:00', (await note.runCoworkReports(env, monday - 3 * 3600)) === 0);
    check('on Monday after 9:00 the owner gets it', (await note.runCoworkReports(env, monday)) === 1 && sent.length === 1 && sent[0].to[0] === 'user1@example.com' && /Cowork report: Agency/.test(sent[0].subject));
    check('only once a week', (await note.runCoworkReports(env, monday + 600)) === 0 && sent.length === 1);
    db.prepare("UPDATE users SET timezone = 'Pacific/Kiritimati' WHERE id = 'u1'").run();   // UTC+14: it is already Tuesday there
    db.prepare('UPDATE workspaces SET report_sent_at = NULL').run();
    check('the owner’s own time zone decides the day', (await note.runCoworkReports(env, monday)) === 0);
  } finally { globalThis.fetch = realFetch; }
  void call;
}

console.log('\nFiles');
{
  const s = readFileSync('schema.sql', 'utf8'), m = readFileSync('migrations/0027-cowork-notify.sql', 'utf8');
  check('schema.sql and the migration have the columns', ['notify_email', 'notify_telegram', 'channel_ids', 'report_sent_at'].every((c) => s.includes(c) && m.includes(c)));
  check('the npm script exists', /"db:migrate:cowork-notify"/.test(readFileSync('package.json', 'utf8')));
  check('the cron runs the reports', /runCoworkReports/.test(readFileSync('worker/src/index.ts', 'utf8')));
  check('the Team page has the report block', readFileSync('public/assets/workspace-team.js', 'utf8').includes('id="tRep"') && readFileSync('public/assets/workspace-team.js', 'utf8').includes('/api/cowork/report'));
}


console.log('\nMonday digest for each member');
{
  const { db, env, call, ws } = await world();
  const now = Math.floor(Date.now() / 1000), day = (n) => new Date((now + n * 86400) * 1000).toISOString().slice(0, 10);
  check('nothing waits: no digest text', note.digestText(await note.memberDigest(env, ws, 'u2', now), 'Agency') === null);
  const it = await call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', post());
  db.prepare("UPDATE workspace_items SET status = 'returned' WHERE id = ?").run(it.body.id);
  for (const [title, due, status] of [['A', day(-2), 'todo'], ['B', day(1), 'doing'], ['C', day(20), 'todo'], ['D', day(-5), 'done']]) db.prepare("INSERT INTO workspace_tasks (id, workspace_id, title, status, assignee_id, due) VALUES (?, ?, ?, ?, 'u2', ?)").run(crypto.randomUUID(), ws, title, status, due);
  const d = await note.memberDigest(env, ws, 'u2', now);
  check('it counts returned posts and open tasks, late and due soon; a finished task is not counted', d.returned === 1 && d.open === 3 && d.late === 1 && d.dueSoon === 1, JSON.stringify(d));
  const txt = note.digestText(d, 'Agency');
  check('the text is plain and about them', /1 of your posts was returned/.test(txt) && /3 open tasks, 1 late, 1 due in the next 3 days/.test(txt));
  const other = await note.memberDigest(env, ws, 'u3', now);
  check('another member is not told about it', other.returned === 0 && other.open === 0);
  check('sending without a mail setup sends nothing and does not fail', (await note.sendMemberDigests(env, ws, 'u1', 'Agency', now)) >= 0);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
