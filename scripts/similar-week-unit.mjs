#!/usr/bin/env node
/**
 * Stage 4 of the Authors hub: "Similar authors" under a public profile (by topics, pinned ones first among the matching), and
 * "Author of the week" (the admin's switch and pick, shown at the top of the Authors page). On the REAL code and the REAL schema.sql
 * (in-memory SQLite); only the admin sign-in check is replaced by "allowed".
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
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as week from '${root}/functions/api/lib/authorweek.ts';`,
  `export * as authors from '${root}/functions/api/lib/authors.ts';`,
  `export * as api from '${root}/functions/api/authors.ts';`,
  `export * as adminWeek from '${root}/functions/api/admin/author-week.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
const stubAdmin = { name: 'stub-admin', setup(b) { b.onResolve({ filter: /\/lib\/admin$/ }, () => ({ path: join(dir, 'admin-stub.ts') })); } };
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent', plugins: [stubAdmin] });
const { profiles, pub, week, authors, api, adminWeek, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

function make(people, { dropTable } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', JWT_SECRET: 's'.repeat(40), DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  people.forEach((p, i) => {
    const n = i + 1, uid = id(n);
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(uid, `${p.handle}@example.com`);
    db.prepare(`INSERT INTO profiles (user_id, handle, name, bio, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(uid, p.handle, p.name ?? p.handle, p.bio ?? '', p.off ? 0 : 1, 1000 + n);
    for (const t of p.nets ?? ['telegram']) db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, 'C', 'x', 1)`).run(`c${n}-${t}`, uid, t);
    if (p.topics) db.prepare(`INSERT INTO user_interests (user_id, topics, skipped) VALUES (?, ?, 0)`).run(uid, JSON.stringify(p.topics));
    if (p.skipped) db.prepare(`INSERT INTO user_interests (user_id, topics, skipped) VALUES (?, '[]', 1)`).run(uid);
    if (p.verified || p.hidden || p.pin !== undefined) {
      db.prepare(`INSERT INTO profile_promos (user_id, verified, hidden, pinned, pin_rank, pin_until) VALUES (?, ?, ?, ?, ?, ?)`).run(uid, p.verified ? 1 : 0, p.hidden ? 1 : 0, p.pin === undefined ? 0 : 1, p.rank ?? 0, p.pin === 'expired' ? 5 : null);
    }
    if (p.star) db.prepare('INSERT INTO program_members (user_id) VALUES (?)').run(uid);
  });
  if (dropTable) db.exec(`DROP TABLE ${dropTable}`);
  return { db, env };
}
const sim = async (env, n, limit = 10) => (await profiles.similarAuthors(env, id(n), limit)).map((a) => a.handle).join(',');

const PEOPLE = [
  { handle: 'mia', topics: ['tech', 'music'], nets: ['telegram'] },                              // 1 the author whose page we look at
  { handle: 'a', topics: ['tech'], pin: true, rank: 1, nets: ['bluesky'] },                     // 2 pinned, same topic
  { handle: 'b', topics: ['tech', 'music'], nets: ['bluesky'] },                                // 3 two shared topics
  { handle: 'c', topics: ['music'], verified: true, nets: ['bluesky'] },                        // 4 checked, one topic
  { handle: 'd', nets: ['telegram'] },                                                          // 5 no topics, shares the network
  { handle: 'e', topics: ['food'], nets: ['bluesky'] },                                         // 6 nothing in common
  { handle: 'f', topics: ['tech'], hidden: true, nets: ['bluesky'] },                           // 7 hidden by the admin
  { handle: 'g', topics: ['games'], pin: true, rank: 0, nets: ['telegram'] },                   // 8 pinned, but only the network matches
  { handle: 'h', topics: ['tech'], pin: 'expired', nets: ['bluesky'] },                         // 9 the pin has run out
  { handle: 'i', topics: ['tech'], off: true, nets: ['bluesky'] },                              // 10 switched off
  { handle: 'j', topics: ['music'], pin: true, rank: 0, star: true, nets: ['bluesky'] },        // 11 pinned, same topic, lower place number
];

console.log('\nSimilar authors by topics');
{
  const { env } = make(PEOPLE);
  const r = await sim(env, 1);
  check('matching topics first, pinned ones first among them by the place given', r.startsWith('j,a,b,'), r);
  check('then checked / newer ones with the same topics', r === 'j,a,b,c,h,g,d', r);
  check('an author who only shares a network follows, newest first, and a pin does not lift them', r.endsWith('g,d') && r.indexOf('g') < r.indexOf('d') && r.indexOf('c') < r.indexOf('g'), r);
  check('nothing in common: not listed', !r.includes('e'));
  check('hidden and switched-off authors are never listed', !r.includes('f') && !r.includes('i'));
  check('an expired pin lifts nobody', r.indexOf('h') > r.indexOf('c'));
  check('the limit is respected', (await sim(env, 1, 3)) === 'j,a,b' && (await sim(env, 1, 6)) === 'j,a,b,c,h,g');
  const cards = await profiles.similarAuthors(env, id(1), 6);
  check('a card carries the name, the bio line, the check mark and the star', cards.find((a) => a.handle === 'j').star === true && cards.find((a) => a.handle === 'c').verified === true && cards.find((a) => a.handle === 'a').star === false && typeof cards[0].bio === 'string');
}

console.log('\nWhen the author has no topics');
{
  const { env } = make([
    { handle: 'mia', nets: ['telegram'] },
    { handle: 'x', topics: ['tech'], nets: ['bluesky'] },
    { handle: 'y', nets: ['telegram'] },
    { handle: 'z', topics: ['tech'], pin: true, nets: ['telegram'] },
  ]);
  check('only the network counts, newest first, a pin does not matter', (await sim(env, 1)) === 'z,y');
  const skipped = make([{ handle: 'mia', skipped: true, nets: ['telegram'] }, { handle: 'y', nets: ['telegram'] }, { handle: 'k', topics: ['tech'], nets: ['bluesky'] }]);
  check('a skipped question is the same', (await sim(skipped.env, 1)) === 'y');
  const nothing = make([{ handle: 'mia', nets: [] }, { handle: 'y', nets: ['telegram'] }]);
  check('no topics and no network: nobody', (await sim(nothing.env, 1)) === '');
}

console.log('\nBefore the migrations are applied');
{
  const { env } = make(PEOPLE, { dropTable: 'program_members' });
  const r = await sim(env, 1);
  check('without the new tables the plain network list is shown, the page keeps working', r.includes('d') && r.includes('g') && !r.includes('f') === true, r);
  check('the public page still renders', (await pub.profilePage(env, 'mia')).status === 200);
}

console.log('\nThe page of a profile');
{
  const { env } = make(PEOPLE);
  const html = await (await pub.profilePage(env, 'mia')).text();
  const iSim = html.indexOf('Similar authors'), iCta = html.indexOf('class="cta"'), iLinks = html.indexOf('</article>');
  check('Similar authors sit right under the profile and above the "Create your profile" block', iLinks > 0 && iSim > iLinks && iSim < iCta);
  check('the cards are links, in a grid', /class="sim"/.test(html) && /class="sc" data-h="j"><a class="sl" href="\/@j"/.test(html));
  check('the star is not inside the link and has a short text with a way to join', /<span class="ss" tabindex="0" role="img"[^>]*>.*Want in\? <a href="[^"]*\/profile#promo">See how<\/a>/.test(html) && !/<a class="sl"[^>]*><[^/]/.test(html));
  check('only authors in the program have the star (1 of the listed)', (html.match(/class="ss"/g) ?? []).length === 1);
  check('the page says nothing about pinning', !/pinned/i.test(html));
  const none = make([{ handle: 'solo', nets: ['telegram'] }]);
  check('nobody similar: no section at all', !/Similar authors/.test(await (await pub.profilePage(none.env, 'solo')).text()));
}

console.log('\nAuthor of the week: the feature');
{
  const { env } = make(PEOPLE);
  const w0 = await week.getAuthorWeek(env);
  check('off by default, nobody picked', w0.enabled === false && w0.userId === null);
  check('nothing is shown while it is off', (await week.currentAuthorOfWeek(env)) === null);
  await week.saveAuthorWeek(env, { userId: id(2) });
  check('picked but still off: nothing shown', (await week.currentAuthorOfWeek(env)) === null && (await week.getAuthorWeek(env)).userId === id(2));
  await week.saveAuthorWeek(env, { enabled: true });
  const card = await week.currentAuthorOfWeek(env);
  check('on and picked: the author is shown', card && card.handle === 'a');
  check('switching it on kept the pick', (await week.getAuthorWeek(env)).userId === id(2));
  const since = (await week.getAuthorWeek(env)).since;
  check('the day it was picked is remembered', typeof since === 'number' && since > 1_700_000_000);
  await week.saveAuthorWeek(env, { userId: id(2) });
  check('picking the same author again keeps the day', (await week.getAuthorWeek(env)).since === since);

  env.DB.prepare('UPDATE profile_promos SET hidden = 1 WHERE user_id = ?').bind(id(2)).run();
  check('a hidden author is not shown even if still picked', (await week.currentAuthorOfWeek(env)) === null);
  env.DB.prepare('UPDATE profile_promos SET hidden = 0 WHERE user_id = ?').bind(id(2)).run();
  env.DB.prepare('UPDATE profiles SET enabled = 0 WHERE user_id = ?').bind(id(2)).run();
  check('nor a switched-off one', (await week.currentAuthorOfWeek(env)) === null);
  env.DB.prepare('UPDATE profiles SET enabled = 1 WHERE user_id = ?').bind(id(2)).run();

  await week.saveAuthorWeek(env, { userId: null });
  check('clearing the pick clears the day and shows nobody', (await week.currentAuthorOfWeek(env)) === null && (await week.getAuthorWeek(env)).since === null);
  await week.saveAuthorWeek(env, { enabled: false });
  check('and it can be switched off', (await week.getAuthorWeek(env)).enabled === false);

  env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('author_of_week', 'not json') ON CONFLICT(key) DO UPDATE SET value = 'not json'`).run();
  check('a damaged value means the feature is off', (await week.getAuthorWeek(env)).enabled === false);
}

console.log('\nAuthor of the week: the admin route');
{
  const { env } = make(PEOPLE);
  const adm = async (o = {}) => {
    const res = await (o.method === 'PUT' ? adminWeek.onRequestPut : o.method === 'DELETE' ? adminWeek.onRequest : adminWeek.onRequestGet)({
      request: new Request('https://vaneapp.dev/api/admin/author-week', { method: o.method ?? 'GET', headers: { 'content-type': 'application/json' }, body: o.body === undefined ? undefined : JSON.stringify(o.body) }), env, params: {}, waitUntil() {} });
    let data = null; try { data = await res.json(); } catch { /* */ }
    return { status: res.status, data };
  };
  const g = await adm();
  check('GET: off, nobody picked, and how many authors the page has', g.status === 200 && g.data.enabled === false && g.data.author === null && g.data.liveAuthors === 9, JSON.stringify(g.data));
  check('PUT: nothing sent is refused', (await adm({ method: 'PUT', body: {} })).status === 400);
  check('PUT: enabled must be true or false', (await adm({ method: 'PUT', body: { enabled: 'yes' } })).status === 400);
  check('PUT: a bad id is refused', (await adm({ method: 'PUT', body: { userId: 'nope' } })).status === 400);
  check('PUT: a person without a profile: 404', (await adm({ method: 'PUT', body: { userId: '99999999-9999-4999-8999-999999999999' } })).status === 404);
  const pick = await adm({ method: 'PUT', body: { userId: id(2) } });
  check('PUT: pick an author', pick.status === 200 && pick.data.author.handle === 'a' && pick.data.enabled === false && pick.data.live === true);
  const on = await adm({ method: 'PUT', body: { enabled: true } });
  check('PUT: switch it on', on.status === 200 && on.data.enabled === true && on.data.userId === id(2));
  const clear = await adm({ method: 'PUT', body: { userId: null } });
  check('PUT: remove the pick', clear.status === 200 && clear.data.author === null && clear.data.enabled === true);
  const hiddenPick = await adm({ method: 'PUT', body: { userId: id(7) } });
  check('a picked author who is hidden is reported as not live', hiddenPick.status === 200 && hiddenPick.data.live === false);
  check('any other method: 405', (await adm({ method: 'DELETE' })).status === 405);
}

