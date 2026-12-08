#!/usr/bin/env node
/**
 * /admin → Users shows how each account was created: the e-mail form, Google or GitHub. It is read from what sign-up leaves behind
 * (the password, and the time of the oauth_identities row against the time of the account), so it needs no migration.
 * Real code, real schema.sql (in-memory SQLite).   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as admin from '${root}/functions/api/admin/users.ts';`,
  `export * as signup from '${root}/functions/api/lib/signup.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { admin, signup } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const T0 = 1_700_000_000;
const TOKEN = 'a'.repeat(43);
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function make({ oauthTable = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD_HASH: 'x'.repeat(20), DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  db.prepare('INSERT INTO admin_sessions (id, expires_at) VALUES (?, ?)').run(createHash('sha256').update(TOKEN).digest('hex'), Math.floor(Date.now() / 1000) + 3600);

  const user = (n, email, { password = false, at = T0 } = {}) => db.prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)').run(uid(n), email, password ? 'scrypt$x' : null, at);
  const identity = (n, provider, subject, at) => db.prepare('INSERT INTO oauth_identities (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)').run(provider, subject, uid(n), at);

  user(1, 'form@example.com', { password: true });                                  // the e-mail form, never used OAuth
  user(2, 'google@example.com');                                                    // created by Google: the identity is made in the same second
  identity(2, 'google', 'g-2', T0);
  user(3, 'github@example.com');                                                    // created by GitHub, and later set a password (reset flow)
  identity(3, 'github', 'h-3', T0 + 2);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run('scrypt$later', uid(3));
  user(4, 'formthengoogle@example.com', { password: true });                        // the form first, Google linked a day later
  identity(4, 'google', 'g-4', T0 + 86_400);
  user(5, 'byhand@example.com');                                                    // no password, no identity: made by hand
  user(6, 'oddlate@example.com');                                                   // no password; the only trace is an identity made much later
  identity(6, 'github', 'h-6', T0 + 5_000);
  user(7, 'googlethengithub@example.com');                                          // Google at sign-up, GitHub linked later
  identity(7, 'google', 'g-7', T0 + 1);
  identity(7, 'github', 'h-7', T0 + 9_000);
  if (!oauthTable) db.exec('DROP TABLE oauth_identities');
  return { db, env };
}

const hdr = { cookie: `vane_admin=${TOKEN}` };
const list = async (env, q = '') => (await (await admin.onRequestGet({ request: new Request(`https://vaneapp.dev/api/admin/users?q=${q}`, { headers: hdr }), env, params: {}, waitUntil() {} })).json());
const one = async (env, n) => (await (await admin.onRequestGet({ request: new Request(`https://vaneapp.dev/api/admin/users?id=${uid(n)}`, { headers: hdr }), env, params: {}, waitUntil() {} })).json());
const methodOf = (d, email) => d.users.find((u) => u.email === email)?.signup_method;

console.log('\nThe list says how each account signed up');
{
  const { env } = make();
  const d = await list(env);
  check('the list loads', d.ok === true && d.users.length === 7, JSON.stringify(d).slice(0, 200));
  check('an account with a password and no identity: the e-mail form', methodOf(d, 'form@example.com') === 'email');
  check('an identity made with the account: that provider (Google)', methodOf(d, 'google@example.com') === 'google');
  check('GitHub too, even when a password was set afterwards', methodOf(d, 'github@example.com') === 'github');
  check('the form first and Google a day later: still the e-mail form', methodOf(d, 'formthengoogle@example.com') === 'email');
  check('no password and no identity: unknown (null), not a guess', methodOf(d, 'byhand@example.com') === null);
  check('no password and only a late identity: shown as that provider', methodOf(d, 'oddlate@example.com') === 'github');
  check('Google at sign-up and GitHub linked later: Google', methodOf(d, 'googlethengithub@example.com') === 'google');
  const found = await list(env, 'oddlate');
  check('search still works with the new column', found.ok && found.users.length === 1 && found.users[0].email === 'oddlate@example.com' && found.users[0].signup_method === 'github' && found.total === 1);
}

console.log('\nThe drawer');
{
  const { env } = make();
  const a = await one(env, 4);
  check('one account: signup_method and the sign-ins linked to it', a.ok && a.user.signup_method === 'email' && a.linkedSignIns.length === 1 && a.linkedSignIns[0].provider === 'google' && a.linkedSignIns[0].at === T0 + 86_400, JSON.stringify(a.linkedSignIns));
  const b = await one(env, 7);
  check('two linked sign-ins are listed oldest first', b.linkedSignIns.map((x) => x.provider).join() === 'google,github' && b.user.signup_method === 'google');
  const c = await one(env, 1);
  check('an account with none has an empty list', c.ok && c.linkedSignIns.length === 0 && c.user.signup_method === 'email');
}

console.log('\nA database without the OAuth table');
{
  const { env } = make({ oauthTable: false });
  const d = await list(env);
  check('the list still loads', d.ok === true && d.users.length === 7, JSON.stringify(d).slice(0, 200));
  check('accounts with a password are the e-mail form, the rest are unknown', methodOf(d, 'form@example.com') === 'email' && methodOf(d, 'github@example.com') === 'email' && methodOf(d, 'byhand@example.com') === null);
  const a = await one(env, 2);
  check('the drawer still loads, with nothing linked', a.ok && a.linkedSignIns.length === 0 && a.user.signup_method === null);
}

console.log('\nThe admin screen');
{
  const js = readFileSync('public/assets/admin.js', 'utf8');
  check('the Users table has a "Signed up with" column', /h: 'Signed up with'/.test(js) && /signupTag\(u\.signup_method\)/.test(js));
  check('the drawer says it too, and what else is linked', /Signed up with ' \+ signupTag\(u\.signup_method\)/.test(js) && /alsoLinked\(u\.signup_method, d\.linkedSignIns\)/.test(js));
  check('the three ways have a name each', /email: \['E-mail'/.test(js) && /google: \['Google'/.test(js) && /github: \['GitHub'/.test(js));
  check('the helper exposes the window used by the query', signup.SIGNUP_WINDOW === 120);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
