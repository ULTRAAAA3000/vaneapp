#!/usr/bin/env node
/** Guest mode: the sign-in without an account, its limits and locks, becoming a real account, and the clean-up.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as guestApi from '${root}/functions/api/auth/guest.ts';`,
  `export * as registerApi from '${root}/functions/api/auth/register.ts';`,
  `export * as meApi from '${root}/functions/api/auth/me.ts';`,
  `export * as modulesApi from '${root}/functions/api/modules.ts';`,
  `export * as checkoutApi from '${root}/functions/api/billing/checkout.ts';`,
  `export * as adminGuests from '${root}/functions/api/admin/guests.ts';`,
  `export * as verifyApi from '${root}/functions/api/auth/verify.ts';`,
  `export * as lib from '${root}/functions/api/lib/guest.ts';`,
  `export * as mail from '${root}/functions/api/lib/mail.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { verifyApi, guestApi, registerApi, meApi, modulesApi, checkoutApi, lib, mail, settings, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };
const NOW = Math.floor(Date.now() / 1000);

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
  let cookie = '';
  const call = async (fn, path, method = 'GET', body, useCookie = true) => {
    const headers = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', host: 'vaneapp.dev', 'cf-connecting-ip': '1.2.3.4' };
    if (useCookie && cookie) headers.cookie = cookie;
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, params: {}, waitUntil() {}, data: {} });
    let b = null; try { b = await r.clone().json(); } catch { /* */ }
    const set = r.headers.get('set-cookie');
    return { status: r.status, body: b, res: r, set };
  };
  const signIn = (r) => { const m = /vane_session=[^;]+/.exec(r.set ?? ''); if (m) cookie = m[0]; };
  return { db, env, call, signIn, forget: () => { cookie = ''; } };
}

console.log('\nThe guest sign-in');
{
  const { db, call, signIn } = await world();
  const g = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false);
  check('"Continue as a guest" creates an account and signs it in (201 + cookie)', g.status === 201 && g.body.ok && /vane_session=/.test(g.set ?? ''));
  signIn(g);
  const row = db.prepare('SELECT email, password_hash FROM users').get();
  check('the address is synthesised and there is no password', lib.isGuestEmail(row.email) && row.password_hash === null);
  const sub = db.prepare('SELECT plan, current_period_end FROM subscriptions').get();
  check('it is on the Guest plan for the number of days set (30)', sub.plan === 'guest' && Math.abs(sub.current_period_end - (NOW + 30 * 86400)) < 60);

  const me = await call(meApi.onRequestGet, '/api/auth/me');
  check('/api/auth/me tells the page it is a guest, with the days left and what is locked', me.status === 200 && me.body.guest && me.body.guest.daysLeft === 30 && me.body.guest.lapsed === false && me.body.guest.locked.includes('studio') && !me.body.guest.locked.includes('queue'));

  const mods = await call(modulesApi.onRequestGet, '/api/modules');
  check('the locked modules are listed as off for a guest', mods.body.off.includes('analytics') && mods.body.guest.includes('analytics'));

  const pay = await call(checkoutApi.onRequestPost, '/api/billing/checkout', 'POST', { planId: 'pro', method: 'monobank' });
  check('a guest cannot buy a plan (403): there is no real address yet', pay.status === 403 && pay.body.code === 'guest_locked');

  check('a mail to a guest address is skipped without a failure', (await mail.sendMail({ DB: {}, }, { to: row.email, subject: 's', text: 't', html: '<p>t</p>' })) === true);

  const again = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false);
  check('each press is a new guest, and the same address is capped at 5 an hour', again.status === 201);
  for (let i = 0; i < 4; i++) await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false);
  const sixth = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false);
  check('the sixth within the hour is refused (429)', sixth.status === 429);
}

console.log('\nClosed doors');
{
  const { db, env, call } = await world();
  db.prepare("UPDATE plans SET is_active = 0 WHERE id = 'guest'").run();
  const g = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false);
  check('with the Guest plan switched off nobody gets in, and no half-made account stays', g.status === 403 && db.prepare('SELECT COUNT(*) n FROM users').get().n === 0);
  db.prepare("UPDATE plans SET is_active = 1 WHERE id = 'guest'").run();
  await settings.saveSettings(env, { registration_open: false });
  settings.invalidateSettings();
  const c = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false).catch(() => ({ status: 0 }));
  check('with sign-ups closed a guest cannot start either', c.status === 403);
}