console.log('\nAuthor of the week: on the Authors page');
{
  const { env } = make(PEOPLE);
  const get = async (qs = '', ip = '203.0.113.31') => {
    const res = await api.onRequestGet({ request: new Request(`https://vaneapp.dev/api/authors${qs}`, { headers: { 'cf-connecting-ip': ip } }), env, params: {}, waitUntil() {} });
    return res.json();
  };
  check('off: no week card', (await get()).week === null);
  await week.saveAuthorWeek(env, { userId: id(11), enabled: true });
  const on = await get('', '203.0.113.32');
  check('on: the first page carries the card with the same fields as any card', on.week && on.week.handle === 'j' && on.week.star === true && Object.keys(on.week).sort().join() === 'avatarUrl,bio,handle,name,star,verified', JSON.stringify(on.week));
  check('not on the next pages and not in a search', (await get('?page=2', '203.0.113.33')).week === null && (await get('?q=j', '203.0.113.34')).week === null);
  check('the list itself does not change', on.authors.some((a) => a.handle === 'j'));
  check('nothing about pins or weeks beyond the card', !/pin/i.test(JSON.stringify(on)));
  const tok = await session.createSession(env, new Request('https://vaneapp.dev/'), id(11));   // 'j', the author of the week
  const asJ = await (await api.onRequestGet({ request: new Request('https://vaneapp.dev/api/authors', { headers: { 'cf-connecting-ip': '203.0.113.35', cookie: `vane_session=${tok}` } }), env, params: {}, waitUntil() {} })).json();
  check('the author of the week does not get their own card as the week, nor in their recommended list', asJ.week === null && !asJ.authors.some((a) => a.handle === 'j'));
  const tok2 = await session.createSession(env, new Request('https://vaneapp.dev/'), id(3));
  const asOther = await (await api.onRequestGet({ request: new Request('https://vaneapp.dev/api/authors', { headers: { 'cf-connecting-ip': '203.0.113.36', cookie: `vane_session=${tok2}` } }), env, params: {}, waitUntil() {} })).json();
  check('everybody else still sees the author of the week', asOther.week && asOther.week.handle === 'j');
}

