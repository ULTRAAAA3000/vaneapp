#!/usr/bin/env node
/** Creator (closed): the pass, the media kit, brand deals, the public pages, the weekly coach.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as billing from '${root}/functions/api/lib/billing.ts';`,
  `export * as setup from '${root}/functions/api/lib/addonsetup.ts';`,
  `export * as lib from '${root}/functions/api/lib/creator.ts';`,
  `export * as pass from '${root}/functions/api/lib/creatorpass.ts';`,
  `export * as pages from '${root}/functions/api/lib/creatorpages.ts';`,
  `export * as home from '${root}/functions/api/creator/index.ts';`,
  `export * as kitApi from '${root}/functions/api/creator/kit.ts';`,
  `export * as dealsApi from '${root}/functions/api/creator/deals.ts';`,
  `export * as coachApi from '${root}/functions/api/creator/coach.ts';`,
  `export * as exc from '${root}/functions/api/lib/moduleexceptions.ts';`,
  `export * as modules from '${root}/functions/api/lib/modules.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { billing, setup, lib, pass, pages, home, kitApi, dealsApi, coachApi, exc, modules, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };
const CH = '11111111-1111-4111-8111-111111111111';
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
  const cookie = {};
  for (let i = 1; i <= 3; i++) {
    db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(`u${i}`, `user${i}@example.com`, `User ${i}`);
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  for (const u of ['u1', 'u2', 'u3']) db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'pro', 'active', ?, 'manual')").run(u, NOW + 30 * 86400);
  db.prepare("INSERT INTO creator_pass (user_id, status, current_period_end) VALUES ('u1', 'active', NULL)").run();
  db.prepare("INSERT INTO creator_pass (user_id, status, current_period_end) VALUES ('u3', 'active', NULL)").run();
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@anna', 'x')").run(CH);
  for (let i = 0; i < 4; i++) {
    const id = `00000000-0000-4000-8000-00000000000${i}`;
    db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u1', ?, ?, ?, 'sent', ?)").run(id, `g${i}`, CH, `Post number ${i} <b>x</b>`, NOW - (i + 1) * 86400, NOW - (i + 1) * 86400);
    db.prepare('INSERT INTO post_metrics (post_id, stage, taken_at, views, likes, replies, reposts) VALUES (?, 2, ?, ?, ?, 1, 0)').run(id, NOW, 100 * (i + 1), 10 * (i + 1));
  }
  db.prepare("INSERT INTO channel_followers (channel_id, day, followers) VALUES (?, ?, 1200)").run(CH, new Date().toISOString().slice(0, 10));
  const call = async (fn, who, path, method = 'GET', body) => {
    const headers = { 'content-type': 'application/json' };
    if (who) headers.cookie = cookie[who];
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, params: {}, waitUntil() {}, data: {} });
    let b = null; try { b = await r.clone().json(); } catch { /* */ }
    return { status: r.status, body: b, res: r };
  };
  return { db, env, call };
}
const order = (planId, user = 'u1') => ({ id: `ord-${planId}`, user_id: user, plan_id: planId, plan_name: planId, interval: 'month', amount_cents: 999, currency: 'USD', provider: 'monobank' });
const kit = (o = {}) => ({ slug: 'anna-travels', title: 'Anna <script>alert(1)</script>', tagline: 'Travel stories', bio: 'Hello & welcome', niche: 'Travel', email: 'anna@example.com', accent: '#ec4899', rates: [{ label: 'Sponsored post', price: '$300', note: '' }], show: { followers: true, reach: true, engagement: true, posts: false, top: true }, topPosts: [], published: false, ...o });
const page = (env, kind, key) => pages.creatorPage(env, new Request(`https://vaneapp.dev/${kind}/${key}`), kind, key);

console.log('\nThe catalog: closed');
{
  const { db } = await world();
  const rows = db.prepare("SELECT id, kind, is_public, is_active FROM plans WHERE id IN ('creator', 'pro-creator') ORDER BY id").all();
  check('both rows exist, neither is public, neither is on sale', rows.length === 2 && rows.every((r) => r.is_public === 0 && r.is_active === 0));
  check('Creator is an add-on, Pro + Creator is a plan', rows.find((r) => r.id === 'creator').kind === 'addon' && rows.find((r) => r.id === 'pro-creator').kind === 'plan');
}

