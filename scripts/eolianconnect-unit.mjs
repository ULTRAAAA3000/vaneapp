#!/usr/bin/env node
/**
 * Eolian connect: consent (state + redirect allow-list), one-time code, key made at exchange, reconnect replaces the old key.
 * REAL handlers on an in-memory copy of schema.sql.   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const out = join(dir, 'm.mjs');
await build({
  stdin: { contents: "export { onRequestGet as consentGet, onRequestPost as consentPost } from './functions/api/connect/eolian.ts'; export { onRequestPost as exchange } from './functions/api/connect/eolian-exchange.ts'; export { eolianRedirectOk } from './functions/api/lib/eolianconnect.ts'; export { signJWT } from './functions/api/lib/auth.ts'; export { requireApiKey, parseApiKey } from './functions/api/lib/apikeys.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
});
const m = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const db = new DatabaseSync(':memory:');
db.exec(readFileSync('schema.sql', 'utf8'));
db.exec(`INSERT INTO users (id, email, timezone) VALUES ('u1', 'one@example.com', 'UTC'), ('u2', 'two@example.com', 'UTC')`);
const wrap = (sql) => { const make = (args) => ({
  bind: (...a) => make(a),
  async first() { return db.prepare(sql).get(...args) ?? null; },
  async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...args) }; },
  _exec() { return db.prepare(sql).run(...args); },
}); return make([]); };
const env = { MODERATION_OFF: '1', JWT_SECRET: 'j'.repeat(40), ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: wrap, async batch(list) { db.exec('BEGIN'); try { for (const s of list) s._exec(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return []; } } };

const quiet = console.error; console.error = () => {};
const REDIRECT = 'https://dash.eolian.app/dashboard/extensions/vane/callback';
const STATE = 'abcdefghijklmnop1234';
const jwt = async (sub) => m.signJWT({ sub, exp: Math.floor(Date.now() / 1000) + 600 }, env.JWT_SECRET);
const post = async (fn, user, body, ip = '203.0.113.1') => {
  const headers = { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(user ? { authorization: `Bearer ${await jwt(user)}` } : {}) };
  const res = await fn({ request: new Request('https://vaneapp.dev/api/connect/x', { method: 'POST', headers, body: JSON.stringify(body) }), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json() };
};

console.log('\nRedirect allow-list');
check('Eolian dash callback is accepted', m.eolianRedirectOk(env, REDIRECT));
check('main origin callback is accepted', m.eolianRedirectOk(env, 'https://eolian.app/dashboard/extensions/vane/callback'));
check('another host is refused', !m.eolianRedirectOk(env, 'https://evil.example/dashboard/extensions/vane/callback'));
check('a look-alike host is refused', !m.eolianRedirectOk(env, 'https://eolian.app.evil.example/dashboard/extensions/vane/callback'));
check('another path is refused', !m.eolianRedirectOk(env, 'https://dash.eolian.app/steal'));
check('a query string is refused', !m.eolianRedirectOk(env, REDIRECT + '?x=1'));
check('plain http is refused except on localhost', !m.eolianRedirectOk(env, REDIRECT.replace('https', 'http')) && m.eolianRedirectOk(env, 'http://localhost:4321/dashboard/extensions/vane/callback'));
check('the host list can be set', m.eolianRedirectOk({ EOLIAN_CONNECT_HOSTS: 'staging.example.com' }, 'https://staging.example.com/dashboard/extensions/vane/callback'));

console.log('\nConsent');
{
  const noAuth = await post(m.consentPost, null, { redirect_uri: REDIRECT, state: STATE });
  check('needs a signed-in person', noAuth.status === 401);
  const badUri = await post(m.consentPost, 'u1', { redirect_uri: 'https://evil.example/x', state: STATE });
  check('refuses a foreign redirect_uri', badUri.status === 400);
  const badState = await post(m.consentPost, 'u1', { redirect_uri: REDIRECT, state: 'x' });
  check('refuses a missing or short state', badState.status === 400);
  const ok = await post(m.consentPost, 'u1', { redirect_uri: REDIRECT, state: STATE });
  const target = ok.status === 200 ? new URL(ok.body.redirect) : null;
  check('Allow answers with a redirect back to Eolian carrying code and state', target && target.origin + target.pathname === REDIRECT && target.searchParams.get('state') === STATE && /^vane_ec_/.test(target.searchParams.get('code')));
  const code = target.searchParams.get('code');
  check('no API key exists yet', db.prepare(`SELECT COUNT(*) n FROM api_keys WHERE name = 'Eolian'`).get().n === 0);
  check('the code is stored only as a hash', db.prepare(`SELECT COUNT(*) n FROM eolian_connect_codes WHERE code_hash = ?`).get(code).n === 0);

  console.log('\nExchange');
  const wrongUri = await post(m.exchange, null, { code, redirect_uri: 'https://dash.eolian.app/dashboard/extensions/vane/callback2' });
  check('a different redirect_uri does not work', wrongUri.status === 400);
  const junk = await post(m.exchange, null, { code: 'nope', redirect_uri: REDIRECT });
  check('a made-up code does not work', junk.status === 400);
  const got = await post(m.exchange, null, { code, redirect_uri: REDIRECT });
  check('the code gives a cpost key named Eolian', got.status === 200 && /^cpost_(live|test)_/.test(got.body.key) && got.body.name === 'Eolian', JSON.stringify(got.body));
  check('the key mode follows the plan (live with API access, otherwise test)', got.body.key.startsWith(`cpost_${got.body.mode}_`));
  const row = db.prepare(`SELECT user_id, integration, key_hash FROM api_keys WHERE name = 'Eolian' AND revoked_at IS NULL`).get();
  check('the key belongs to the person who pressed Allow and is marked eolian', row?.user_id === 'u1' && row.integration === 'eolian');
  check('the secret itself is not stored', row && row.key_hash !== got.body.key);
  const again = await post(m.exchange, null, { code, redirect_uri: REDIRECT });
  check('the code works only once', again.status === 400);
  const me = await m.requireApiKey(new Request('https://vaneapp.dev/api/v1/me', { headers: { authorization: `Bearer ${got.body.key}`, 'cf-connecting-ip': '203.0.113.2' } }), env, 'post');
  check('the key authenticates on the public API', me.ok === true && me.userId === 'u1', JSON.stringify(me).slice(0, 120));

  console.log('\nReconnect');
  const second = await post(m.consentPost, 'u1', { redirect_uri: REDIRECT, state: STATE });
  const got2 = await post(m.exchange, null, { code: new URL(second.body.redirect).searchParams.get('code'), redirect_uri: REDIRECT });
  const active = db.prepare(`SELECT COUNT(*) n FROM api_keys WHERE user_id = 'u1' AND name = 'Eolian' AND revoked_at IS NULL`).get().n;
  check('reconnecting replaces the old key: one active Eolian key', got2.status === 200 && active === 1 && got2.body.key !== got.body.key);
  const old = await m.requireApiKey(new Request('https://vaneapp.dev/api/v1/me', { headers: { authorization: `Bearer ${got.body.key}`, 'cf-connecting-ip': '203.0.113.2' } }), env, 'post');
  check('the old key stops working', old.ok === false);
  db.prepare(`UPDATE eolian_connect_codes SET expires_at = 1`).run();
  const third = await post(m.consentPost, 'u2', { redirect_uri: REDIRECT, state: STATE });
  db.prepare(`UPDATE eolian_connect_codes SET expires_at = 1 WHERE user_id = 'u2'`).run();
  const expired = await post(m.exchange, null, { code: new URL(third.body.redirect).searchParams.get('code'), redirect_uri: REDIRECT });
  check('an expired code does not work', expired.status === 400);
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:', failed.join('; ')); process.exit(1); }
