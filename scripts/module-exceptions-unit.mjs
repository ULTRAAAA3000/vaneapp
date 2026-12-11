#!/usr/bin/env node
/**
 * Exceptions to the module switches (admin → Modules → Exceptions): an account the admin adds by e-mail is not affected when a module is off,
 * so the module can be tried before it opens. Checks the list (add by e-mail, remove, delete with the account), the admin endpoint, the gate
 * in the middleware (session, API key, wrong or revoked key, cross-origin), the pages, the public list, and that a database without the
 * table behaves exactly as before.   Real code, real schema.sql (in-memory SQLite).   npm run test:unit
 * (The RSS cron has its own check in feeds-unit.mjs.)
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
  `export * as exc from '${root}/functions/api/lib/moduleexceptions.ts';`,
  `export * as modules from '${root}/functions/api/lib/modules.ts';`,
  `export * as pub from '${root}/functions/api/modules.ts';`,
  `export * as adm from '${root}/functions/api/admin/modules.ts';`,
  `export * as mw from '${root}/functions/_middleware.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as keys from '${root}/functions/api/lib/apikeys.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { exc, modules, pub, adm, mw, session, keys, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const ADMIN_TOKEN = 'A'.repeat(43);
const sha256 = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');

/** A fresh database from schema.sql with two accounts (tester@ and other@), an admin session, and a key for each account. */
async function world() {
  settings.invalidateSettings();
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  db.exec(`INSERT INTO settings (key, value) VALUES ('modules_on', '"cowork,creator,agents,inbox"')`);   // the Cowork and Creator previews are closed by default; these tests are about the ordinary switches (scripts/cowork-preview-unit.mjs covers it)
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  const env = {
    ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: 'pbkdf2-sha256$1$aa$bb',
    ASSETS: { fetch: async () => new Response('FEED PAGE', { status: 200 }) },
    DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } },
  };
  db.exec(`INSERT INTO users (id, email, name) VALUES ('u1', 'Tester@Example.com', 'Tess Ter'), ('u2', 'other@example.com', NULL)`);
  db.prepare('INSERT INTO admin_sessions (id, expires_at) VALUES (?, ?)').run(await sha256(ADMIN_TOKEN), Math.floor(Date.now() / 1000) + 3600);
  const cookie = {};
  for (const u of ['u1', 'u2']) cookie[u] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), u)}`;
  const key = {};
  for (const u of ['u1', 'u2']) {
    const k = await keys.generateApiKey('post', 'test');
    db.prepare(`INSERT INTO api_keys (id, user_id, name, scope, mode, key_hash, hint) VALUES (?, ?, 'k', 'post', 'test', ?, ?)`).run(`key-${u}`, u, k.hash, k.hint);
    key[u] = k.secret;
  }
  return { db, env, cookie, key };
}

const adminReq = (path, method = 'GET', body, extra = {}) => new Request(`https://vaneapp.dev${path}`, {
  method, headers: { cookie: `vane_admin=${ADMIN_TOKEN}`, 'content-type': 'application/json', ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

console.log('\nThe list');
{
  const { db, env } = await world();
  check('nobody is on the list by default', (await exc.moduleExceptions(env)).length === 0 && !(await exc.isModuleExempt(env, 'u1')));

  const bad = await exc.addModuleException(env, 'not an email');
  check('something that is not an e-mail is refused (400)', !bad.ok && bad.status === 400);
  const none = await exc.addModuleException(env, 'nobody@example.com');
  check('an e-mail without an account is refused (404): the person has to sign up first', !none.ok && none.status === 404 && /sign up/i.test(none.error));

  const t0 = 1_800_000_000;
  const a = await exc.addModuleException(env, '  TESTER@example.COM ', t0);
  check('the e-mail is found whatever its case and spaces', a.ok && a.added && a.exception.userId === 'u1');
  check('it comes back as the account has it, with the name', a.ok && a.exception.email === 'Tester@Example.com' && a.exception.name === 'Tess Ter' && a.exception.addedAt === t0);
  check('the account is on the list', await exc.isModuleExempt(env, 'u1'));
  check('another account is not', !(await exc.isModuleExempt(env, 'u2')));

  const again = await exc.addModuleException(env, 'tester@example.com', t0 + 99);
  check('adding the same account again changes nothing', again.ok && !again.added && again.exception.addedAt === t0 && db.prepare('SELECT COUNT(*) n FROM module_exceptions').get().n === 1);

  await exc.addModuleException(env, 'other@example.com', t0 + 10);
  const list = await exc.moduleExceptions(env);
  check('the list has both, the newest first, with e-mails', list.length === 2 && list[0].email === 'other@example.com' && list[1].email === 'Tester@Example.com');

  check('removing takes the account off', (await exc.removeModuleException(env, 'u2')) === true && !(await exc.isModuleExempt(env, 'u2')) && (await exc.moduleExceptions(env)).length === 1);
  check('removing someone who is not there says so', (await exc.removeModuleException(env, 'u2')) === false && (await exc.removeModuleException(env, 'ghost')) === false);

  db.prepare(`DELETE FROM users WHERE id = 'u1'`).run();
  check('deleting the account deletes the exception', (await exc.moduleExceptions(env)).length === 0 && db.prepare('SELECT COUNT(*) n FROM module_exceptions').get().n === 0);
}

console.log('\nThe admin endpoint');
{
  const { db, env } = await world();
  const call = async (fn, req) => { const r = await fn({ request: req, env }); let b = null; try { b = await r.json(); } catch { /* */ } return { status: r.status, body: b }; };
  const audit = () => db.prepare('SELECT action, target FROM admin_audit ORDER BY id').all();

  check('without an admin session: 401, nothing is shown', (await call(adm.onRequestGet, new Request('https://vaneapp.dev/api/admin/modules'))).status === 401);
  check('adding without an admin session: 401', (await call(adm.onRequestPost, new Request('https://vaneapp.dev/api/admin/modules', { method: 'POST', body: '{"email":"other@example.com"}' }))).status === 401 && !(await exc.isModuleExempt(env, 'u2')));

  const first = await call(adm.onRequestGet, adminReq('/api/admin/modules'));
  check('the list of modules now comes with the exceptions (none yet)', first.status === 200 && first.body.modules.length === modules.MODULES.length && Array.isArray(first.body.exceptions) && first.body.exceptions.length === 0);

  const add = await call(adm.onRequestPost, adminReq('/api/admin/modules', 'POST', { email: ' tester@example.com ' }));
  check('POST adds the account by its e-mail', add.status === 200 && add.body.ok && add.body.added === true && add.body.exception.userId === 'u1' && (await exc.isModuleExempt(env, 'u1')));
  check('and it is in the next list', (await call(adm.onRequestGet, adminReq('/api/admin/modules'))).body.exceptions.map((e) => e.email).join() === 'Tester@Example.com');
  check('the audit log says who was let in', audit().some((a) => a.action === 'module.except' && a.target === 'Tester@Example.com'));
  const dup = await call(adm.onRequestPost, adminReq('/api/admin/modules', 'POST', { email: 'TESTER@EXAMPLE.COM' }));
  check('again: still ok, "added" is false and it is not logged twice', dup.status === 200 && dup.body.added === false && audit().filter((a) => a.action === 'module.except').length === 1);

  check('no e-mail in the body: 400', (await call(adm.onRequestPost, adminReq('/api/admin/modules', 'POST', {}))).status === 400 && (await call(adm.onRequestPost, adminReq('/api/admin/modules', 'POST', { email: 5 }))).status === 400);
  check('a wrong e-mail: 400', (await call(adm.onRequestPost, adminReq('/api/admin/modules', 'POST', { email: 'nope' }))).status === 400);
  const ghost = await call(adm.onRequestPost, adminReq('/api/admin/modules', 'POST', { email: 'ghost@example.com' }));
  check('an account that does not exist: 404 with a sentence for the admin', ghost.status === 404 && /no account/i.test(ghost.body.error));
  check('a request from another site is refused', (await call(adm.onRequestPost, adminReq('/api/admin/modules', 'POST', { email: 'other@example.com' }, { origin: 'https://evil.example' }))).status === 403 && !(await exc.isModuleExempt(env, 'u2')));

  check('DELETE without an account id: 400', (await call(adm.onRequestDelete, adminReq('/api/admin/modules', 'DELETE'))).status === 400);
  check('DELETE of an account that is not on the list: 404', (await call(adm.onRequestDelete, adminReq('/api/admin/modules?userId=u2', 'DELETE'))).status === 404);
  check('DELETE without an admin session: 401 and the account stays', (await call(adm.onRequestDelete, new Request('https://vaneapp.dev/api/admin/modules?userId=u1', { method: 'DELETE' }))).status === 401 && (await exc.isModuleExempt(env, 'u1')));
  const del = await call(adm.onRequestDelete, adminReq('/api/admin/modules?userId=u1', 'DELETE'));
  check('DELETE takes the account off, and logs it', del.status === 200 && !(await exc.isModuleExempt(env, 'u1')) && audit().some((a) => a.action === 'module.unexcept' && a.target === 'Tester@Example.com'));

  const put = await call(adm.onRequestPut, adminReq('/api/admin/modules', 'PUT', { id: 'ai', enabled: false }));
  check('the switch itself (PUT) works as before', put.status === 200 && (await modules.disabledModules(env)).join() === 'ai');
  check('other methods are told what is allowed', (await adm.onRequest({ request: new Request('https://vaneapp.dev/api/admin/modules', { method: 'PATCH' }), env })).headers.get('allow') === 'GET, PUT, POST, DELETE');
  check('the admin is the only way in: the endpoint is an admin path', /^\/(admin(-hash)?(\.html)?|api\/admin(\/.*)?)$/.test('/api/admin/modules'));
}

console.log('\nThe API gate');
{
  const { env, cookie, key, db } = await world();
  const ctx = (path, { method = 'GET', headers = {}, host = 'localhost' } = {}) => ({
    request: new Request(`https://${host}${path}`, { method, headers: { 'cf-connecting-ip': '203.0.113.7', ...headers } }),
    env, waitUntil() {}, next: async () => new Response(JSON.stringify({ ok: true, reached: true }), { headers: { 'content-type': 'application/json' } }),
    params: {}, data: {}, functionPath: path,
  });
  const hit = async (path, opts) => { const r = await mw.onRequest(ctx(path, opts)); let b = null; try { b = await r.clone().json(); } catch { /* */ } return { status: r.status, body: b, res: r }; };
  const reached = (r) => r.body?.reached === true;
  const blocked = (r) => r.status === 503 && r.body?.code === 'module_disabled';

  await modules.setModule(env, 'ai', false);
  await modules.setModule(env, 'studio', false);
  await exc.addModuleException(env, 'tester@example.com');

  check('off, nobody signed in: blocked as before', blocked(await hit('/api/ai/generate')));
  check('off, an account that is not on the list: blocked', blocked(await hit('/api/ai/generate', { headers: { cookie: cookie.u2 } })));
  check('off, the account on the list (signed in): the request goes through', reached(await hit('/api/ai/generate', { headers: { cookie: cookie.u1 } })));
  check('...for every module that is off, not one', reached(await hit('/api/video/upload', { headers: { cookie: cookie.u1 } })));
  check('a wrong or made-up session is no exception', blocked(await hit('/api/ai/generate', { headers: { cookie: 'vane_session=' + 'x'.repeat(40) } })));
  check('the exception does not follow a request from another site (POST with a foreign Origin)', blocked(await hit('/api/ai/generate', { method: 'POST', headers: { cookie: cookie.u1, origin: 'https://evil.example' } })));
  check('...and a POST from the site itself is let through', reached(await hit('/api/ai/generate', { method: 'POST', headers: { cookie: cookie.u1, origin: 'https://localhost' } })));

  check('an API key of the account on the list: through (the video API)', reached(await hit('/api/v1/video/jobs', { headers: { authorization: `Bearer ${key.u1}` } })));
  check('the key of another account: blocked', blocked(await hit('/api/v1/video/jobs', { headers: { authorization: `Bearer ${key.u2}` } })));
  check('a made-up key: blocked', blocked(await hit('/api/v1/video/jobs', { headers: { authorization: 'Bearer cpost_live_' + 'Z'.repeat(24) } })));
  check('some other bearer text: blocked', blocked(await hit('/api/ai/generate', { headers: { authorization: 'Bearer not-a-key' } })));
  db.prepare(`UPDATE api_keys SET revoked_at = unixepoch() WHERE id = 'key-u1'`).run();
  check('a revoked key of that account: blocked', blocked(await hit('/api/v1/video/jobs', { headers: { authorization: `Bearer ${key.u1}` } })));

  check('modules that are on are untouched for everybody', reached(await hit('/api/library/assets')) && reached(await hit('/api/library/assets', { headers: { cookie: cookie.u1 } })));
  check('the answer for the blocked still names the module', (await hit('/api/ai/generate')).body.module === 'ai');

  await exc.removeModuleException(env, 'u1');
  check('taken off the list: blocked again at once', blocked(await hit('/api/ai/generate', { headers: { cookie: cookie.u1 } })));
  await exc.addModuleException(env, 'tester@example.com');
  await modules.setModule(env, 'ai', true);
  check('the module on again: nobody needs the exception, nothing changes for them', reached(await hit('/api/ai/generate', { headers: { cookie: cookie.u2 } })) && reached(await hit('/api/ai/generate')));
}

console.log('\nThe pages');
{
  const { env, cookie } = await world();
  const page = async (path, headers = {}) => {
    let nextCalled = false;
    const r = await mw.onRequest({ request: new Request(`https://feed.vaneapp.dev${path}`, { headers: { 'cf-connecting-ip': '203.0.113.7', ...headers } }), env, waitUntil() {}, next: async () => { nextCalled = true; return new Response('NEXT'); }, params: {}, data: {}, functionPath: path });
    return { status: r.status, text: await r.text(), nextCalled };
  };
  await modules.setModule(env, 'profile', false);
  await exc.addModuleException(env, 'tester@example.com');
  const anon = await page('/');
  check('feed site, Public profile off: a visitor gets "not available right now"', anon.status === 404 && /not available right now/i.test(anon.text));
  check('...so does an account that is not on the list', (await page('/', { cookie: cookie.u2 })).status === 404);
  const mine = await page('/', { cookie: cookie.u1 });
  check('...the account on the list gets the feed page', mine.status === 200 && mine.text === 'FEED PAGE');
  check('a tag page and an author page too', (await page('/tag/news', { cookie: cookie.u1 })).text === 'FEED PAGE' && (await page('/author/some_one', { cookie: cookie.u1 })).text === 'FEED PAGE' && (await page('/tag/news')).status === 404);

  const prof = async (headers = {}) => { let nextCalled = false; const r = await mw.onRequest({ request: new Request('https://vaneapp.dev/@nobody', { headers }), env, waitUntil() {}, next: async () => { nextCalled = true; return new Response('NEXT'); }, params: {}, data: {}, functionPath: '/@nobody' }); return { nextCalled, status: r.status }; };
  check('a profile page /@handle: off for a visitor, it falls through (not served)', (await prof()).nextCalled === true);
  check('...served for the account on the list (the page itself answers)', (await prof({ cookie: cookie.u1 })).nextCalled === false);
  await modules.setModule(env, 'profile', true);
  check('Public profile on: served for everybody', (await prof()).nextCalled === false && (await page('/')).text === 'FEED PAGE');
}

console.log('\nThe public list (/api/modules)');
{
  const { env, cookie } = await world();
  const list = async (headers = {}) => { const r = await pub.onRequestGet({ env, request: new Request('https://vaneapp.dev/api/modules', { headers }) }); return { body: await r.json(), cache: r.headers.get('cache-control') ?? '', vary: r.headers.get('vary') ?? '' }; };
  await modules.setModule(env, 'ai', false);
  await modules.setModule(env, 'feeds', false);
  await exc.addModuleException(env, 'tester@example.com');
  const anon = await list();
  check('a visitor: the modules that are off, shared answer for a few seconds', anon.body.off.join() === 'ai,feeds' && /max-age=15/.test(anon.cache));
  const other = await list({ cookie: cookie.u2 });
  check('a signed-in account that is not on the list: the same', other.body.off.join() === 'ai,feeds' && /max-age=15/.test(other.cache));
  const mine = await list({ cookie: cookie.u1 });
  check('the account on the list: nothing is off for it', mine.body.ok && mine.body.off.length === 0 && mine.body.beta.length === 0);
  check('...and that answer is its own, never cached or shared', /no-store/.test(mine.cache) && /private/.test(mine.cache) && /cookie/i.test(mine.vary));
  await exc.removeModuleException(env, 'u1');
  check('taken off the list: it sees the switches again', (await list({ cookie: cookie.u1 })).body.off.join() === 'ai,feeds');
  await exc.addModuleException(env, 'tester@example.com');
  await modules.setModule(env, 'ai', true);
  await modules.setModule(env, 'feeds', true);
  const quiet = await list({ cookie: cookie.u1 });
  check('nothing off at all: the normal shared answer for everybody', quiet.body.off.length === 0 && /max-age=15/.test(quiet.cache));
}

console.log('\nA database without the table (before the migration)');
{
  const { db, env, cookie } = await world();
  db.exec('DROP TABLE module_exceptions');
  const e = console.error; console.error = () => {};
  try {
    await modules.setModule(env, 'ai', false);
    check('the list is empty, nothing throws', (await exc.moduleExceptions(env)).length === 0 && (await exc.isModuleExempt(env, 'u1')) === false);
    const add = await exc.addModuleException(env, 'tester@example.com');
    check('adding says what to run (409)', !add.ok && add.status === 409 && /db:migrate:module-exceptions/.test(add.error));
    check('removing is a quiet no', (await exc.removeModuleException(env, 'u1')) === false);
    const r = await mw.onRequest({ request: new Request('https://localhost/api/ai/generate', { headers: { cookie: cookie.u1, 'cf-connecting-ip': '203.0.113.7' } }), env, waitUntil() {}, next: async () => new Response('{}'), params: {}, data: {}, functionPath: '/api/ai/generate' });
    check('a module that is off stays off: 503, not a crash', r.status === 503);
    const pubRes = await pub.onRequestGet({ env, request: new Request('https://vaneapp.dev/api/modules', { headers: { cookie: cookie.u1 } }) });
    check('the public list still answers', pubRes.status === 200 && (await pubRes.json()).off.join() === 'ai');
    const g = await adm.onRequestGet({ env, request: adminReq('/api/admin/modules') });
    check('the admin page still loads, with no exceptions', g.status === 200 && (await g.json()).exceptions.length === 0);
  } finally { console.error = e; }
}

console.log('\nOne closed preview for one account (module_grants)');
{
  const { db, env, cookie } = await world();
  db.exec(`UPDATE settings SET value = '""' WHERE key = 'modules_on'`); settings.invalidateSettings();   // every preview closed
  const gate = async (c) => (await mw.onRequest({ request: new Request('https://vaneapp.dev/api/inbox', { headers: { cookie: c } }), env, waitUntil() {}, next: async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }), params: {}, data: {}, functionPath: '/api/inbox' })).status;
  check('closed Inbox answers 503 for an account without access', (await gate(cookie.u1)) === 503);
  await exc.setGrant(env, 'u1', 'inbox', true);
  check('granted: Inbox opens for that account', (await gate(cookie.u1)) === 200);
  check('…and only Inbox: Agents stays closed for it', (await exc.modulesOffFor(env, 'u1', ['inbox', 'agents'])).join() === 'agents');
  check('…and only that account', (await gate(cookie.u2)) === 503);
  await exc.setGrant(env, 'u1', 'inbox', true);
  check('granting twice keeps one row', db.prepare('SELECT COUNT(*) AS n FROM module_grants').get().n === 1);
  await exc.setGrant(env, 'u1', 'inbox', false);
  check('taken back: closed again', (await gate(cookie.u1)) === 503);
  db.exec('DROP TABLE module_grants');
  check('no table yet: no grants, no error', (await exc.grantsOf(env, 'u1')).length === 0);
  await exc.setGrant(env, 'u1', 'inbox', true);
  check('the first grant creates the table', (await exc.grantsOf(env, 'u1')).join() === 'inbox');
}

console.log('\nThe admin page');
{
  const js = readFileSync('public/assets/admin.js', 'utf8');
  check('the Modules tab has the Exceptions card with an e-mail field', /Exceptions \(/.test(js) && /id="modExEmail"/.test(js) && /mod-except-add/.test(js));
  check('each account can be removed', /mod-except-del/.test(js) && /DELETE', '\/api\/admin\/modules\?userId=/.test(js));
  check('the field adds on Enter too', /e\.target\.id === 'modExEmail'/.test(js));
  check('it adds through the admin endpoint', /call\('POST', '\/api\/admin\/modules', \{ email: exMail \}\)/.test(js));
  check('schema.sql and the migration create the same table', /CREATE TABLE IF NOT EXISTS module_exceptions/.test(readFileSync('schema.sql', 'utf8')) && /CREATE TABLE IF NOT EXISTS module_exceptions/.test(readFileSync('migrations/0020-module-exceptions.sql', 'utf8')));
  check('the npm script for the migration exists', /"db:migrate:module-exceptions"/.test(readFileSync('package.json', 'utf8')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
