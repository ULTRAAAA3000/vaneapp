#!/usr/bin/env node
/**
 * Beta mode (admin → Beta): the seeded plan, the grant (at sign-up and by hand), the length, the lock list, who the locks bind, the closed
 * checkout, and that every pay button and the dashboard carry the new texts.   npm run test:unit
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
  `export * as beta from '${root}/functions/api/lib/beta.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
  `export * as catalog from '${root}/functions/api/lib/catalog.ts';`,
  `export * as billing from '${root}/functions/api/lib/billing.ts';`,
  `export * as plans from '${root}/functions/api/lib/plans.ts';`,
  `export * as usage from '${root}/functions/api/lib/usage.ts';`,
  `export * as pub from '${root}/functions/api/plans.ts';`,
  `export * as modulesApi from '${root}/functions/api/modules.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { beta, settings, catalog, billing, plans, usage, pub, modulesApi } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

function make() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  return { db, env: { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } } } };
}
const user = (db, id) => db.prepare(`INSERT INTO users (id, email) VALUES (?1, ?2)`).run(id, `${id}@example.com`);
const set = async (env, key, value) => { await env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(key, JSON.stringify(value)).run(); settings.invalidateSettings(); };
const NOW = 1_800_000_000;
const DAY = 86400;

console.log('\nThe plan');
{
  const { env } = make();
  const p = await catalog.getPlan(env, 'beta');
  check('schema.sql seeds a Beta plan', !!p && p.kind === 'plan' && p.isActive);
  check('it starts as Pro with API access on', p?.limits?.postsPerMonth === 1000 && p?.limits?.aiCredits === 30 && p?.limits?.apiAccess === 1 && p?.limits?.apiPostsPerMonth === 180);
  check('it is free, off the price list, and can never be bought', p?.priceCents === 0 && p?.isPublic === false && !billing.isBuyable(p));
  check('it keeps its own storage limit', plans.STORAGE_PLAN_IDS.includes('beta'));
  const list = await (await pub.onRequestGet({ env, request: new Request('https://vaneapp.dev/api/plans') })).json();
  check('the public price list does not show it', !list.plans.some((x) => x.id === 'beta'));
  check('and says Beta mode is off', list.beta === false);
}

console.log('\nThe lock list');
{
  const f = beta.betaFeatures();
  const keys = f.map((x) => x.key);
  check('keys are unique', new Set(keys).size === keys.length);
  check('modules, integrations and networks can all be locked', keys.includes('module:ai') && keys.includes('integration:make') && keys.includes('integration:api') && keys.includes('network:telegram'));
  check('every feature has a name and a group', f.every((x) => x.name && x.group && x.about));
  check('garbage is dropped, the rest comes back in the admin order', beta.parseLocked(' integration:make, nonsense ,module:ai,,network:telegram').join() === ['module:ai', 'integration:make', 'network:telegram'].sort((a, b) => keys.indexOf(a) - keys.indexOf(b)).join());
  check('empty means nothing is locked', beta.parseLocked('').length === 0);
}

console.log('\nThe length');
check('30 days from the first second', beta.daysLeft(NOW + 30 * DAY, NOW) === 30);
check('the last partial day still says 1', beta.daysLeft(NOW + 100, NOW) === 1);
check('never below 0', beta.daysLeft(NOW - 5 * DAY, NOW) === 0);
check('no end date → null', beta.daysLeft(null, NOW) === null);

console.log('\nThe grant');
{
  const { env, db } = make();
  user(db, 'u1');
  check('a grant creates the Beta subscription for the days asked', (await beta.grantBeta(env, 'u1', 60, NOW)) === true);
  const row = db.prepare(`SELECT plan, status, current_period_end e, provider FROM subscriptions WHERE user_id = 'u1'`).get();
  check('plan beta, active, ending in 60 days, given by hand', row.plan === 'beta' && row.status === 'active' && row.e === NOW + 60 * DAY && row.provider === 'manual');
  check('a second grant never overwrites a plan the account already has', (await beta.grantBeta(env, 'u1', 5, NOW)) === false && db.prepare(`SELECT current_period_end e FROM subscriptions WHERE user_id = 'u1'`).get().e === NOW + 60 * DAY);

  const sub = await usage.loadSubscription(env, 'u1', NOW + DAY);
  check('while it runs, the account is on the Beta plan with its limits', sub.plan === 'beta' && !sub.lapsed && beta.isBetaSub(sub));
  const ended = await usage.loadSubscription(env, 'u1', NOW + 61 * DAY);
  check('when it ends the account is back on the Free Trial', !beta.isBetaSub(ended));

  db.prepare(`UPDATE plans SET is_active = 0 WHERE id = 'beta'`).run();
  user(db, 'u2');
  check('a switched-off Beta plan cannot be given', (await beta.grantBeta(env, 'u2', 30, NOW)) === false);
}

console.log('\nAt sign-up');
{
  const { env, db } = make();
  user(db, 'a');
  check('Beta mode off: a new account gets nothing', (await beta.grantBetaOnSignup(env, 'a')) === false && !db.prepare(`SELECT 1 FROM subscriptions WHERE user_id = 'a'`).get());
  await set(env, 'beta_mode', true);
  await set(env, 'beta_days', 90);
  user(db, 'b');
  const t0 = Math.floor(Date.now() / 1000);
  check('Beta mode on: a new account starts on Beta', (await beta.grantBetaOnSignup(env, 'b')) === true);
  const row = db.prepare(`SELECT plan, current_period_end e FROM subscriptions WHERE user_id = 'b'`).get();
  check('for the number of days set in the admin (90)', row.plan === 'beta' && row.e >= t0 + 90 * DAY && row.e <= t0 + 90 * DAY + 60);
  db.prepare(`DROP TABLE subscriptions`).run();
  check('a failure never breaks sign-up', (await beta.grantBetaOnSignup(env, 'b')) === false);
}

console.log('\nWho the locks bind');
{
  const { env, db } = make();
  user(db, 'beta1'); user(db, 'pro1'); user(db, 'free1');
  await beta.grantBeta(env, 'beta1', 30);
  db.prepare(`INSERT INTO subscriptions (user_id, plan, api_addon, status, current_period_end, overage_enabled, provider, created_at, updated_at) VALUES ('pro1', 'pro', 0, 'active', NULL, 0, 'manual', 1, 1)`).run();
  check('nothing locked: nobody is blocked', (await beta.betaBlock(env, 'beta1', 'integration:make')) === null);
  await set(env, 'beta_off', 'integration:make,network:telegram,module:ai');
  const res = await beta.betaBlock(env, 'beta1', 'integration:make');
  check('a locked integration refuses a Beta account with 403 not_in_beta', res?.status === 403 && (await res.json()).code === 'not_in_beta');
  check('a locked network refuses it too', (await beta.betaNetworkBlock(env, 'beta1', 'telegram'))?.status === 403);
  check('what is not locked still works for it', (await beta.betaBlock(env, 'beta1', 'integration:zapier')) === null && (await beta.betaNetworkBlock(env, 'beta1', 'bluesky')) === null);
  check('a Pro account is never touched', (await beta.betaBlock(env, 'pro1', 'integration:make')) === null && (await beta.betaNetworkBlock(env, 'pro1', 'telegram')) === null);
  check('neither is an account with no plan', (await beta.betaBlock(env, 'free1', 'integration:make')) === null);
  const info = await beta.betaInfoFor(env, 'beta1');
  check('the account page gets: on Beta, its end and the locks', info.active && info.locked.includes('module:ai') && info.locked.includes('network:telegram') && info.endsAt > 0);
  check('other accounts get an inactive Beta', (await beta.betaInfoFor(env, 'pro1')).active === false && (await beta.betaInfoFor(env, 'pro1')).locked.length === 0);
}

console.log('\nModules for a signed-in Beta account');
{
  const { env } = make();
  const anon = await modulesApi.onRequestGet({ env, request: new Request('https://vaneapp.dev/api/modules') });
  const body = await anon.json();
  check('anonymous visitors get the shared list, cached', body.ok && Array.isArray(body.off) && Array.isArray(body.beta) && body.beta.length === 0 && /public/.test(anon.headers.get('Cache-Control') || ''));
}

console.log('\nPay buttons and pages');
{
  const { env } = make();
  const call = async (beta) => { await set(env, 'beta_mode', beta); return (await pub.onRequestGet({ env, request: new Request('https://vaneapp.dev/api/plans') })).json(); };
  const on = await call(true);
  check('Beta mode on: /api/plans says beta and nothing is buyable', on.beta === true && on.plans.every((p) => p.buyable === false));
  check('Beta mode on: the checkout is closed', (await billing.publicInBeta(env)) === true);
  const read = (f) => readFileSync(f, 'utf8');
  for (const f of ['public/assets/plan-card.js', 'public/assets/pricing.js', 'public/assets/estimate.js', 'public/assets/checkout.js', 'public/assets/ai.js', 'public/index.html']) check(`${f} says "Public in Beta"`, read(f).includes('Public in Beta'));
  check('the dashboard shows the Beta banner with the days left', read('public/app.html').includes('id="betaBanner"') && /renderBetaBanner/.test(read('public/assets/dashboard.js')) && /days left|' days' : ' day'/.test(read('public/assets/dashboard.js')));
  check('the admin has a Beta tab with the switch, the length and the locks', /\['beta', 'Beta'\]/.test(read('public/assets/admin.js')) && /beta-toggle/.test(read('public/assets/admin.js')) && /beta-lock/.test(read('public/assets/admin.js')) && /beta-days/.test(read('public/assets/admin.js')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
