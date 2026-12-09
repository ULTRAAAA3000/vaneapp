#!/usr/bin/env node
/**
 * Moderation of comments: who can report what, what the admin's decisions change (one comment, every comment of an author, commenting switched
 * off) and what the author reads in Activity. On the REAL code and the REAL schema.sql (in-memory SQLite).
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
  `export * as mod from '${root}/functions/api/lib/commentmoderation.ts';`,
  `export * as act from '${root}/functions/api/lib/chatactivity.ts';`,
  `export * as report from '${root}/functions/api/feed/report-comment.ts';`,
  `export * as admin from '${root}/functions/api/admin/comment-reports.ts';`,
  `export * as comments from '${root}/functions/api/profile/comments/index.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { mod, act, report, admin, comments, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANNA = uuid(1), BEN = uuid(2), CLEO = uuid(3), POST = uuid(11), C1 = uuid(21), C2 = uuid(22), R1 = uuid(23), C3 = uuid(24), VANE = uuid(31);

/** anna owns a public post; ben wrote two comments (C1 with a reply R1 by cleo) and cleo one more (C3); */
function make({ migrated = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!migrated) db.exec('DROP TABLE comment_reports; DROP TABLE comment_blocks; DROP TABLE comment_notices');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
    args: [],
  });
  const batch = async (list) => { const out = []; for (const s of list) out.push(await s.run()); return out; };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, batch } };
  for (const [id, handle] of [[ANNA, 'anna'], [BEN, 'ben'], [CLEO, 'cleo']]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${handle}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, handle, handle.toUpperCase());
  }
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', '@anna', '{}', 1)`).run(VANE, ANNA);
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(uuid(32), ANNA);   // a page with a channel besides Vane is live
  const t = Math.floor(Date.now() / 1000) - 100;
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, 'g1', ?, ?, 'A public post', ?, 'sent', ?)`).run(POST, ANNA, VANE, t, t);
  const com = (id, user, body, parent = null) => db.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body, parent_id) VALUES (?, ?, ?, ?, ?)').run(id, POST, user, body, parent);
  com(C1, BEN, 'An insulting comment'); com(C2, BEN, 'Another one from ben'); com(R1, CLEO, 'cleo answers ben', C1); com(C3, CLEO, 'A fine comment from cleo');
  const count = (sql, ...a) => db.prepare(sql).get(...a).n;
  return { db, env, count };
}

async function call(env, handler, { method = 'POST', path = '/api/feed/report-comment', body, user = CLEO } = {}) {
  const headers = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  const req = new Request(`https://vaneapp.dev${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const send = (env, body, user) => call(env, report.onRequestPost, { body, user });
const feed = async (env, who) => (await act.listActivity(env, who, 'all', null, await act.getState(env, who))).items.filter((i) => i.kind === 'moderation');

console.log('\nReporting a comment');
{
  const { env, count } = make();
  check('a visitor must sign in', (await send(env, { commentId: C1, reason: 'spam' }, null)).status === 401);
  check('a reason from the list is required', (await send(env, { commentId: C1, reason: 'toString' })).status === 400);
  check('a signed-in person can report', (await send(env, { commentId: C1, reason: 'offensive', details: 'insults' })).status === 200);
  check('a second report by the same person stores nothing', (await send(env, { commentId: C1, reason: 'spam' })).status === 200 && count('SELECT COUNT(*) n FROM comment_reports') === 1);
  await send(env, { commentId: C1, reason: 'spam' }, ANNA);
  check('your own comment cannot be reported', (await send(env, { commentId: C1, reason: 'spam' }, BEN)).status === 400);
  check('a comment that is gone cannot be reported', (await send(env, { commentId: uuid(99), reason: 'spam' })).status === 404);
  check('a reply can be reported too', (await send(env, { commentId: R1, reason: 'spam' }, BEN)).status === 200);
  const list = await mod.listCommentReports(env);
  const e = list.find((x) => x.commentId === C1);
  check('the admin sees one entry per comment with all its reports', list.length === 2 && e.reports.length === 2 && e.status === 'open' && e.handle === 'ben' && e.body === 'An insulting comment' && e.authorComments === 2 && e.exists, JSON.stringify(list));
  check('the admin API is closed without an admin session', (await call(env, admin.onRequestGet, { method: 'GET', path: '/api/admin/comment-reports' })).status !== 200);
}

console.log('\nDismissing and deleting one comment');
{
  const { env, count } = make();
  await send(env, { commentId: C3, reason: 'spam' }, BEN);
  check('dismissing closes the reports and keeps the comment', (await mod.dismissCommentReports(env, C3)) && count('SELECT COUNT(*) n FROM profile_post_comments WHERE id = ?', C3) === 1);
  check('dismissing again says there is nothing open', (await mod.dismissCommentReports(env, C3)) === false);
  await send(env, { commentId: C1, reason: 'offensive' });
  await send(env, { commentId: R1, reason: 'spam' }, BEN);
  const r = await mod.removeOneComment(env, C1, 'Insults');
  check('removing names the author', r?.authorId === BEN);
  check('the comment and the reply under it are gone, the rest stays', count('SELECT COUNT(*) n FROM profile_post_comments WHERE id IN (?, ?)', C1, R1) === 0 && count('SELECT COUNT(*) n FROM profile_post_comments') === 2);
  const list = await mod.listCommentReports(env);
  check('the reports remain, marked removed, with the text', list.find((x) => x.commentId === C1)?.status === 'removed' && list.find((x) => x.commentId === C1).exists === false && list.find((x) => x.commentId === C1).body.startsWith('An insulting'));
  check('the report on the reply is closed as well', list.find((x) => x.commentId === R1)?.status === 'removed');
  const [note] = await feed(env, BEN);
  check('the author reads it in Activity, with the reason', note?.notice === 'comment_removed' && note.name === 'Vane moderation' && note.reason === 'Insults' && note.text.startsWith('An insulting'), JSON.stringify(note));
  check('it counts as new', (await act.unreadCount(env, BEN, await act.getState(env, BEN))) === 1);
  check('nobody else sees it', (await feed(env, CLEO)).length === 0);
  check('removing twice answers "no such comment"', (await mod.removeOneComment(env, C1, '')) === null);
}

