#!/usr/bin/env node
/**
 * What the admin decides about a public profile (admin → Profiles): the check mark, hiding, pinning, the note, and what the hidden
 * flag does to the public page, the "Similar authors" list and the sitemap. The admin route runs on the REAL code and the REAL
 * schema.sql (in-memory SQLite); only the admin sign-in check is replaced by "allowed".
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
writeFileSync(join(dir, 'admin-stub.ts'), `export const requireAdmin = async () => ({ ok: true }); export const audit = async () => {};`);
writeFileSync(join(dir, 'entry.ts'), [
  `export * as promo from '${root}/functions/api/lib/profilepromo.ts';`,
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as admin from '${root}/functions/api/admin/profiles.ts';`,
  `export * as sitemap from '${root}/functions/sitemap-profiles.xml.ts';`,
  `export * as interests from '${root}/functions/api/lib/interests.ts';`,
].join('\n'));
const stubAdmin = { name: 'stub-admin', setup(b) { b.onResolve({ filter: /\/lib\/admin$/ }, () => ({ path: join(dir, 'admin-stub.ts') })); } };
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent', plugins: [stubAdmin] });
const { promo, profiles, pub, admin, sitemap, interests } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';

function make({ withTable = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!withTable) db.exec('DROP TABLE profile_promos');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  db.exec(`INSERT INTO users (id, email, name) VALUES ('${U1}', 'anna@example.com', 'Anna'), ('${U2}', 'boris@example.com', 'Boris'), ('${U3}', 'carl@example.com', 'Carl')`);
  const author = (id, handle, name, type = 'telegram') => {
    db.prepare(`INSERT INTO profiles (user_id, handle, name, bio, links, enabled) VALUES (?, ?, ?, 'Writes things.', '[{"label":"Blog","url":"https://example.com/"}]', 1)`).run(id, handle, name);
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, 'C', 'x', 1)`).run(`c-${id}`, id, type);
  };
  author(U1, 'anna', 'Anna');
  author(U2, 'boris', 'Boris');
  author(U3, 'carl', 'Carl', 'bluesky');
  return { db, env };
}

async function adminCall(env, { method = 'GET', query = '', body } = {}) {
  const req = new Request(`https://vaneapp.dev/api/admin/profiles${query}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const handler = method === 'GET' ? admin.onRequestGet : method === 'PUT' ? admin.onRequestPut : admin.onRequest;
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}

console.log('\nChecking the admin\'s request');
{
  check('nothing sent: refused', !promo.parsePromoPatch({}).ok);
  check('the check mark must be true or false', !promo.parsePromoPatch({ verified: 'yes' }).ok && promo.parsePromoPatch({ verified: true }).ok);
  check('hidden must be true or false', !promo.parsePromoPatch({ hidden: 1 }).ok);
  check('a pin lasts 1 to 3650 days, or has no end', promo.parsePromoPatch({ pinned: true, pinDays: 90 }).ok && promo.parsePromoPatch({ pinned: true, pinDays: null }).ok && !promo.parsePromoPatch({ pinDays: 0 }).ok && !promo.parsePromoPatch({ pinDays: 4000 }).ok && !promo.parsePromoPatch({ pinDays: 1.5 }).ok);
  check('the place is 0 to 999', promo.parsePromoPatch({ pinRank: 0 }).ok && promo.parsePromoPatch({ pinRank: 999 }).ok && !promo.parsePromoPatch({ pinRank: -1 }).ok && !promo.parsePromoPatch({ pinRank: 1000 }).ok);
  const long = promo.parsePromoPatch({ note: ' ' + 'x'.repeat(900) });
  check('a note is trimmed and cut to 500 characters', long.ok && long.patch.note.length === 500);
}

console.log('\nWriting it down');
{
  const { env } = make();
  check('a profile with no row has no decisions', (await promo.getPromo(env, U1)) === null);
  const a = await promo.setPromo(env, U1, { verified: true });
  check('the check mark is given', a.verified === 1 && a.hidden === 0 && a.pinned === 0);
  const b = await promo.setPromo(env, U1, { note: 'asked twice' });
  check('a later change keeps what was decided before', b.verified === 1 && b.note === 'asked twice');

  const t0 = Math.floor(Date.now() / 1000);
  const c = await promo.setPromo(env, U1, { pinned: true, pinDays: 30, pinRank: 2 });
  check('a pin for 30 days ends in 30 days and has its place', c.pinned === 1 && c.pin_rank === 2 && c.pin_until >= t0 + 30 * 86400 && c.pin_until <= t0 + 30 * 86400 + 60);
  check('it is active', promo.pinActive(c));
  const d = await promo.setPromo(env, U1, { pinned: true, pinDays: null });
  check('"No end" removes the end date', d.pinned === 1 && d.pin_until === null && promo.pinActive(d));
  check('a pin that has run out is not active', !promo.pinActive({ pinned: 1, pin_until: t0 - 10 }, t0) && promo.pinActive({ pinned: 1, pin_until: t0 + 10 }, t0));
  const e = await promo.setPromo(env, U1, { pinned: false });
  check('taking the pin off clears it and its end', e.pinned === 0 && e.pin_until === null && !promo.pinActive(e) && e.verified === 1);
}

console.log('\nWhat hiding does');
{
  const { env } = make();
  const row = await profiles.getProfileByHandle(env, 'anna');
  check('a live profile is publishable', (await profiles.isPublishable(env, row)) === true);
  await promo.setPromo(env, U1, { hidden: true });
  check('hidden: the public page is gone', (await profiles.isPublishable(env, row)) === false);
  const page = await pub.profilePage(env, 'anna');
  check('hidden: /@handle answers 404', page.status === 404);
  const others = await profiles.similarAuthors(env, U2, 6);
  check('hidden: not listed as a similar author', !others.some((x) => x.handle === 'anna'));
  const xml = await (await sitemap.onRequestGet({ env })).text();
  check('hidden: not in the sitemap, the others are', !xml.includes('/@anna<') && xml.includes('/@boris<'));
  await promo.setPromo(env, U1, { hidden: false });
  check('shown again: back everywhere', (await profiles.isPublishable(env, row)) === true && (await pub.profilePage(env, 'anna')).status === 200);
}

console.log('\nThe check mark on the public page');
{
  const { env } = make();
  const plain = await (await pub.profilePage(env, 'boris')).text();
  check('no mark by default', !/class="ok"/.test(plain));
  await promo.setPromo(env, U2, { verified: true });
  const marked = await (await pub.profilePage(env, 'boris')).text();
  check('after the admin gives it: a Verified mark next to the name', /<h1>Boris<svg class="ok"[^>]*aria-label="Verified by Vane"/.test(marked));
  check('the page never says it was pinned', !/pinned/i.test(marked));
}

console.log('\nBefore the migration is applied');
{
  const { env } = make({ withTable: false });
  const row = await profiles.getProfileByHandle(env, 'anna');
  check('public pages keep working without the table', (await profiles.isPublishable(env, row)) === true && (await pub.profilePage(env, 'anna')).status === 200);
  check('similar authors and the sitemap keep working', Array.isArray(await profiles.similarAuthors(env, U1, 6)) && (await (await sitemap.onRequestGet({ env })).text()).includes('/@anna<'));
  const r = await adminCall(env);
  check('the admin list says what to run', r.status === 503 && /db:migrate:authors/.test(r.data.error));
}

console.log('\nAdmin route: GET/PUT /api/admin/profiles');
{
  const { env } = make();
  await interests.saveInterests(env, U1, ['tech', 'music']);
  await interests.skipInterests(env, U2);
  await promo.setPromo(env, U3, { verified: true });
  const g = await adminCall(env);
  check('the list has every profile, checked ones first', g.status === 200 && g.data.total === 3 && g.data.profiles[0].handle === 'carl', JSON.stringify(g.data.profiles?.map((p) => p.handle)));
  const anna = g.data.profiles.find((p) => p.handle === 'anna');
  check('a row carries the owner, bio, links, topics and the live flag', anna.email === 'anna@example.com' && anna.bio === 'Writes things.' && anna.links[0].url === 'https://example.com/' && anna.topics.join() === 'tech,music' && anna.live === true && anna.channels === 1);
  check('a skipped person is marked as skipped, with no topics', g.data.profiles.find((p) => p.handle === 'boris').skippedTopics === true);
  check('the totals', g.data.totals.profiles === 3 && g.data.totals.live === 3 && g.data.totals.verified === 1 && g.data.totals.pinned === 0 && g.data.totals.hidden === 0, JSON.stringify(g.data.totals));
  check('the interests numbers come along', g.data.interests.asked === 2 && g.data.interests.skipped === 1 && g.data.interests.topics[0].count === 1);

  const byName = await adminCall(env, { query: '?q=BORIS' });
  check('search by name, any case', byName.data.total === 1 && byName.data.profiles[0].handle === 'boris');
  const byMail = await adminCall(env, { query: '?q=carl@' });
  check('search by e-mail', byMail.data.total === 1 && byMail.data.profiles[0].handle === 'carl');
  const wild = await adminCall(env, { query: '?q=%25' });
  check('a % in the search is not a wildcard', wild.data.total === 0);

  const bad = await adminCall(env, { method: 'PUT', body: { userId: 'nope', verified: true } });
  check('PUT: a bad id is refused', bad.status === 400);
  const empty = await adminCall(env, { method: 'PUT', body: { userId: U1 } });
  check('PUT: nothing to change is refused', empty.status === 400);
  const ghost = await adminCall(env, { method: 'PUT', body: { userId: '44444444-4444-4444-8444-444444444444', verified: true } });
  check('PUT: a person with no profile: 404', ghost.status === 404);

  const hide = await adminCall(env, { method: 'PUT', body: { userId: U1, hidden: true } });
  check('PUT hide: saved', hide.status === 200 && hide.data.hidden === true);
  const pin = await adminCall(env, { method: 'PUT', body: { userId: U2, pinned: true, pinDays: 90, pinRank: 1 } });
  check('PUT pin: pinned with its place', pin.status === 200 && pin.data.pinned === true && pin.data.pinRank === 1 && pin.data.pinUntil > Date.now() / 1000);
  const g2 = await adminCall(env);
  check('the list shows hidden and pinned, and live follows hidden', g2.data.totals.hidden === 1 && g2.data.totals.pinned === 1 && g2.data.totals.live === 2 && g2.data.profiles.find((p) => p.handle === 'anna').live === false);
  const del = await adminCall(env, { method: 'DELETE' });
  check('any other method: 405', del.status === 405);
}

console.log('\nWiring');
{
  const js = read('public/assets/admin.js');
  check('the admin has a Profiles tab with the check mark, hide, pin and note', /\['profiles', 'Profiles'\]/.test(js) && /prof-verify/.test(js) && /prof-hide/.test(js) && /prof-pin/.test(js) && /prof-unpin/.test(js) && /prof-note/.test(js));
  check('profile links open with noopener and nofollow', /target="_blank" rel="noopener noreferrer nofollow"/.test(js));
  check('the admin route is behind the admin sign-in and writes to the audit log', /requireAdmin\(request, env\)/.test(read('functions/api/admin/profiles.ts')) && /audit\(env, request, 'profile\.promo'/.test(read('functions/api/admin/profiles.ts')));
  check('the migration and the check know the table', /profile_promos/.test(read('migrations/0008-authors-hub.sql')) && /profile_promos/.test(read('scripts/db-check.sql')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.error('\nFAILED:\n - ' + failed.join('\n - ')); process.exit(1); }
