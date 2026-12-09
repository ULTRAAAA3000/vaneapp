#!/usr/bin/env node
/**
 * Moderation of profile posts: who can report what, what the admin's decisions change (a removed post, an author blocked from the feed on every
 * way of posting), and what the author reads in Activity. On the REAL code and the REAL schema.sql (in-memory SQLite).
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
  `export * as mod from '${root}/functions/api/lib/postmoderation.ts';`,
  `export * as act from '${root}/functions/api/lib/chatactivity.ts';`,
  `export * as report from '${root}/functions/api/feed/report.ts';`,
  `export * as admin from '${root}/functions/api/admin/post-reports.ts';`,
  `export * as create from '${root}/functions/api/posts/create.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { mod, act, report, admin, create, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANNA = uuid(1), BEN = uuid(2), CLEO = uuid(3), POST = uuid(11), OTHER = uuid(12), TELEGRAM = uuid(13), VANE = uuid(21), TG = uuid(22);

/** anna writes (a profile, a 'vane' channel and a Telegram one; one post sent to both), ben and cleo read. */
function make({ migrated = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!migrated) db.exec('DROP TABLE post_reports; DROP TABLE feed_blocks; DROP TABLE moderation_notices');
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
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(id === ANNA ? TG : `c-${handle}`, id);
  }
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', '@anna', '{}', 1)`).run(VANE, ANNA);
  const t = Math.floor(Date.now() / 1000) - 100;
  const post = (id, group, channel, content) =>
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, 'sent', ?)`).run(id, group, ANNA, channel, content, t, t);
  post(POST, 'g1', VANE, 'A post somebody does not like');
  post(TELEGRAM, 'g1', TG, 'A post somebody does not like');
  post(OTHER, 'g2', VANE, 'A harmless post');
  const count = (sql, ...a) => db.prepare(sql).get(...a).n;
  return { db, env, count };
}

async function call(env, handler, { method = 'POST', path = '/api/feed/report', body, user = BEN } = {}) {
  const headers = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  const req = new Request(`https://vaneapp.dev${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const send = (env, body, user) => call(env, report.onRequestPost, { body, user });

console.log('\nReporting a post');
{
  const { env, count } = make();
  check('a visitor must sign in', (await send(env, { postId: POST, reason: 'spam' }, null)).status === 401);
  check('a reason from the list is required', (await send(env, { postId: POST, reason: 'toString' })).status === 400);
  check('a signed-in person can report', (await send(env, { postId: POST, reason: 'spam', details: 'ads' })).status === 200);
  check('a second report by the same person stores nothing', (await send(env, { postId: POST, reason: 'other' })).status === 200 && count('SELECT COUNT(*) n FROM post_reports') === 1);
  await send(env, { postId: POST, reason: 'offensive' }, CLEO);
  check('your own post cannot be reported', (await send(env, { postId: POST, reason: 'spam' }, ANNA)).status === 400);
  check('a post that is not public cannot be reported', (await send(env, { postId: TELEGRAM, reason: 'spam' })).status === 404);
  const list = await mod.listPostReports(env);
  check('the admin sees one entry per post with all its reports', list.length === 1 && list[0].reports.length === 2 && list[0].status === 'open' && list[0].handle === 'anna', JSON.stringify(list));
  check('the admin API is closed without an admin session', (await call(env, admin.onRequestGet, { method: 'GET', path: '/api/admin/post-reports' })).status !== 200);
}