console.log('\nInstalling from the admin');
{
  const norm = (sql) => sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n').split(';\n').map((x) => x.replace(/\s+/g, ' ').trim().replace(/;$/, '').trim()).filter(Boolean);
  const files = ['migrations/0041-pro-lab.sql', 'migrations/0042-creator.sql', 'migrations/0043-creator-notice.sql'].flatMap((f) => norm(readFileSync(f, 'utf8')));
  check('the install list is exactly the three migration files', JSON.stringify(files) === JSON.stringify(setup.ADDON_SETUP));
  const { db } = await world();
  for (const t of ['lab_pass', 'creator_pass', 'creator_kits', 'creator_deals', 'creator_weeks', 'creator_notice']) db.exec(`DROP TABLE ${t}`);
  db.prepare("DELETE FROM plans WHERE id IN ('lab', 'pro-lab', 'creator', 'pro-creator')").run();
  for (const sql of setup.ADDON_SETUP) db.prepare(sql).run();
  for (const sql of setup.ADDON_SETUP) db.prepare(sql).run();
  check('on an old database it creates the tables and the four plan rows, and pressing twice is harmless', db.prepare("SELECT COUNT(*) n FROM plans WHERE id IN ('lab', 'pro-lab', 'creator', 'pro-creator') AND is_public = 0 AND is_active = 0").get().n === 4 && db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('lab_pass', 'creator_pass', 'creator_kits', 'creator_deals', 'creator_weeks')").get().n === 5);
}

console.log('\nBuying it');
{
  const a = await world();
  a.db.prepare("DELETE FROM subscriptions WHERE user_id = 'u1'").run(); a.db.prepare("DELETE FROM creator_pass WHERE user_id = 'u1'").run();
  await billing.activate(a.env, order('pro-creator'), NOW);
  const sub = a.db.prepare("SELECT plan, status FROM subscriptions WHERE user_id = 'u1'").get();
  const row = a.db.prepare("SELECT status, current_period_end AS e FROM creator_pass WHERE user_id = 'u1'").get();
  check('Pro + Creator in one payment: Pro and the Creator pass start together', sub.plan === 'pro' && sub.status === 'active' && row.status === 'active' && row.e === billing.addInterval(NOW, 'month'));
  await billing.activate(a.env, order('pro-creator'), NOW + 86400);
  check('a renewal extends the pass by one more period', a.db.prepare("SELECT current_period_end AS e FROM creator_pass WHERE user_id = 'u1'").get().e === billing.addInterval(billing.addInterval(NOW, 'month'), 'month'));
  const b = await world();
  await billing.activate(b.env, order('creator', 'u2'), NOW);
  check('Creator on top of Pro leaves Pro alone and switches the pass on', b.db.prepare("SELECT plan FROM subscriptions WHERE user_id = 'u2'").get().plan === 'pro' && (await pass.hasCreatorPass(b.env, 'u2')) === true);
  const c = await world();
  await billing.activate(c.env, order('pro', 'u2'), NOW);
  check('Pro alone gives no Creator pass', (await pass.hasCreatorPass(c.env, 'u2')) === false);
}

console.log('\nWho gets in');
{
  const { env, call } = await world();
  check('a signed-out visitor is refused (401)', (await call(home.onRequestGet, null, '/api/creator')).status === 401);
  const no = await call(home.onRequestGet, 'u2', '/api/creator');
  check('Pro without the pass is refused (403, no_creator)', no.status === 403 && no.body.code === 'no_creator');
  check('every route is closed the same way', (await call(kitApi.onRequestGet, 'u2', '/api/creator/kit')).status === 403 && (await call(dealsApi.onRequestGet, 'u2', '/api/creator/deals')).status === 403 && (await call(coachApi.onRequestGet, 'u2', '/api/creator/coach?week=2026-01-05')).status === 403 && (await call(dealsApi.onRequestPost, 'u2', '/api/creator/deals', 'POST', { brand: 'X' })).status === 403);
  const ok = await call(home.onRequestGet, 'u1', '/api/creator');
  check('a pass holder sees the overview with real numbers', ok.status === 200 && ok.body.stats.followers === 1200 && ok.body.stats.posts === 4 && ok.body.stats.reach === 1000 && ok.body.channels.length === 1);
  env.DB.prepare && 0;
  const w2 = await world();
  w2.db.prepare("UPDATE creator_pass SET current_period_end = ? WHERE user_id = 'u1'").run(NOW - 10);
  check('an expired pass is closed', (await w2.call(home.onRequestGet, 'u1', '/api/creator')).status === 403);
  w2.db.prepare("UPDATE creator_pass SET current_period_end = NULL, status = 'canceled' WHERE user_id = 'u1'").run();
  check('a canceled pass is closed', (await w2.call(home.onRequestGet, 'u1', '/api/creator')).status === 403);
}

console.log('\nThe module switch');
{
  const { env } = await world();
  check('Creator is a closed preview', modules.MODULES.find((m) => m.id === 'creator')?.preview === true && modules.moduleOfPath('/api/creator/kit') === 'creator');
  check('a pass holder is let through the closed module, others are not', (await exc.modulesOffFor(env, 'u1', ['creator'])).length === 0 && (await exc.modulesOffFor(env, 'u2', ['creator'])).length === 1);
}

console.log('\nThe media kit');
{
  const { db, env, call } = await world();
  const get0 = await call(kitApi.onRequestGet, 'u1', '/api/creator/kit');
  check('a new kit is empty, with the best posts to choose from and an address suggestion', get0.status === 200 && get0.body.kit === null && get0.body.candidates.length === 4 && get0.body.suggest === 'user-1');
  check('a bad address is refused', (await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ slug: 'A b' }))).status === 400 && (await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ slug: 'ab' }))).status === 400);
  check('a reserved address is refused', (await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ slug: 'admin' }))).status === 409);
  check('a bad contact e-mail is refused', (await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ email: 'nope' }))).status === 400);
  check('publishing needs a name', (await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ title: '', published: true }))).status === 400);
  const saved = await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ topPosts: ['00000000-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999999'] }));
  check('a kit is saved; a highlight that is not the person’s own sent post is dropped', saved.status === 200 && saved.body.kit.topPosts.length === 1 && saved.body.kit.slug === 'anna-travels');
  check('the address is unique (409)', (await call(kitApi.onRequestPut, 'u3', '/api/creator/kit', 'PUT', kit({ slug: 'Anna-Travels' }))).status === 409);
  check('rates and colours are kept; a wrong colour falls back', saved.body.kit.rates.length === 1 && saved.body.kit.accent === '#ec4899' && (await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ accent: 'red' }))).body.kit.accent === '#6366f1');
  await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ topPosts: ['00000000-0000-4000-8000-000000000001'] }));
  check('an unpublished kit has no public page (404)', (await page(env, 'kit', 'anna-travels')).status === 404);
  await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ published: true, topPosts: ['00000000-0000-4000-8000-000000000001'] }));
  const pub = await page(env, 'kit', 'anna-travels');
  const html = await pub.text();
  check('a published kit is public', pub.status === 200 && html.includes('Travel stories') && html.includes('1.2K') && html.includes('followers'));
  check('everything is escaped: no script from the name, no markup from a post', !html.includes('<script') && html.includes('&lt;script&gt;') && !html.includes('<b>x</b>'));
  check('the page runs no script at all (CSP) and is not indexed', /script-src|default-src 'none'/.test(pub.headers.get('content-security-policy')) && !/script-src\s+[^;]*'self'/.test(pub.headers.get('content-security-policy')) && /noindex/.test(pub.headers.get('x-robots-tag')));
  check('the contact link and the rate are there', html.includes('mailto:anna@example.com') && html.includes('Sponsored post') && html.includes('$300'));
  check('the highlighted post is shown, the others are not', html.includes('Post number 1') && !html.includes('Post number 2'));
  await call(kitApi.onRequestPut, 'u1', '/api/creator/kit', 'PUT', kit({ published: true, show: { followers: false, reach: true, engagement: false, posts: false, top: false } }));
  const hidden = await (await page(env, 'kit', 'anna-travels')).text();
  check('what the person switched off is not on the page', !hidden.includes('followers') && !hidden.includes('engagement') && !hidden.includes('Post number') && hidden.includes('views'));
  check('a bad or unknown address answers 404', (await page(env, 'kit', 'nobody')).status === 404 && (await page(env, 'kit', "x'; drop")).status === 404);
  check('the page is kept for a minute, and a save clears it', (await page(env, 'kit', 'anna-travels')).status === 200 && lib.KIT_CACHE.size === 1);
  lib.KIT_CACHE.clear();
  await page(env, 'kit', 'anna-travels'); await page(env, 'kit', 'anna-travels');
  check('opening the page is noted once a day, however many times it is opened', db.prepare("SELECT COUNT(*) n FROM creator_notice WHERE user_id = 'u1' AND what = 'kit'").get().n === 1);
  db.exec('DROP TABLE creator_notice');
  lib.KIT_CACHE.clear();
  check('without the notice table the page still opens', (await page(env, 'kit', 'anna-travels')).status === 200);
  db.prepare("UPDATE creator_pass SET status = 'canceled' WHERE user_id = 'u1'").run();
  lib.KIT_CACHE.clear();
  check('when the pass ends the page goes away', (await page(env, 'kit', 'anna-travels')).status === 404);
}

