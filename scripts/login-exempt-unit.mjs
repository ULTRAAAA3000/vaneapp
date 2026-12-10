#!/usr/bin/env node
/** Admin switch "no sign-in code" for one account: the emailed code after 3 idle days and the idle sign-out are skipped for it only.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as login from '${root}/functions/api/auth/login.ts';`,
  `export * as admUsers from '${root}/functions/api/admin/users.ts';`,
  `export * as activity from '${root}/functions/api/lib/activity.ts';`,
  `export * as exempt from '${root}/functions/api/lib/loginexempt.ts';`,
  `export * as password from '${root}/functions/api/lib/password.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { login, admUsers, activity, exempt, password, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const ADMIN_TOKEN = 'A'.repeat(43);
const sha256 = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');
const now = () => Math.floor(Date.now() / 1000);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REVIEWER = uuid(1), OTHER = uuid(2);
const PW = 'correct horse battery';
const mails = [];
globalThis.fetch = async (url, init) => { mails.push(String(url)); return new Response('{"id":"x"}', { status: 200 }); };   // the e-mail provider

async function world({ migrated = true } = {}) {
  settings.invalidateSettings();
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  if (!migrated) db.exec('DROP TABLE user_login_exempt');
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: 'pbkdf2-sha256$1$aa$bb', RESEND_API_KEY: 'resend-key-1234567', EMAIL_FROM: 'Vane <no-reply@vaneapp.dev>', DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.all()); return o; } } };
  const hash = await password.hashPassword(PW);
  for (const [id, h] of [[REVIEWER, 'reviewer'], [OTHER, 'other']]) {
    db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run(id, `${h}@example.com`, hash);
    db.prepare('INSERT INTO user_activity (user_id, last_seen_at) VALUES (?, ?)').run(id, now() - 10 * 86400);   // away for 10 days
  }
  db.prepare('INSERT INTO admin_sessions (id, expires_at) VALUES (?, ?)').run(await sha256(ADMIN_TOKEN), now() + 3600);
  const signIn = async (email) => {
    const res = await login.onRequestPost({ request: new Request('https://vaneapp.dev/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ email, password: PW }) }), env, params: {}, waitUntil() {} });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const admin = async (body, cookie = `vane_admin=${ADMIN_TOKEN}`) => {
    const res = await admUsers.onRequestPost({ request: new Request('https://vaneapp.dev/api/admin/users', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }), env, params: {}, waitUntil() {}, data: {} });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { db, env, signIn, admin };
}

console.log('\nThe normal rule');
{
  const w = await world();
  const r = await w.signIn('reviewer@example.com');
  check('away for 10 days: a code is asked for', r.status === 202 && !!r.body.verify, JSON.stringify(r.body));
  check('stillActive ends the idle session', (await activity.stillActive(w.env, REVIEWER)) === false);
}

console.log('\nThe admin switches it off');
{
  const w = await world();
  const off = await w.admin({ action: 'login_code', userId: REVIEWER, exempt: true });
  check('the admin can switch it off', off.status === 200 && off.body.ok === true, JSON.stringify(off.body));
  check('it is stored for that account only', (await exempt.loginExempt(w.env, REVIEWER)) === true && (await exempt.loginExempt(w.env, OTHER)) === false);
  check('the Activity log has it', w.db.prepare("SELECT COUNT(*) n FROM admin_audit WHERE action = 'user.login_code_off' AND target = 'reviewer@example.com'").get().n === 1);
  mails.length = 0;
  const r = await w.signIn('reviewer@example.com');
  check('signs in with the password alone, no code', r.status === 200 && r.body.user?.email === 'reviewer@example.com', JSON.stringify(r.body));
  check('no e-mail was sent', mails.length === 0);
  check('a session cookie is not ended as "away"', (await activity.stillActive(w.env, REVIEWER)) === true);
  const o = await w.signIn('other@example.com');
  check('another account still gets the code', o.status === 202 && !!o.body.verify);
  const info = await w.admin({ action: 'login_code', userId: REVIEWER, exempt: 'yes' });
  check('exempt must be true or false', info.status === 400);
  check('userId must be a UUID', (await w.admin({ action: 'login_code', userId: 'nope', exempt: true })).status === 400);
  check('an unknown user is 404', (await w.admin({ action: 'login_code', userId: uuid(9), exempt: true })).status === 404);
  check('only an admin can do it', (await w.admin({ action: 'login_code', userId: OTHER, exempt: true }, 'vane_admin=wrong')).status === 401);
  const det = await admUsers.onRequestGet({ request: new Request(`https://vaneapp.dev/api/admin/users?id=${REVIEWER}`, { headers: { cookie: `vane_admin=${ADMIN_TOKEN}` } }), env: w.env, params: {}, waitUntil() {}, data: {} });
  const detail = await det.json().catch(() => ({}));
  check('the account detail shows the switch', det.status === 200 && detail.loginExempt === true, JSON.stringify(detail).slice(0, 200));
  const back = await w.admin({ action: 'login_code', userId: REVIEWER, exempt: false });
  check('it can be turned back on', back.status === 200 && (await exempt.loginExempt(w.env, REVIEWER)) === false);
  w.db.prepare('UPDATE user_activity SET last_seen_at = ? WHERE user_id = ?').run(now() - 10 * 86400, REVIEWER);
  const again = await w.signIn('reviewer@example.com');
  check('after that the code is asked for again', again.status === 202);
}

console.log('\nThe table is not there yet');
{
  const w = await world({ migrated: false });
  const r = await w.signIn('reviewer@example.com');
  check('sign-in keeps the normal rule', r.status === 202);
  const a = await w.admin({ action: 'login_code', userId: REVIEWER, exempt: true });
  check('the admin is told to run the migration', a.status === 503 && /db:migrate:login-exempt/.test(a.body.error ?? ''), JSON.stringify(a.body));
}

console.log('\nDeleting the account removes the switch');
{
  const w = await world();
  await w.admin({ action: 'login_code', userId: REVIEWER, exempt: true });
  w.db.prepare('DELETE FROM users WHERE id = ?').run(REVIEWER);
  check('no row is left behind', w.db.prepare('SELECT COUNT(*) n FROM user_login_exempt').get().n === 0);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