console.log('\nWiring');
{
  const html = read('public/authors.html'), js = read('public/assets/authors.js'), adm = read('public/assets/admin.js');
  check('the Authors page has an "Author of the week" block that stays hidden until there is one', /id="week"[^>]*hidden/.test(html) && /d\.week/.test(js));
  check('the admin has the switch, the pick and the removal', /week-toggle/.test(adm) && /week-set/.test(adm) && /week-clear/.test(adm) && /author-week/.test(adm));
  check('the admin route is behind the admin sign-in and writes to the audit log', /requireAdmin\(request, env\)/.test(read('functions/api/admin/author-week.ts')) && /audit\(env, request, 'profile\.authorweek'/.test(read('functions/api/admin/author-week.ts')));
  check('the feature lives in the settings table, so no migration', /FROM settings|INTO settings/.test(read('functions/api/lib/authorweek.ts')));
  const pageCode = read('functions/api/lib/publicprofile.ts');
  const scripts = [...pageCode.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  const allowed = ['<script type="application/ld+json">', '<script>'];   // the data block, the follow button (same site) and the likes script, which the page's policy allows by its hash
  check('the Similar authors cards add no script of their own, and the page says nothing about pins', scripts.every((t) => allowed.includes(t) || /^<script src="\/assets\/follow\.js\?v=[0-9a-f]{10}">$/.test(t)) && !/pinned/i.test(pageCode) && !/<script/.test(pageCode.slice(pageCode.indexOf('const similar ='), pageCode.indexOf('const similar =') + 1800)), scripts.join(' '));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.error('\nFAILED:\n - ' + failed.join('\n - ')); process.exit(1); }