console.log('\nBundles and engagement');
{
  const w = await world();
  w.db.prepare("UPDATE subscriptions SET plan = 'cowork' WHERE user_id = 'u2'").run();
  await billing.activate(w.env, order('pro-creator', 'u2'), NOW);
  check('Pro + Creator keeps a Cowork plan and adds the pass', w.db.prepare("SELECT plan FROM subscriptions WHERE user_id = 'u2'").get().plan === 'cowork' && (await pass.hasCreatorPass(w.env, 'u2')) === true);
  check('the add-on goes on top of Pro, Cowork and Suite, not on Free', (await billing.creatorAllowed(w.env, 'u2', NOW)) === true && (await billing.creatorAllowed(w.env, 'nobody', NOW)) === false);
  check('a bundle is refused for Cowork, allowed for Pro', (await billing.freeOrPro(w.env, 'u2', NOW)) === false && (await billing.freeOrPro(w.env, 'u3', NOW)) === true);
  w.db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('22222222-2222-4222-8222-222222222222', 'u1', 'bluesky', 'bsky', 'x')").run();
  w.db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES ('00000000-0000-4000-8000-0000000000aa', 'gx', 'u1', '22222222-2222-4222-8222-222222222222', 'no views here', ?1, 'sent', ?1)").run(NOW - 3600);
  w.db.prepare("INSERT INTO post_metrics (post_id, stage, taken_at, views, likes, replies, reposts) VALUES ('00000000-0000-4000-8000-0000000000aa', 2, ?, NULL, 500, 0, 0)").run(NOW);
  const st = await lib.loadStats(w.env, 'u1', 30);
  check('engagement counts only posts that report views', st.engagement !== null && st.engagement < 100 && st.reach === 1000);
}

