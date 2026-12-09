#!/usr/bin/env node
/**
 * Moderation of accounts: a warning reaches the person in Activity, a ban (for a term or for ever) signs them out and stops every way in,
 * and the sign-in page tells them why. On the REAL code and the REAL schema.sql (in-memory SQLite).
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
  `export * as ban from '${root}/functions/api/lib/bans.ts';`,
  `export * as mod from '${root}/functions/api/lib/accountmoderation.ts';`,
  `export * as act from '${root}/functions/api/lib/chatactivity.ts';`,
  `export * as admin from '${root}/functions/api/admin/account-reports.ts';`,
  `export * as login from '${root}/functions/api/auth/login.ts';`,
  `export * as banpage from '${root}/functions/api/auth/ban.ts';`,
  `export * as pass from '${root}/functions/api/lib/banpass.ts';`,
  `export * as password from '${root}/functions/api/lib/password.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ban, mod, act, admin, login, banpage, pass, password, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANNA = uuid(1), BEN = uuid(2);
const PW = 'correct horse battery';

async function make({ migrated = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!migrated) db.exec('DROP TABLE account_bans; DROP TABLE account_warnings');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
    args: [],
  });
  const batch = async (list) => { const out = []; for (const s of list) out.push(await s.run()); return out; };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, batch } };
  const hash = await password.hashPassword(PW);
  for (const [id, handle] of [[ANNA, 'anna'], [BEN, 'ben']]) {
    db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run(id, `${handle}@example.com`, hash);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(id, handle, handle.toUpperCase());
  }
  const count = (sql, ...a) => db.prepare(sql).get(...a).n;
  const report = (who) => db.prepare(`INSERT INTO profile_reports (id, profile_user_id, reason) VALUES (?, ?, 'spam')`).run(crypto.randomUUID(), who);
  return { db, env, count, report };
}

const headers = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
const signIn = async (env, email = 'anna@example.com') => {
  const res = await login.onRequestPost({ request: new Request('https://vaneapp.dev/api/auth/login', { method: 'POST', headers, body: JSON.stringify({ email, password: PW }) }), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

console.log('\nWho is banned');
{
  const { env, count } = await make();
  check('nobody, at first', (await ban.activeBan(env, ANNA)) === null);
  await mod.banAccount(env, ANNA, 7, 'Spam', false);
  const b = await ban.activeBan(env, ANNA);
  check('a term ban ends in about 7 days', b?.reason === 'Spam' && Math.abs(b.until - (Date.now() / 1000 + 7 * 86400)) < 60, JSON.stringify(b));
  check('the other account is untouched', (await ban.activeBan(env, BEN)) === null);
  await mod.banAccount(env, ANNA, null, 'Scam', false);
  check('banning again replaces it, permanent has no end', (await ban.activeBan(env, ANNA))?.until === null && count('SELECT COUNT(*) n FROM account_bans') === 1);
  check('the words say permanent and the reason', /permanently banned/.test(ban.bannedMessage({ reason: 'Scam', until: null })) && /Scam/.test(ban.bannedMessage({ reason: 'Scam', until: null })));
  check('an unban lifts it', (await mod.unbanAccount(env, ANNA)) && (await ban.activeBan(env, ANNA)) === null);
  check('unbanning a free account says so', (await mod.unbanAccount(env, ANNA)) === false);
  await mod.banAccount(env, BEN, 1, 'x', false);
  env.DB.prepare('UPDATE account_bans SET until_at = ?1').bind(Math.floor(Date.now() / 1000) - 5).run();
  check('a ban that has run out is no ban', (await ban.activeBan(env, BEN)) === null);
  check('days: 1..3650 or null', mod.isBanDays(1) && mod.isBanDays(3650) && mod.isBanDays(null) && !mod.isBanDays(0) && !mod.isBanDays(3651) && !mod.isBanDays(1.5) && !mod.isBanDays('7') && !mod.isBanDays(undefined));
}

console.log('\nSigned in right now');
{
  const { env, count, report } = await make();
  await session.createSession(env, new Request('https://vaneapp.dev/'), ANNA);
  await session.createSession(env, new Request('https://vaneapp.dev/'), BEN);
  report(ANNA);
  await mod.banAccount(env, ANNA, 3, 'Harassment', false);
  check('the ban ends the sessions', count('SELECT COUNT(*) n FROM sessions WHERE user_id = ?', ANNA) === 0);
  check('other sessions stay', count('SELECT COUNT(*) n FROM sessions WHERE user_id = ?', BEN) === 1);
  check('the reports are closed as actioned', count(`SELECT COUNT(*) n FROM profile_reports WHERE profile_user_id = ? AND status = 'actioned'`, ANNA) === 1);
}

console.log('\nSigning in again');
{
  const { env } = await make();
  check('before: it works', (await signIn(env)).status === 200);
  await mod.banAccount(env, ANNA, 3, 'Harassment', false);
  const r = await signIn(env);
  check('banned: 403 account_banned with the ban', r.status === 403 && r.body.code === 'account_banned' && r.body.ban?.reason === 'Harassment' && r.body.ban.until > Date.now() / 1000, JSON.stringify(r));
  check('another account still signs in', (await signIn(env, 'ben@example.com')).status === 200);
  await mod.banAccount(env, ANNA, null, 'Scam', false);
  const p = await signIn(env);
  check('permanent: until is null', p.status === 403 && p.body.ban?.until === null);
  const bad = await login.onRequestPost({ request: new Request('https://vaneapp.dev/api/auth/login', { method: 'POST', headers, body: JSON.stringify({ email: 'anna@example.com', password: 'wrong password' }) }), env, params: {}, waitUntil() {} });
  check('a wrong password never learns of the ban', bad.status === 401);
  await mod.unbanAccount(env, ANNA);
  check('after an unban: it works', (await signIn(env)).status === 200);
}

console.log('\nThe ban window after GitHub / Google');
{
  const { env } = await make();
  await mod.banAccount(env, ANNA, null, 'Scam', false);
  const cookie = await pass.banCookie(env, new Request('https://vaneapp.dev/'), ANNA);
  const ask = (c) => banpage.onRequestGet({ request: new Request('https://vaneapp.dev/api/auth/ban', { headers: c ? { cookie: c.split(';')[0] } : {} }), env, params: {}, waitUntil() {} });
  const res = await ask(cookie);
  const j = await res.json();
  check('the cookie shows the ban and is cleared', j.ok && j.ban?.reason === 'Scam' && /Max-Age=0/.test(res.headers.get('set-cookie') ?? ''), JSON.stringify(j));
  check('without the cookie there is nothing to show', ((await (await ask(null)).json()).ban ?? null) === null);
}

console.log('\nWarnings');
{
  const { env, count, report } = await make();
  report(ANNA);
  await mod.warnAccount(env, ANNA, 'Misleading bio');
  check('a warning is stored and closes the reports', count('SELECT COUNT(*) n FROM account_warnings WHERE user_id = ?', ANNA) === 1 && count(`SELECT COUNT(*) n FROM profile_reports WHERE status = 'actioned'`) === 1);
  const state = await act.getState(env, ANNA);
  const { items } = await act.listActivity(env, ANNA, 'all', null, state);
  const note = items.find((i) => i.kind === 'moderation');
  check('the person reads it in Activity with the reason', note?.notice === 'warning' && note.name === 'Vane moderation' && note.reason === 'Misleading bio', JSON.stringify(items));
  check('it counts as new', (await act.unreadCount(env, ANNA, state)) === 1);
  check('nobody else sees it', (await act.listActivity(env, BEN, 'all', null, await act.getState(env, BEN))).items.length === 0);
  const list = await mod.listAccountReports(env);
  check('the admin sees the account with its warning', list.length === 1 && list[0].warnings === 1 && list[0].status !== 'open', JSON.stringify(list));
}

console.log('\nThe admin API');
{
  const { env } = await make();
  const res = await admin.onRequestPut({ request: new Request('https://vaneapp.dev/api/admin/account-reports', { method: 'PUT', headers, body: JSON.stringify({ action: 'ban', userId: ANNA, reason: 'x', days: 3 }) }), env, params: {}, waitUntil() {} });
  check('closed without an admin session', res.status !== 200, String(res.status));
  const src = read('functions/api/admin/account-reports.ts');
  check('a ban needs an explicit length and a reason', /isBanDays\(b\.days\)/.test(src) && /Write why the account is banned/.test(src));
}

console.log('\nBefore the migration');
{
  const { env } = await make({ migrated: false });
  check('nobody is banned', (await ban.activeBan(env, ANNA)) === null);
  check('signing in works', (await signIn(env)).status === 200);
}

console.log('\nThe pages and the other ways in');
{
  const prof = read('functions/api/lib/publicprofile.ts'), auth = read('public/assets/auth.js'), adminJs = read('public/assets/admin.js'), feed = read('public/assets/feed.js');
  check('a public page has a quiet report flag', /id="rflag"/.test(prof));
  check('the feed author page has one too', /id="aReport"/.test(read('public/feed.html')) && /aReport/.test(feed));
  check('sign-in shows a window, not a form error', /showBan/.test(auth) && /createElement\('dialog'\)/.test(auth) && /permanently banned/.test(auth) && /sorry/i.test(auth));
  check('the admin has Accounts under Reports', /accrep-/.test(adminJs) && /account-reports/.test(adminJs));
  for (const f of ['functions/api/auth/verify.ts', 'functions/api/lib/oauthlogin.ts', 'functions/api/lib/auth.ts', 'functions/api/lib/apikeys.ts', 'worker/src/dispatch.ts', 'functions/api/lib/videopublish.ts', 'functions/api/lib/feeds.ts'])
    check(`${f} asks activeBan`, /activeBan/.test(read(f)));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