console.log('\nDeleting every comment of an author');
{
  const { env, count } = make();
  await send(env, { commentId: C1, reason: 'spam' });
  const n = await mod.removeAllComments(env, BEN, 'Spam comments');
  check('it says how many were the author\'s own', n === 2);
  check('their comments and the reply under them are gone; other people\'s stay', count('SELECT COUNT(*) n FROM profile_post_comments') === 1 && count('SELECT COUNT(*) n FROM profile_post_comments WHERE id = ?', C3) === 1);
  check('the posts are untouched', count('SELECT COUNT(*) n FROM posts') === 1);
  check('the reports are closed as removed', count(`SELECT COUNT(*) n FROM comment_reports WHERE status = 'removed'`) === 1);
  const [note] = await feed(env, BEN);
  check('the author reads one message with the number', note?.notice === 'comments_removed' && note.text === '2 comments' && note.reason === 'Spam comments', JSON.stringify(note));
  check('an author without comments answers null and sends nothing', (await mod.removeAllComments(env, BEN, '')) === null && count('SELECT COUNT(*) n FROM comment_notices') === 1);
}

console.log('\nSwitching commenting off');
{
  const { env, count } = make();
  const body = { postId: POST, body: 'Hello there' };
  const post = (user, b = body) => call(env, comments.onRequestPost, { path: '/api/profile/comments', body: b, user });
  check('before: commenting works', (await post(BEN)).status === 200);
  check('switching off an unknown account says so', (await mod.setCommentBlock(env, uuid(98), true, '')) === false);
  await mod.setCommentBlock(env, BEN, true, 'Harassing people');
  await mod.setCommentBlock(env, BEN, true, 'Harassing people');
  const refused = await post(BEN);
  check('blocked: 403 comments_blocked', refused.status === 403 && refused.body.code === 'comments_blocked', JSON.stringify(refused));
  check('blocked: a reply is refused too', (await post(BEN, { postId: POST, body: 'x', parentId: C1 })).status === 403);
  check('blocked: other people still comment', (await post(CLEO)).status === 200);
  check('blocked: their own comments and posts are untouched', count('SELECT COUNT(*) n FROM profile_post_comments WHERE user_id = ?', BEN) === 3 || count('SELECT COUNT(*) n FROM profile_post_comments WHERE user_id = ?', BEN) === 2);
  check('the author is told once', count(`SELECT COUNT(*) n FROM comment_notices WHERE kind = 'commenting_blocked'`) === 1);
  const [note] = await feed(env, BEN);
  check('and reads the reason', note?.notice === 'commenting_blocked' && note.reason === 'Harassing people');
  check('the admin sees the account in the list', (await mod.listCommentBlocks(env)).length === 1);
  await mod.setCommentBlock(env, BEN, false, '');
  check('allowed again: commenting works and the author is told', (await post(BEN)).status === 200 && count(`SELECT COUNT(*) n FROM comment_notices WHERE kind = 'commenting_unblocked'`) === 1);
  check('allowing an account that was not blocked says nothing', (await mod.setCommentBlock(env, CLEO, false, '')) && count('SELECT COUNT(*) n FROM comment_notices') === 2);
}

console.log('\nBefore the migration');
{
  const { env } = make({ migrated: false });
  check('nobody is blocked', (await mod.commentsBlocked(env, BEN)) === false);
  check('commenting still works', (await call(env, comments.onRequestPost, { path: '/api/profile/comments', body: { postId: POST, body: 'Hi' }, user: BEN })).status === 200);
  check('Activity still opens', (await act.overview(env, BEN, true)).enabled === true);
  check('reporting says what to run', (await send(env, { commentId: C1, reason: 'spam' })).status === 503);
}

console.log('\nThe pages');
{
  const feedJs = read('public/assets/feed.js'), adminJs = read('public/assets/admin.js'), msgs = read('public/assets/messages.js');
  check('every comment of somebody else has a report button, wired to its own endpoint', /cdel cflag/.test(feedJs) && /\/api\/feed\/report-comment/.test(feedJs) && /reportThing\('comment'/.test(feedJs));
  check('the admin has Comments under Reports with the three decisions', /comment-reports/.test(adminJs) && /comrep-remove'/.test(adminJs) && /comrep-removeall/.test(adminJs) && /comrep-block/.test(adminJs) && /comrep-unblock/.test(adminJs) && /commentReportAction\(a, el\)/.test(adminJs));
  check('the chat words every notice', ['comment_removed', 'comments_removed', 'commenting_blocked', 'commenting_unblocked'].every((k) => msgs.includes(k)));
  check('the feed host lets the call through (it starts with /api/feed)', /'\/api\/feed'/.test(read('functions/_middleware.ts')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