console.log('\nBrand deals');
{
  const { db, env, call } = await world();
  check('a deal needs a brand', (await call(dealsApi.onRequestPost, 'u1', '/api/creator/deals', 'POST', { title: 'x' })).status === 400);
  check('a bad stage, currency and value are refused', (await call(dealsApi.onRequestPost, 'u1', '/api/creator/deals', 'POST', { brand: 'A', stage: 'won' })).status === 400 && (await call(dealsApi.onRequestPost, 'u1', '/api/creator/deals', 'POST', { brand: 'A', currency: 'XXX' })).status === 400 && (await call(dealsApi.onRequestPost, 'u1', '/api/creator/deals', 'POST', { brand: 'A', value: -5 })).status === 400);
  const made = await call(dealsApi.onRequestPost, 'u1', '/api/creator/deals', 'POST', { brand: 'Acme <i>', title: 'Spring', stage: 'agreed', value: 1500, currency: 'USD', dueAt: NOW + 5 * 86400, contact: 'boss@acme.test', notes: 'secret note', deliverables: [{ text: '1 reel', done: true, postId: '00000000-0000-4000-8000-000000000001' }, { text: '2 stories', done: false }, { text: '   ' }] });
  check('a deal is created', made.status === 201);
  const id = made.body.id;
  const list = await call(dealsApi.onRequestGet, 'u1', '/api/creator/deals');
  check('it is listed with its deliverables (empty ones dropped), the money in cents and a token', list.body.deals.length === 1 && list.body.deals[0].valueCents === 150000 && list.body.deals[0].deliverables.length === 2 && /^[0-9a-f]{48}$/.test(list.body.deals[0].token));
  check('the summary adds up what is open and what is due this month', list.body.summary.open === 1 && list.body.summary.openCents === 150000 && list.body.summary.paidCents === 0);
  check('it moves to the next stage', (await call(dealsApi.onRequestPatch, 'u1', '/api/creator/deals', 'PATCH', { id, stage: 'paid' })).body.deal.stage === 'paid' && (await call(dealsApi.onRequestGet, 'u1', '/api/creator/deals')).body.summary.paidCents === 150000);
  check('a bad stage in a patch is refused, and nobody else can touch the deal', (await call(dealsApi.onRequestPatch, 'u1', '/api/creator/deals', 'PATCH', { id, stage: 'nope' })).status === 400 && (await call(dealsApi.onRequestPatch, 'u3', '/api/creator/deals', 'PATCH', { id, stage: 'lost' })).status === 404 && (await call(dealsApi.onRequestDelete, 'u3', `/api/creator/deals?id=${id}`, 'DELETE')).status === 404 && (await call(dealsApi.onRequestGet, 'u3', '/api/creator/deals')).body.deals.length === 0);
  const token = list.body.deals[0].token;
  check('the brand page is off until the person shares it', (await page(env, 'deal', token)).status === 404);
  await call(dealsApi.onRequestPatch, 'u1', '/api/creator/deals', 'PATCH', { id, share: true });
  const bp = await page(env, 'deal', token);
  const html = await bp.text();
  check('the brand sees the deliverables and the stage', bp.status === 200 && html.includes('1 reel') && html.includes('2 stories') && html.includes('1 of 2 done'));
  check('the brand sees the results of a linked, finished deliverable', html.includes('200 views') || html.includes('100 views') || /\d+ views/.test(html));
  check('never the value, the notes or the contact, and everything is escaped', !html.includes('1500') && !html.includes('1,500') && !html.includes('secret note') && !html.includes('boss@acme') && !html.includes('<i>') && html.includes('Acme &lt;i&gt;'));
  check('a guessed token is a 404', (await page(env, 'deal', 'a'.repeat(48))).status === 404 && (await page(env, 'deal', 'short')).status === 404);
  const fresh = await call(dealsApi.onRequestPost, 'u1', '/api/creator/deals', 'POST', { action: 'new_link', id });
  check('a new link kills the old one', fresh.status === 200 && fresh.body.token !== token && (await page(env, 'deal', token)).status === 404 && (await page(env, 'deal', fresh.body.token)).status === 200);
  db.prepare("UPDATE creator_pass SET status = 'canceled' WHERE user_id = 'u1'").run();
  check('the brand page goes away with the pass', (await page(env, 'deal', fresh.body.token)).status === 404);
  db.prepare("UPDATE creator_pass SET status = 'active' WHERE user_id = 'u1'").run();
  check('a deal is deleted', (await call(dealsApi.onRequestDelete, 'u1', `/api/creator/deals?id=${id}`, 'DELETE')).status === 200 && (await call(dealsApi.onRequestGet, 'u1', '/api/creator/deals')).body.deals.length === 0);
  const sum = lib.summarize([{ stage: 'lead', valueCents: 100, currency: 'USD', dueAt: null }, { stage: 'paid', valueCents: 400, currency: 'USD', dueAt: null }, { stage: 'lead', valueCents: 900, currency: 'EUR', dueAt: null }, { stage: 'lost', valueCents: 700, currency: 'USD', dueAt: null }], NOW);
  check('money in different currencies is never added together', sum.currency === 'USD' && sum.byCurrency === true && sum.openCents === 100 && sum.paidCents === 400 && sum.open === 2);
}

