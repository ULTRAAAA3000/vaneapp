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

console.log('\nEarly Bird for Beta testers');
{
  const { env, db } = make();
  const pro = await catalog.getPlan(env, 'pro');
  check('the price math: 20% off $11.99 is $9.59, off $0 stays $0, never below 1 cent, 0% changes nothing',
    billing.earlyBirdCents(1199, 20) === 959 && billing.earlyBirdCents(0, 20) === 0 && billing.earlyBirdCents(1, 90) === 1 && billing.earlyBirdCents(1199, 0) === 1199);
  const plain = billing.quote(pro, 'month');
  const cheap = billing.quote(pro, 'month', 20);
  check('quote: the same for everybody without a discount', plain.ok && plain.amountCents === pro.priceCents);
  check('quote: a Beta tester pays the Early Bird price', cheap.ok && cheap.amountCents === billing.earlyBirdCents(pro.priceCents, 20));
  const yearly = billing.quote(pro, 'year', 20);
  check('quote: the yearly price is reduced too', !yearly.ok || yearly.amountCents === billing.earlyBirdCents(pro.yearlyPriceCents ?? pro.priceCents, 20));

  user(db, 'x1'); user(db, 'x2'); user(db, 'x3');
  await set(env, 'beta_mode', true);
  await beta.grantBetaOnSignup(env, 'x1');
  const st = await beta.earlyBirdOf(env, 'x1');
  check('registering during Beta makes the account a Beta tester', st.active && st.source === 'signup' && st.since > 0);
  check('its discount is the admin percentage (default 20)', (await beta.earlyBirdPercent(env, 'x1')) === 20);
  await set(env, 'beta_discount_percent', 35);
  check('changing the percentage applies to every holder', (await beta.earlyBirdPercent(env, 'x1')) === 35);
  check('an account that did not register in Beta has no discount', (await beta.earlyBirdPercent(env, 'x2')) === 0);

  await beta.setEarlyBird(env, 'x1', false, 'admin');
  check('the admin can switch it off for one account', (await beta.earlyBirdPercent(env, 'x1')) === 0 && !(await beta.earlyBirdOf(env, 'x1')).active);
  check('the record stays, so it is clear it was switched off', (await beta.earlyBirdOf(env, 'x1')).since > 0);
  await beta.setEarlyBird(env, 'x1', true, 'admin');
  check('and on again', (await beta.earlyBirdPercent(env, 'x1')) === 35 && (await beta.earlyBirdOf(env, 'x1')).source === 'admin');
  await beta.setEarlyBird(env, 'x2', true, 'admin');
  check('or given by hand to an account that never registered in Beta', (await beta.earlyBirdPercent(env, 'x2')) === 35);

  await set(env, 'beta_earlybird', false);
  await beta.grantBetaOnSignup(env, 'x3');
  check('with the Early Bird setting off, new sign-ups get no status', !(await beta.earlyBirdOf(env, 'x3')).active);
  check('and the ones who already have it keep it', (await beta.earlyBirdPercent(env, 'x1')) === 35);
  await set(env, 'beta_mode', false);
  check('with Beta mode off, nobody new gets anything', (await beta.grantBetaOnSignup(env, 'x2')) === false);
}

console.log('\nThe offer on the sign-up form');
{
  const { env, db } = make();
  check('Beta mode off: no offer', (await beta.betaOffer(env)) === null);
  await set(env, 'beta_mode', true);
  await set(env, 'beta_days', 60);
  await set(env, 'beta_discount_percent', 25);
  const o = await beta.betaOffer(env);
  check('on: the free days and the percentage', o?.days === 60 && o?.percent === 25);
  await set(env, 'beta_earlybird', false);
  check('without the Early Bird setting: days only', (await beta.betaOffer(env))?.percent === 0 && (await beta.betaOffer(env))?.days === 60);
  db.prepare(`UPDATE plans SET is_active = 0 WHERE id = 'beta'`).run();
  check('with the Beta plan switched off and no discount: no offer at all', (await beta.betaOffer(env)) === null);
  await set(env, 'beta_earlybird', true);
  check('discount only: the percentage and no free days', (await beta.betaOffer(env))?.days === 0 && (await beta.betaOffer(env))?.percent === 25);
  const list = await (await pub.onRequestGet({ env, request: new Request('https://vaneapp.dev/api/plans') })).json();
  check('the public price list carries the offer', list.beta === true && list.betaOffer?.percent === 25);
  await set(env, 'beta_mode', false);
  check('and drops it when Beta mode is off', (await (await pub.onRequestGet({ env, request: new Request('https://vaneapp.dev/api/plans') })).json()).betaOffer === null);
}

console.log('\nA database without the beta_testers table');
{
  const { env, db } = make();
  user(db, 'y1');
  await set(env, 'beta_mode', true);
  db.prepare(`DROP TABLE beta_testers`).run();
  check('nobody has a discount and nothing throws', (await beta.earlyBirdPercent(env, 'y1')) === 0);
  check('sign-up still gives the Beta plan', (await beta.grantBetaOnSignup(env, 'y1')) === true);
}

console.log('\nEarly Bird in the pages');
{
  const read = (f) => readFileSync(f, 'utf8');
  check('the sign-up form carries the Beta offer, shown only on the register tab', read('public/login.html').includes('id="betaPromo"') && /betaOffer/.test(read('public/assets/auth.js')) && /reg && betaOffer/.test(read('public/assets/auth.js')));
  check('the admin Beta tab has the Early Bird switch and percentage, and a per-person switch in Users', /beta-early-toggle/.test(read('public/assets/admin.js')) && /beta-pct-input/.test(read('public/assets/admin.js')) && /action: 'earlybird'/.test(read('public/assets/admin.js')));
  check('the checkout names the Early Bird price', /earlyBirdPercent/.test(read('public/assets/checkout.js')));
  check('the dashboard tells a Beta tester the discount', /keep the Early Bird price for life/.test(read('public/assets/dashboard.js')));
  check('the admin API has the per-person action', /b\.action === 'earlybird'/.test(read('functions/api/admin/users.ts')));
  check('the order records the discount in its note', /Early Bird -\$\{earlyBird\}%/.test(read('functions/api/billing/checkout.ts')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