console.log('\nDismissing and removing');
{
  const { env, count } = make();
  await send(env, { postId: OTHER, reason: 'spam' });
  check('dismissing closes the reports and keeps the post', (await mod.dismissReports(env, OTHER)) && count('SELECT COUNT(*) n FROM posts WHERE id = ?', OTHER) === 1);
  await send(env, { postId: POST, reason: 'spam' });
  env.DB.prepare('INSERT INTO profile_post_likes (post_id, user_id) VALUES (?1, ?2)').bind(POST, BEN).run();
  const r = await mod.removePost(env, POST, 'Advertising');
  check('removing names the author', r?.authorId === ANNA);
  check('the post and its likes are gone', count('SELECT COUNT(*) n FROM posts WHERE id = ?', POST) === 0 && count('SELECT COUNT(*) n FROM profile_post_likes') === 0);
  check('the copy sent to another network is left alone', count('SELECT COUNT(*) n FROM posts WHERE id = ?', TELEGRAM) === 1);
  const entry = (await mod.listPostReports(env)).find((p) => p.postId === POST);
  check('the report remains, marked removed, with the text', entry?.status === 'removed' && entry.exists === false && entry.content.startsWith('A post somebody'));
  const state = await act.getState(env, ANNA);
  const { items } = await act.listActivity(env, ANNA, 'all', null, state);
  const note = items.find((i) => i.kind === 'moderation');
  check('the author reads it in Activity, with the reason', note?.notice === 'post_removed' && note.name === 'Vane moderation' && note.reason === 'Advertising' && note.text.startsWith('A post somebody'), JSON.stringify(items));
  check('it counts as new', (await act.unreadCount(env, ANNA, state)) === 1);
  check('it is not shown under the other filters', (await act.listActivity(env, ANNA, 'likes', null, state)).items.length === 0);
  check('nobody else sees it', (await act.listActivity(env, BEN, 'all', null, await act.getState(env, BEN))).items.length === 0);
  check('removing twice answers "no such post"', (await mod.removePost(env, POST, '')) === null);
}

console.log('\nBlocking an author');
{
  const { env, count } = make();
  const body = (ids) => ({ content: 'Hello', channelIds: ids, scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
  check('before: posting to the profile is allowed', (await create.validateCreatePost(env, ANNA, body([VANE]))).ok);
  await mod.setFeedBlock(env, ANNA, true, 'Repeated spam');
  await mod.setFeedBlock(env, ANNA, true, 'Repeated spam');
  const refused = await create.validateCreatePost(env, ANNA, body([VANE, TG]));
  check('blocked: 403 feed_blocked', !refused.ok && refused.response.status === 403 && (await refused.response.json()).code === 'feed_blocked');
  check('blocked: other networks still work', (await create.validateCreatePost(env, ANNA, body([TG]))).ok);
  check('the author is told once', count(`SELECT COUNT(*) n FROM moderation_notices WHERE kind = 'posting_blocked'`) === 1);
  await mod.setFeedBlock(env, ANNA, false, '');
  check('unblocked: posting works again and the author is told', (await create.validateCreatePost(env, ANNA, body([VANE]))).ok && count(`SELECT COUNT(*) n FROM moderation_notices WHERE kind = 'posting_unblocked'`) === 1);
}

console.log('\nBefore the migration');
{
  const { env } = make({ migrated: false });
  check('nobody is blocked', (await mod.feedBlocked(env, ANNA)) === false);
  check('Activity still opens', (await act.overview(env, ANNA, true)).enabled === true);
  check('reporting says what to run', (await send(env, { postId: POST, reason: 'spam' })).status === 503);
}

console.log('\nThe pages');
{
  const feed = read('public/assets/feed.js'), html = read('public/feed.html'), adminJs = read('public/assets/admin.js');
  check('every post has a report button and the icon exists', /class="act flag"/.test(feed) && /id="i-flag"/.test(html));
  check('the admin has a Reports tab', /\['reports', 'Reports'\]/.test(adminJs) && /VIEWS\.reports/.test(adminJs));
  check('the worker refuses a blocked author', /feedBlocked\(env, post\.user_id\)/.test(read('worker/src/dispatch.ts')));
  const reasons = Object.keys(mod.POST_REPORT_REASONS);
  check('the feed offers the same reasons as the server', reasons.every((k) => feed.includes(`['${k}', '${mod.POST_REPORT_REASONS[k]}']`)));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
