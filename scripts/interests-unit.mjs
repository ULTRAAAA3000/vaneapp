#!/usr/bin/env node
/**
 * Interests: the question after sign-up ("What are you interested in?"): the fixed topic list, the 1-to-3 rule, "skip", the routes
 * GET/PUT /api/interests, the numbers the admin sees and the admin's "Reset interests". On the REAL code and the REAL schema.sql (in-memory SQLite).
 *   npm run test:unit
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
  `export * as interests from '${root}/functions/api/lib/interests.ts';`,
  `export * as api from '${root}/functions/api/interests.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as admin from '${root}/functions/api/admin/users.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { interests, api, session, admin } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

function make({ withTable = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!withTable) db.exec('DROP TABLE user_interests');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  db.exec(`INSERT INTO users (id, email) VALUES ('u1', 'a@example.com'), ('u2', 'b@example.com'), ('u3', 'c@example.com')`);
  return { db, env };
}

async function call(env, handler, { method = 'PUT', body, user = 'u1' } = {}) {
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), user);
  const req = new Request('https://vaneapp.dev/api/interests', {
    method,
    headers: { 'content-type': 'application/json', cookie: `vane_session=${t}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}
const get = (env, user = 'u1') => call(env, api.onRequestGet, { method: 'GET', user });
const put = (env, body, user = 'u1') => call(env, api.onRequestPut, { body, user });

console.log('\nThe topic list and its rules');
{
  check('there are 3 topics to pick at most', interests.MAX_TOPICS === 3);
  check('every topic has an id and a label, ids are unique', new Set(interests.TOPICS.map((t) => t.id)).size === interests.TOPICS.length && interests.TOPICS.every((t) => /^[a-z]+$/.test(t.id) && t.label.length > 2));
  const ok = interests.cleanTopics(['tech', 'music', 'tech']);
  check('a repeated topic counts once', ok.ok && ok.topics.join() === 'tech,music');
  check('1 topic is fine', interests.cleanTopics(['games']).ok);
  check('nothing chosen is refused (skip is its own action)', !interests.cleanTopics([]).ok);
  check('4 topics are refused', !interests.cleanTopics(['tech', 'music', 'games', 'food']).ok);
  check('an unknown topic is refused', !interests.cleanTopics(['tech', 'nonsense']).ok);
  check('not a list is refused', !interests.cleanTopics('tech').ok && !interests.cleanTopics(undefined).ok);
  check('a stored value with unknown ids and too many entries is cleaned when read', interests.parseTopics('["tech","x","music","games","food"]').join() === 'tech,music,games');
  check('a broken stored value reads as no topics', interests.parseTopics('not json').length === 0 && interests.parseTopics(null).length === 0);
}

console.log('\nAnswer, skip, change your mind');
{
  const { env } = make();
  const s0 = await interests.getInterests(env, 'u1');
  check('a new person has not been asked yet', s0.asked === false && s0.topics.length === 0);

  await interests.saveInterests(env, 'u1', ['tech', 'music']);
  const s1 = await interests.getInterests(env, 'u1');
  check('after answering: asked, not skipped, the topics are kept in order', s1.asked && !s1.skipped && s1.topics.join() === 'tech,music');

  await interests.skipInterests(env, 'u1');
  const s2 = await interests.getInterests(env, 'u1');
  check('skipping later does not wipe an earlier answer', s2.asked && !s2.skipped && s2.topics.join() === 'tech,music');

  await interests.skipInterests(env, 'u2');
  const s3 = await interests.getInterests(env, 'u2');
  check('skip: asked, skipped, no topics', s3.asked && s3.skipped && s3.topics.length === 0);

  await interests.saveInterests(env, 'u2', ['food']);
  const s4 = await interests.getInterests(env, 'u2');
  check('answering after a skip replaces it', s4.asked && !s4.skipped && s4.topics.join() === 'food');
}

console.log('\nBefore the migration is applied');
{
  const { env } = make({ withTable: false });
  const s = await interests.getInterests(env, 'u1');
  check('the missing table counts as asked, so nobody is sent to /welcome in a loop', s.asked === true);
  const r = await put(env, { topics: ['tech'] });
  check('saving says what to run', r.status === 503 && /db:migrate:authors/.test(r.data.error), JSON.stringify(r));
}

console.log('\nRoutes: GET/PUT /api/interests');
{
  const { env } = make();
  const unauth = await api.onRequestGet({ request: new Request('https://vaneapp.dev/api/interests'), env, params: {}, waitUntil() {} });
  check('signed out: 401', unauth.status === 401);

  const g0 = await get(env);
  check('GET before answering: not asked, the whole list and the limit', g0.status === 200 && g0.data.asked === false && g0.data.options.length === interests.TOPICS.length && g0.data.max === 3, JSON.stringify(g0.data).slice(0, 200));

  const bad = await put(env, { topics: ['tech', 'music', 'games', 'food'] });
  check('4 topics: 400', bad.status === 400);
  const unknown = await put(env, { topics: ['bogus'] });
  check('an unknown topic: 400', unknown.status === 400);
  const notObj = await call(env, api.onRequestPut, { body: [1, 2] });
  check('a body that is not an object: 400', notObj.status === 400);

  const good = await put(env, { topics: ['design', 'photo'] });
  check('PUT saves and answers with the new state', good.status === 200 && good.data.asked && good.data.topics.join() === 'design,photo', JSON.stringify(good.data));
  const g1 = await get(env);
  check('GET afterwards shows the answer', g1.data.asked === true && g1.data.topics.join() === 'design,photo');

  const skip = await put(env, { skip: true }, 'u2');
  check('PUT skip: asked, skipped', skip.status === 200 && skip.data.asked && skip.data.skipped);
  const other = await get(env, 'u3');
  check('another person is not affected', other.data.asked === false);

  const del = await call(env, api.onRequest, { method: 'DELETE' });
  check('any other method: 405', del.status === 405);
}

console.log('\nWhat the admin sees');
{
  const { env } = make();
  await interests.saveInterests(env, 'u1', ['tech', 'music']);
  await interests.saveInterests(env, 'u2', ['tech']);
  await interests.skipInterests(env, 'u3');
  const st = await interests.interestStats(env);
  check('accounts, answered and skipped are counted', st.users === 3 && st.asked === 3 && st.skipped === 1, JSON.stringify(st).slice(0, 160));
  check('topics are counted from answers only, most chosen first', st.topics[0].id === 'tech' && st.topics[0].count === 2 && st.topics.find((t) => t.id === 'music').count === 1);
  check('every topic is listed, even with 0', st.topics.length === interests.TOPICS.length);
}

console.log('\nReset by the admin (admin → Users → Reset interests)');
{
  const A = '11111111-1111-4111-8111-111111111111';
  const B = '22222222-2222-4222-8222-222222222222';
  const setup = (opts) => {
    const { db, env } = make(opts);
    db.exec(`INSERT INTO users (id, email) VALUES ('${A}', 'anna@example.com'), ('${B}', 'boris@example.com')`);
    const TOKEN = 'a'.repeat(43);
    db.prepare('INSERT INTO admin_sessions (id, expires_at) VALUES (?, ?)').run(createHash('sha256').update(TOKEN).digest('hex'), Math.floor(Date.now() / 1000) + 3600);
    const aenv = { ...env, ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD_HASH: 'x'.repeat(20) };
    const post = async (body, token = TOKEN) => {
      const req = new Request('https://vaneapp.dev/api/admin/users', { method: 'POST', headers: { cookie: `vane_admin=${token}`, 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
      const res = await admin.onRequestPost({ request: req, env: aenv, params: {}, waitUntil() {} });
      return { status: res.status, data: await res.json().catch(() => null) };
    };
    const detail = async (id) => (await (await admin.onRequestGet({ request: new Request(`https://vaneapp.dev/api/admin/users?id=${id}`, { headers: { cookie: `vane_admin=${TOKEN}` } }), env: aenv, params: {}, waitUntil() {} })).json()).interests;
    return { db, env, post, detail };
  };

  const { db, env, post, detail } = setup();
  check('a person who was never asked shows as not asked', (await detail(A)).asked === false);
  await interests.saveInterests(env, A, ['tech', 'music']);
  await interests.saveInterests(env, B, ['games']);
  const d1 = await detail(A);
  check('the admin sees the topics, with their names', d1.asked && !d1.skipped && d1.topics.map((t) => t.label).join() === 'Tech and IT,Music', JSON.stringify(d1));

  const r = await post({ action: 'reset_interests', userId: A });
  check('reset: ok, and it changed something', r.status === 200 && r.data.ok === true && r.data.changed === true, JSON.stringify(r));
  const d2 = await detail(A);
  check('afterwards the admin sees "not asked yet"', d2.asked === false && d2.topics.length === 0);
  const g = await get(env, A);
  check('the person is "not asked" again, so the dashboard sends them to the question', g.data.asked === false && g.data.topics.length === 0, JSON.stringify(g.data));
  check('another person is not touched', (await get(env, B)).data.topics.join() === 'games');
  const a1 = db.prepare("SELECT target, detail FROM admin_audit WHERE action = 'user.reset_interests'").all();
  check('Activity says who was reset and what they had', a1.length === 1 && a1[0].target === 'anna@example.com' && JSON.parse(a1[0].detail).topics.join() === 'tech,music', JSON.stringify(a1));

  const put2 = await put(env, { topics: ['food', 'travel'] }, A);
  check('they answer again and the new topics replace the old ones', put2.status === 200 && put2.data.topics.join() === 'food,travel');
  const st = await interests.interestStats(env);
  check('the admin numbers move them to the new categories', st.topics.find((t) => t.id === 'tech').count === 0 && st.topics.find((t) => t.id === 'food').count === 1 && st.topics.find((t) => t.id === 'travel').count === 1 && st.topics.find((t) => t.id === 'games').count === 1);

  const again = await post({ action: 'reset_interests', userId: B });
  const second = await post({ action: 'reset_interests', userId: B });
  check('resetting someone who is already not asked changes nothing and is not logged', again.data.changed === true && second.status === 200 && second.data.changed === false && db.prepare("SELECT COUNT(*) n FROM admin_audit WHERE action = 'user.reset_interests'").get().n === 2);

  await interests.skipInterests(env, B);
  const skipped = await detail(B);
  check('a skipped question is shown as skipped', skipped.asked && skipped.skipped && skipped.topics.length === 0);
  await post({ action: 'reset_interests', userId: B });
  check('a skipped question can be reset too: they are asked again', (await get(env, B)).data.asked === false && JSON.parse(db.prepare("SELECT detail FROM admin_audit WHERE action = 'user.reset_interests' ORDER BY id DESC LIMIT 1").get().detail).skipped === true);

  check('a bad user id: 400', (await post({ action: 'reset_interests', userId: 'nope' })).status === 400);
  check('an unknown user: 404', (await post({ action: 'reset_interests', userId: '33333333-3333-4333-8333-333333333333' })).status === 404);
  check('without the admin session: 401, nothing changes', (await post({ action: 'reset_interests', userId: A }, 'b'.repeat(43))).status === 401 && (await get(env, A)).data.asked === true);

  const off = setup({ withTable: false });
  const miss = await off.post({ action: 'reset_interests', userId: A });
  check('before the migration it says what to run', miss.status === 503 && /db:migrate:authors/.test(miss.data.error), JSON.stringify(miss));

  const js = read('public/assets/admin.js');
  check('the user card has the button, asks first, and posts the action', /data-act="reset-interests"/.test(js) && /a === 'reset-interests'\) confirmBox\(/.test(js) && /action: 'reset_interests'/.test(js));
}

console.log('\nWiring');
{
  check('the sign-in answer says whether the person was asked', /interests: \{ asked:/.test(read('functions/api/auth/me.ts')));
  check('the dashboard sends a person who was not asked to /welcome, keeping where they were', /interests\.asked === false/.test(read('public/assets/dashboard.js')) && /\/welcome\?next=/.test(read('public/assets/dashboard.js')));
  check('the welcome page has a pale Skip and keeps the choice to 3', /id="skip"/.test(read('public/welcome.html')) && /text-white\/20/.test(read('public/welcome.html')) && /max = r\.data\.max/.test(read('public/assets/welcome.js')));
  check('the welcome page only goes back to a path on this site', /\(\?!\\\/\)/.test(read('public/assets/welcome.js')));
  check('the welcome page is not indexed or cached', /\/welcome\n {2}Cache-Control: no-store\n {2}X-Robots-Tag: noindex, nofollow/.test(read('public/_headers')));
  check('the migration and the check know the tables', /user_interests/.test(read('migrations/0008-authors-hub.sql')) && /user_interests/.test(read('scripts/db-check.sql')) && /db:migrate:authors/.test(read('package.json')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.error('\nFAILED:\n - ' + failed.join('\n - ')); process.exit(1); }
