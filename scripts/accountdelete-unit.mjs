#!/usr/bin/env node
/**
 * Deleting your own account: POST /api/auth/delete on the REAL code and schema.sql (in-memory SQLite). The e-mail must be typed, everything of the
 * person goes (rows by cascade, files from R2), a running paid plan and a live ban stop it, and the page has the way to do it.   npm run test:unit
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
  `export * as del from '${root}/functions/api/auth/delete.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const m = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANNA = uuid(1), BEN = uuid(2);

function make() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
    args: [],
  });
  const removed = [];
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk, batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } }, MEDIA: { delete: async (k) => { removed.push(...[].concat(k)); } } };
  for (const [id, handle] of [[ANNA, 'anna'], [BEN, 'ben']]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${handle}@Example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, handle, handle);
  }
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'vane', '@anna', '{}', 1)`).run(uuid(10), ANNA);
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, 'g', ?, ?, 'hello', 1, 'sent', 1)`).run(uuid(20), ANNA, uuid(10));
  db.prepare(`INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?, ?, ?, 'hi')`).run(uuid(30), uuid(20), BEN);
  db.prepare(`INSERT INTO profile_follows (follower_id, followee_id) VALUES (?, ?)`).run(BEN, ANNA);
  db.prepare(`INSERT INTO media_assets (id, user_id, r2_key, thumb_key, kind, content_type, size_bytes, name) VALUES (?, ?, 'k/a.png', 'k/a-t.png', 'image', 'image/png', 10, 'a')`).run(uuid(40), ANNA);
  db.prepare(`INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, name) VALUES (?, ?, 'k/b.png', 'image', 'image/png', 10, 'b')`).run(uuid(41), BEN);
  return { db, env, removed };
}

const HEAD = { 'content-type': 'application/json', origin: 'https://feed.vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
async function del(env, user, body) {
  const h = { ...HEAD };
  if (user) h.cookie = `vane_session=${await m.session.createSession(env, new Request('https://feed.vaneapp.dev/'), user)}`;
  const res = await m.del.onRequestPost({ request: new Request('https://feed.vaneapp.dev/api/auth/delete', { method: 'POST', headers: h, body: JSON.stringify(body) }), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: res.headers.get('set-cookie') || '' };
}
const count = (db, sql, ...a) => db.prepare(sql).get(...a).c;

console.log('\nRefusals');
{
  const { db, env, removed } = make();
  check('a guest cannot delete (401)', (await del(env, null, { confirm: 'anna@example.com' })).status === 401);
  check('a request without the e-mail is refused (400)', (await del(env, ANNA, {})).status === 400);
  const wrong = await del(env, ANNA, { confirm: 'ben@example.com' });
  check('somebody else\'s e-mail, or a typo, is refused and nothing is touched', wrong.status === 400 && wrong.body.code === 'wrong_email' && count(db, 'SELECT COUNT(*) c FROM users') === 2 && removed.length === 0);
  db.prepare(`INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'pro', 'active', ?, 'monobank')`).run(ANNA, Math.floor(Date.now() / 1000) + 86400);
  const paid = await del(env, ANNA, { confirm: 'anna@example.com' });
  check('a paid plan that is still running stops it (409), with the account intact', paid.status === 409 && paid.body.code === 'subscription_active' && count(db, 'SELECT COUNT(*) c FROM users WHERE id = ?', ANNA) === 1 && removed.length === 0);
  db.prepare(`DELETE FROM subscriptions`).run();
  db.prepare(`INSERT INTO account_bans (user_id, reason) VALUES (?, 'spam')`).run(ANNA);
  const banned = await del(env, ANNA, { confirm: 'anna@example.com' });
  check('a live ban stops it too: deleting must not wipe the ban', banned.status === 409 && banned.body.code === 'banned');
  db.prepare('DELETE FROM account_bans').run();
  db.prepare(`INSERT INTO account_bans (user_id, reason, until_at) VALUES (?, 'spam', 5)`).run(ANNA);
  const lifted = await del(env, ANNA, { confirm: ' ANNA@example.com ' });
  check('a ban that has run out does not, and the e-mail may differ in case and spaces', lifted.status === 200);
}

console.log('\nDeleting');
{
  const { db, env, removed } = make();
  db.prepare(`INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'pro', 'active', NULL, 'manual')`).run(ANNA);
  const r = await del(env, ANNA, { confirm: 'anna@example.com' });
  check('a plan given by hand (manual) does not stop it', r.status === 200 && r.body.ok === true);
  check('the session cookie is cleared', /vane_session=;/.test(r.cookie) && /Max-Age=0/i.test(r.cookie));
  check('the account and what hangs on it are gone: profile, channel, post, comment under it, follow, sessions, uploads', ['users WHERE id', 'profiles WHERE user_id', 'channels WHERE user_id', 'posts WHERE user_id', 'media_assets WHERE user_id', 'sessions WHERE user_id'].every((t) => count(db, `SELECT COUNT(*) c FROM ${t} = ?`, ANNA) === 0) && count(db, 'SELECT COUNT(*) c FROM profile_post_comments') === 0 && count(db, 'SELECT COUNT(*) c FROM profile_follows') === 0);
  check('the files were removed from R2, thumbnails too, and only this person\'s', JSON.stringify(removed.sort()) === JSON.stringify(['k/a-t.png', 'k/a.png']));
  check('the other person is untouched', count(db, 'SELECT COUNT(*) c FROM users WHERE id = ?', BEN) === 1 && count(db, 'SELECT COUNT(*) c FROM media_assets WHERE user_id = ?', BEN) === 1);
}

console.log('\nTries are limited');
{
  const { env } = make();
  for (let i = 0; i < 5; i++) await del(env, ANNA, { confirm: 'wrong@example.com' });
  const six = await del(env, ANNA, { confirm: 'anna@example.com' });
  check('after 5 tries an hour, even the right e-mail is told to wait (429)', six.status === 429);
}

console.log('\nThe page');
const html = read('public/feed.html'), js = read('public/assets/feed.js'), mw = read('functions/_middleware.ts');
check('the feed host serves /api/auth/ (sign-in, log out, delete)', /FEED_API = \[[^\]]*'\/api\/auth\/'/.test(mw));
check('the feed has an Account button, shown only to a signed-in person', /id="acctBtn"[^>]*hidden/.test(html) && /if \(ME\) \{ \$\('acctBtn'\)\.hidden = false/.test(js));
check('the dialog offers log out and delete, and delete asks to type the e-mail', /\/api\/auth\/logout/.test(js) && /Type your e-mail/.test(js) && /'POST', '\/api\/auth\/delete', \{ confirm:/.test(js));
check('the delete button stays off until the typed e-mail matches', /go\.disabled = inp\.value\.trim\(\)\.toLowerCase\(\) !== email\.toLowerCase\(\)/.test(js));
check('the public page /data-deletion (the link for Google Play) explains the in-feed deletion without the app, and the e-mail way stays', /Delete account…/.test(read('public/data-deletion.html')) && /feed\.vaneapp\.dev/.test(read('public/data-deletion.html')) && /Delete my account/.test(read('public/data-deletion.html')));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
