#!/usr/bin/env node
/**
 * Extra API posts for ONE account (/admin → Users → API posts): added to the plan's own API posts, on top of whatever plan the account has,
 * live API access even where the plan has none, an optional end date, taken away by 0 or empty; the admin API (checks, Activity row, detail),
 * the numbers in the usage summary, a database without the table, and the migration.   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as plans from '${root}/functions/api/lib/plans.ts';`,
  `export * as extra from '${root}/functions/api/lib/apiextra.ts';`,
  `export * as usage from '${root}/functions/api/lib/usage.ts';`,
  `export * as admin from '${root}/functions/api/admin/users.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { plans, extra, usage, admin } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extraInfo = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extraInfo}`); } };
const read = (f) => readFileSync(f, 'utf8');
const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;
const TOKEN = 'a'.repeat(43);   // the shape of a real admin session token
const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222';

function make({ withTable = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!withTable) db.exec('DROP TABLE user_api_extra');
  for (const [id, plan] of [[U1, 'pro'], [U2, 'free']]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${id.slice(0, 2)}@example.com`);
    if (plan !== 'free') db.prepare(`INSERT INTO subscriptions (user_id, plan, status, provider) VALUES (?, ?, 'active', 'manual')`).run(id, plan);
  }
  db.prepare("INSERT INTO admin_sessions (id, expires_at) VALUES (?, ?)").run(createHash('sha256').update(TOKEN).digest('hex'), NOW + 3600);
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD_HASH: 'x'.repeat(20), DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.all()); return o; } } };
  return { db, env };
}
async function post(env, body) {
  const req = new Request('https://vaneapp.dev/api/admin/users', { method: 'POST', headers: { cookie: `vane_admin=${TOKEN}`, 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
  const res = await admin.onRequestPost({ request: req, env, params: {}, waitUntil() {} });
  return { status: res.status, data: await res.json() };
}
async function detail(env, id) {
  const req = new Request(`https://vaneapp.dev/api/admin/users?id=${id}`, { headers: { cookie: `vane_admin=${TOKEN}` } });
  return (await admin.onRequestGet({ request: req, env, params: {}, waitUntil() {} })).json();
}
const give = async (env, id, posts, more = {}) => { const r = await post(env, { action: 'api_extra', userId: id, posts, ...more }); if (process.env.DBG) console.log('   give →', r.status, JSON.stringify(r.data).slice(0, 160)); return r; };
const subOf = (env, id) => usage.loadSubscription(env, id, NOW);

console.log('\nThe limits');
{
  const { env } = make();
  const pro = await subOf(env, U1), free = await subOf(env, U2);
  check('before any extra: Pro has no API (1000 dashboard posts), the Free Trial has 30 in total', plans.limitsFor(pro).api === 0 && plans.apiAllowed(pro) === false && plans.limitsFor(free).shared === 30);
  await give(env, U1, 250); await give(env, U2, 20);
  const pro2 = await subOf(env, U1), free2 = await subOf(env, U2);
  check('Pro with +250: 250 API posts, the dashboard\'s 1000 untouched, and live keys are allowed', plans.limitsFor(pro2).api === 250 && plans.limitsFor(pro2).ui === 1000 && plans.apiAllowed(pro2) === true && pro2.apiExtra === 250);
  check('the Free Trial with +20: the one total of dashboard and API grows from 30 to 50', plans.limitsFor(free2).shared === 50 && plans.limitsFor(free2).api === 20);
  const s = await usage.usageSummary(env, U1, pro2, NOW);
  check('the usage summary shows the new limit and says how much of it is the extra', s.api.limit === 250 && s.plan.apiExtra === 250 && s.apiAccess === true);
  const s0 = await usage.usageSummary(env, U1, { ...pro2, apiExtra: 0 }, NOW);
  check('and without it nothing is added', s0.api.limit === 0 && s0.plan.apiExtra === 0 && s0.apiAccess === false);
}
{
  const { env } = make();
  const devApi = plans.resolveSubscription({ plan: 'api', api_addon: 0, status: 'active', current_period_end: null, overage_enabled: 0 }, NOW);
  check('a plan that already has API posts: the extra is added to them (Developer API 180 + 100)', plans.limitsFor({ ...devApi, apiExtra: 100 }).api === 280);
  const addon = plans.resolveSubscription({ plan: 'pro', api_addon: 1, status: 'active', current_period_end: null, overage_enabled: 0 }, NOW);
  check('and to the add-on of Pro too', plans.limitsFor({ ...addon, apiExtra: 100 }).api === plans.limitsFor(addon).api + 100);
}

{
  const bare = { plan: 'free', apiAddon: false, overageEnabled: false, overageCapMicro: 0, status: 'active', currentPeriodEnd: null, lapsed: false };   // no apiExtra field at all
  check('a subscription built by hand without the field still has the plan\'s own numbers (no NaN)', plans.limitsFor(bare).shared === 30 && plans.limitsFor(bare).api === 0 && plans.apiAllowed(bare) === true);
}

console.log('\nThe gate that counts posts');
{
  const { env } = make();
  const none = await usage.reserveApiPost(env, U1, await subOf(env, U1), NOW, 1);
  check('Pro without the API: refused, as before', none.ok === false && none.code === 'api_not_in_plan');
  await give(env, U1, 3);
  const sub = await subOf(env, U1);
  const r = [];
  for (let i = 0; i < 4; i++) r.push(await usage.reserveApiPost(env, U1, sub, NOW, 1));
  check('with +3 three posts go through', r.slice(0, 3).every((x) => x.ok === true && x.overage === false));
  check('and the fourth is over the quota (nothing is charged: overage is off)', r[3].ok === false && r[3].code === 'quota_exceeded', JSON.stringify(r[3]));
  await give(env, U1, 10);
  check('raising the extra lets more through straight away', (await usage.reserveApiPost(env, U1, await subOf(env, U1), NOW, 1)).ok === true);
  await give(env, U1, 0);
  const gone = await usage.reserveApiPost(env, U1, await subOf(env, U1), NOW, 1);
  check('taking it away closes the API again', gone.ok === false && gone.code === 'api_not_in_plan');
}

console.log('\nThe end date');
{
  const { env, db } = make();
  await give(env, U1, 100, { days: 7 });
  const row = db.prepare('SELECT until_at FROM user_api_extra').get();
  check('"for 7 days" ends 7 days from now', Math.abs(row.until_at - (NOW + 7 * DAY)) < 5);
  check('until then it counts', (await subOf(env, U1)).apiExtra === 100);
  db.prepare('UPDATE user_api_extra SET until_at = ?').run(NOW - 10);
  check('after the date it counts no more, and the API closes again', (await subOf(env, U1)).apiExtra === 0 && plans.apiAllowed(await subOf(env, U1)) === false);
  const d = await detail(env, U1);
  check('the admin still sees it, marked as ended', d.apiExtra.posts === 100 && d.apiExtra.expired === true && d.apiExtra.active === false);
  await give(env, U1, 100);
  check('no days = no end date', db.prepare('SELECT until_at FROM user_api_extra').get().until_at === null && (await subOf(env, U1)).apiExtra === 100);
}

console.log('\nThe admin action');
{
  const { env, db } = make();
  const ok = await give(env, U1, 500, { days: 30, note: ' agreed with the customer ' });
  check('it answers with what is set and the new usage', ok.status === 200 && ok.data.apiExtra.posts === 500 && ok.data.apiExtra.active === true && ok.data.usage.api.limit === 500, JSON.stringify(ok.data).slice(0, 200));
  const d = await detail(env, U1);
  check('the user card carries it: the plan\'s own number beside the extra, and the note', d.apiExtra.planPosts === 0 && d.apiExtra.note === 'agreed with the customer' && d.plan.apiExtra === undefined && d.usage.plan.apiExtra === 500);
  const f = await detail(env, U2);
  check('the Free Trial card says its number is one total', f.apiExtra.shared === true && f.apiExtra.planPosts === 30);
  check('it is in the Activity log with who, how many and for how long', (() => { const a = db.prepare("SELECT action, target, detail FROM admin_audit WHERE action = 'user.api_extra'").get(); return !!a && a.target.startsWith('11') && /"posts":500/.test(a.detail) && /"days":30/.test(a.detail); })());
  await give(env, U1, 0);
  check('0 takes it away, and says so in Activity', db.prepare('SELECT COUNT(*) AS n FROM user_api_extra').get().n === 0 && db.prepare("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'user.api_extra_off'").get().n === 1);
  check('empty does the same', (await give(env, U1, 5), (await give(env, U1, '')).status === 200 && db.prepare('SELECT COUNT(*) AS n FROM user_api_extra').get().n === 0));
  for (const bad of [{ posts: -1 }, { posts: 1.5 }, { posts: 'lots' }, { posts: 1_000_001 }, { posts: 5, days: 0 }, { posts: 5, days: 3651 }, { posts: 5, days: 1.5 }]) {
    const r = await give(env, U1, bad.posts, bad.days !== undefined ? { days: bad.days } : {});
    check(`${JSON.stringify(bad)} is refused (400)`, r.status === 400, String(r.status));
  }
  check('an unknown account: 404', (await give(env, '33333333-3333-4333-8333-333333333333', 5)).status === 404);
  check('a bad id: 400', (await post(env, { action: 'api_extra', userId: 'nope', posts: 5 })).status === 400);
  const noAdmin = await admin.onRequestPost({ request: new Request('https://vaneapp.dev/api/admin/users', { method: 'POST', body: '{}' }), env, params: {}, waitUntil() {} });
  check('without the admin session: refused', noAdmin.status === 401);
  check('the extra goes away with the account', (await give(env, U2, 5), db.prepare('DELETE FROM users WHERE id = ?').run(U2), db.prepare('SELECT COUNT(*) AS n FROM user_api_extra WHERE user_id = ?').get(U2).n === 0));
}

console.log('\nA database without the table');
{
  const { env } = make({ withTable: false });
  check('limits are the plan\'s own and nothing breaks', (await subOf(env, U1)).apiExtra === 0 && (await usage.usageSummary(env, U1, await subOf(env, U1), NOW)).api.limit === 0);
  const r = await give(env, U1, 5);
  check('setting one says which command to run', r.status === 503 && /db:migrate:api-extra/.test(r.data.error), JSON.stringify(r.data));
  check('the user card still opens', (await detail(env, U1)).ok === true);
}

console.log('\nThe migration and the screen');
{
  const mig = read('migrations/0016-api-extra.sql');
  const fresh = new DatabaseSync(':memory:'); fresh.exec('PRAGMA foreign_keys = ON'); fresh.exec(read('schema.sql'));
  let twice = true; try { fresh.exec(mig); fresh.exec(mig); } catch { twice = false; }
  check('0016 runs on top of the current schema, twice', twice);
  const old = new DatabaseSync(':memory:'); old.exec('CREATE TABLE users (id TEXT PRIMARY KEY)');
  let alone = true; try { old.exec(mig); } catch { alone = false; }
  const cols = (d) => d.prepare('PRAGMA table_info(user_api_extra)').all().map((c) => c.name).join();
  check('and alone, making the same table as schema.sql', alone && cols(old) === cols(fresh));
  check('the check script and the npm script know it', /user_api_extra/.test(read('scripts/db-check.sql')) && /db:migrate:api-extra.*0016-api-extra\.sql/.test(read('package.json')));
  const js = read('public/assets/admin.js');
  check('the user card has the form: posts, days and a note, saved through the api_extra action', /id="apiXForm"/.test(js) && /field\('xPosts', 'Extra API posts per month'/.test(js) && /field\('xFor', 'For \(days\)'/.test(js) && /action: 'api_extra'/.test(js));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