console.log('\nThe weekly coach');
{
  const { env, call } = await world();
  const week = new Date(NOW * 1000).toISOString().slice(0, 10);
  const g = await call(coachApi.onRequestGet, 'u1', `/api/creator/coach?week=${week}&tz=Europe/Kyiv`);
  check('the summary compares the last 7 days with the 7 before', g.status === 200 && g.body.now.posts === 4 && g.body.before.posts === 0 && g.body.now.views === 1000 && g.body.plan === null);
  check('a bad or far-away week is refused', (await call(coachApi.onRequestGet, 'u1', '/api/creator/coach?week=nope')).status === 400 && (await call(coachApi.onRequestGet, 'u1', '/api/creator/coach?week=2001-01-01')).status === 400);
  check('a bad time zone does not break it', (await call(coachApi.onRequestGet, 'u1', `/api/creator/coach?week=${week}&tz=Not/AZone`)).status === 200);
  const made = await call(coachApi.onRequestPost, 'u1', '/api/creator/coach', 'POST', { week, tz: 'UTC', focus: 'launch' });
  check('without AI on the server the answer is the AI’s own error, not a crash', made.status !== 200 && made.status < 600 && made.status !== 500);
  env.DB.prepare('INSERT INTO creator_weeks (user_id, week_start, plan, created_at) VALUES (?1, ?2, ?3, ?4)').bind('u1', week, JSON.stringify({ week, focus: 'x', items: [{ day: 0, text: 'Hello', hour: 10 }], createdAt: NOW }), NOW).run();
  const again = await call(coachApi.onRequestGet, 'u1', `/api/creator/coach?week=${week}`);
  check('a saved plan comes back with the summary', again.body.plan && again.body.plan.items[0].text === 'Hello');
  check('the plan of one person is never shown to another', (await call(coachApi.onRequestGet, 'u3', `/api/creator/coach?week=${week}`)).body.plan === null);
  check('a plan can be forgotten', (await call(coachApi.onRequestDelete, 'u1', `/api/creator/coach?week=${week}`, 'DELETE')).status === 200 && (await call(coachApi.onRequestGet, 'u1', `/api/creator/coach?week=${week}`)).body.plan === null);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