console.log('\nBecoming a real account');
{
  const { db, call, signIn } = await world();
  const g = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false); signIn(g);
  const id = g.body.user.id;
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('11111111-1111-4111-8111-111111111111', ?, 'telegram', '@mine', 'x')").run(id);
  const reg = await call(registerApi.onRequestPost, '/api/auth/register', 'POST', { email: 'real@example.com', password: 'a-long-password-1', birthDate: '1990-01-01', name: 'Real', timezone: 'Europe/Kyiv' });
  check('a guest filling the sign-up form gets a real account (201)', reg.status === 201 && reg.body.user.id === id && reg.body.user.email === 'real@example.com');
  const u = db.prepare('SELECT email, password_hash, name, timezone FROM users WHERE id = ?').get(id);
  check('it is the same row: real address, a password, the chosen name and time zone', u.email === 'real@example.com' && !!u.password_hash && u.name === 'Real' && u.timezone === 'Europe/Kyiv');
  check('what the guest made stays (the channel)', db.prepare('SELECT COUNT(*) n FROM channels WHERE user_id = ?').get(id).n === 1);
  check('the Guest plan is gone: the account starts like any new one', db.prepare("SELECT COUNT(*) n FROM subscriptions WHERE user_id = ? AND plan = 'guest'").get(id).n === 0);
  check('and no longer counts as a guest', (await call(meApi.onRequestGet, '/api/auth/me')).body.guest === null);
  check('only one account exists', db.prepare('SELECT COUNT(*) n FROM users').get().n === 1);
}
{
  const { db, call, signIn } = await world();
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('x1', 'taken@example.com', 'h')").run();
  const g = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false); signIn(g);
  const reg = await call(registerApi.onRequestPost, '/api/auth/register', 'POST', { email: 'taken@example.com', password: 'a-long-password-1', birthDate: '1990-01-01' });
  check('an address that already exists is refused (409) and the guest stays a guest', reg.status === 409 && lib.isGuestEmail(db.prepare('SELECT email FROM users WHERE id = ?').get(g.body.user.id).email));
  const ok = await lib.claimGuest({ DB: { prepare: (s) => ({ bind: (...a) => ({ run: async () => { const r = db.prepare(s).run(...a); return { meta: { changes: Number(r.changes) } }; } }) }) } }, 'x1', { email: 'new@example.com', passwordHash: 'h', name: null, timezone: 'UTC' });
  check('a real account can never be "claimed" as a guest', ok.ok === false && ok.reason === 'gone');
}

console.log('\nBecoming a real account, with the e-mailed code');
{
  const { db, env, call, signIn } = await world();
  env.RESEND_API_KEY = 're_test'; env.EMAIL_FROM = 'Vane <hello@vaneapp.dev>';
  let sent = '';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (String(url).includes('resend')) { sent += String(init?.body ?? ''); return new Response('{"id":"1"}', { status: 200 }); } return realFetch(url, init); };
  try {
    const g = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false); signIn(g);
    const id = g.body.user.id;
    const reg = await call(registerApi.onRequestPost, '/api/auth/register', 'POST', { email: 'code@example.com', password: 'a-long-password-1', birthDate: '1990-01-01', name: 'Coder' });
    const code = /\b(\d{6})\b/.exec(sent)?.[1];
    check('with e-mail codes on, the sign-up waits for the code (202) and nothing changes yet', reg.status === 202 && !!code && lib.isGuestEmail(db.prepare('SELECT email FROM users WHERE id = ?').get(id).email));
    const ver = await call(verifyApi.onRequestPost, '/api/auth/verify', 'POST', { email: 'code@example.com', code, purpose: 'signup' }, false);
    check('entering the code turns the guest account into the real one (same id)', ver.status === 201 && ver.body.user.id === id && db.prepare('SELECT email FROM users WHERE id = ?').get(id).email === 'code@example.com' && db.prepare('SELECT COUNT(*) n FROM users').get().n === 1);
    check('and the Guest plan is gone', db.prepare("SELECT COUNT(*) n FROM subscriptions WHERE user_id = ? AND plan = 'guest'").get(id).n === 0);
  } finally { globalThis.fetch = realFetch; }
}

console.log('\nThe end of a guest');
{
  const { db, env, call, signIn } = await world();
  const g = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false); signIn(g);
  const id = g.body.user.id;
  db.prepare("UPDATE subscriptions SET current_period_end = ? WHERE user_id = ?").run(NOW - 86400, id);
  const me = await call(meApi.onRequestGet, '/api/auth/me');
  check('after the days are over the page is told it has lapsed, and nothing is locked', me.body.guest.lapsed === true && me.body.guest.locked.length === 0);
  check('a guest ended a day ago is kept (two weeks of grace)', (await lib.purgeGuests(env, NOW)) === 0 && db.prepare('SELECT COUNT(*) n FROM users').get().n === 1);
  db.prepare("UPDATE subscriptions SET current_period_end = ? WHERE user_id = ?").run(NOW - 15 * 86400, id);
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('real', 'real@example.com', 'h')").run();
  db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES ('real', 'pro', 'active', ?, 'manual')").run(NOW - 40 * 86400);
  check('two weeks later the guest is deleted with its data, a real account is never touched', (await lib.purgeGuests(env, NOW)) === 1 && db.prepare('SELECT COUNT(*) n FROM users').get().n === 1 && db.prepare("SELECT id FROM users").get().id === 'real');
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('g2', 'guest-g2@guest.vaneapp.dev', NULL)").run();
  db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES ('g2', 'guest', 'active', NULL, 'manual')").run();
  check('a guest with no end date (set by hand) is never deleted', (await lib.purgeGuests(env, NOW + 400 * 86400)) === 0);
}

console.log('\nThe modules a guest may not use');
{
  const { db, env, call, signIn } = await world();
  const g = await call(guestApi.onRequestPost, '/api/auth/guest', 'POST', {}, false); signIn(g);
  const req = (path) => new Request(`https://vaneapp.dev${path}`, { headers: { cookie: /vane_session=[^;]+/.exec(g.set)[0] } });
  const blocked = await lib.guestModuleBlock(env, req('/api/ai'), 'ai');
  check('a locked module answers a guest with 403 guest_locked', blocked && blocked.status === 403 && (await blocked.json()).code === 'guest_locked');
  check('a module that is not locked carries on', (await lib.guestModuleBlock(env, req('/api/posts'), 'queue')) === null);
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('real', 'real@example.com', 'h')").run();
  const real = await session.createSession(env, new Request('https://vaneapp.dev/'), 'real');
  check('a real account is never held back by the guest list', (await lib.guestModuleBlock(env, new Request('https://vaneapp.dev/api/ai', { headers: { cookie: `vane_session=${real}` } }), 'ai')) === null);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
