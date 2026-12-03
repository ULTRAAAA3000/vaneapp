#!/usr/bin/env node
/**
 * The Authors page (stage 3 of the Authors hub): who is listed, how the lists are ordered (recommended / new / a topic / search), the star of the
 * promotion program, paging, and the public route GET /api/authors. On the REAL code and the REAL schema.sql (in-memory SQLite); only the admin
 * sign-in check is replaced by "allowed".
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
  `export * as authors from '${root}/functions/api/lib/authors.ts';`,
  `export * as promo from '${root}/functions/api/lib/profilepromo.ts';`,
  `export * as interests from '${root}/functions/api/lib/interests.ts';`,
  `export * as api from '${root}/functions/api/authors.ts';`,
  `export * as queue from '${root}/functions/api/admin/profile-requests.ts';`,
  `export * as adminProfiles from '${root}/functions/api/admin/profiles.ts';`,
  `export * as sitemap from '${root}/functions/sitemap-profiles.xml.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
const stubAdmin = { name: 'stub-admin', setup(b) { b.onResolve({ filter: /\/lib\/admin$/ }, () => ({ path: join(dir, 'admin-stub.ts') })); } };
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent', plugins: [stubAdmin] });
const { authors, promo, interests, api, queue, adminProfiles, sitemap, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

/** n = 1.. in the order they joined (1 is the oldest). */
function make(people, { withTable = true } = {}) {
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
    db.prepare(`INSERT INTO profiles (user_id, handle, name, bio, avatar_key, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(uid, p.handle, p.name ?? '', p.bio ?? '', p.avatar ?? null, p.off ? 0 : 1, 1000 + n);
    if (!p.noChannel) db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c${n}`, uid);
    if (p.topics) db.prepare(`INSERT INTO user_interests (user_id, topics, skipped) VALUES (?, ?, 0)`).run(uid, JSON.stringify(p.topics));
    if (p.skipped) db.prepare(`INSERT INTO user_interests (user_id, topics, skipped) VALUES (?, '[]', 1)`).run(uid);
    if (p.verified || p.hidden || p.pin !== undefined) {
      const until = p.pin === 'expired' ? 5 : null;
      db.prepare(`INSERT INTO profile_promos (user_id, verified, hidden, pinned, pin_rank, pin_until) VALUES (?, ?, ?, ?, ?, ?)`).run(uid, p.verified ? 1 : 0, p.hidden ? 1 : 0, p.pin === undefined ? 0 : 1, p.rank ?? 0, until);
    }
    if (p.star) db.prepare('INSERT INTO program_members (user_id) VALUES (?)').run(uid);
  });
  if (!withTable) db.exec('DROP TABLE program_members');
  return { db, env };
}
const list = async (env, o = {}) => authors.listAuthors(env, { filter: authors.parseFilter(o.filter), q: o.q ?? '', page: o.page ?? 1, viewerTopics: o.topics ?? [] });
const handles = (r) => r.authors.map((a) => a.handle).join(',');

const PEOPLE = [
  { handle: 'anna', name: 'Anna', topics: ['tech', 'music'] },                        // 1
  { handle: 'boris', name: 'Boris', topics: ['tech'] },                               // 2
  { handle: 'carl', name: 'Carl', topics: ['music'], verified: true },                // 3
  { handle: 'dina', name: 'Dina', topics: ['games'], pin: true, rank: 1 },            // 4
  { handle: 'egor', name: 'Egor', pin: true, rank: 0 },                               // 5 (no topics at all)
  { handle: 'fred', name: 'Fred', topics: ['tech'], hidden: true },                   // 6 hidden by the admin
  { handle: 'gina', name: 'Gina', topics: ['tech'], off: true },                      // 7 switched off
  { handle: 'hank', name: 'Hank', topics: ['tech'], noChannel: true },                // 8 no connected channel
  { handle: 'ivan', name: 'Ivan', topics: ['games'], pin: 'expired' },                // 9 the pin has run out
  { handle: 'jane', name: 'Jane', skipped: true, star: true },                        // 10 skipped the question, in the program
];

console.log('\nThe filter in the request');
{
  check('"new" and a known topic are understood', authors.parseFilter('new').kind === 'new' && authors.parseFilter('tech').id === 'tech');
  check('anything else opens the recommended list', authors.parseFilter('nonsense').kind === 'recommended' && authors.parseFilter(undefined).kind === 'recommended' && authors.parseFilter(null).kind === 'recommended');
}

console.log('\nWho is listed');
{
  const { env } = make(PEOPLE);
  const all = await list(env, { filter: 'new' });
  check('only live profiles: not hidden, not switched off, with a channel', handles(all) === 'jane,ivan,egor,dina,carl,boris,anna', handles(all));
}

console.log('\nRecommended');
{
  const { env } = make(PEOPLE);
  const anon = await list(env);
  check('pinned first by the place the admin gave, then checked authors, then the newest', handles(anon) === 'egor,dina,carl,jane,ivan,boris,anna', handles(anon));
  check('an expired pin gives no boost', handles(anon).indexOf('ivan') > handles(anon).indexOf('jane') && handles(anon).indexOf('ivan') > handles(anon).indexOf('carl'));

  const tech = await list(env, { topics: ['tech'] });
  check('a viewer who picked tech: pinned first, then tech authors, then the rest', handles(tech) === 'egor,dina,boris,anna,carl,jane,ivan', handles(tech));
  const two = await list(env, { topics: ['music', 'tech'] });
  check('more matching topics go higher', handles(two).startsWith('egor,dina,anna,') && handles(two).indexOf('anna') < handles(two).indexOf('boris'), handles(two));
  const skipped = await list(env, { topics: [] });
  check('a viewer who skipped (or is signed out) sees the same as anyone: pinned first, any topic', handles(skipped) === handles(anon));
}

console.log('\nNew, and a topic');
{
  const { env } = make(PEOPLE);
  const fresh = await list(env, { filter: 'new', topics: ['tech'] });
  check('new: the newest first; pins and topics change nothing', handles(fresh) === 'jane,ivan,egor,dina,carl,boris,anna');
  const music = await list(env, { filter: 'music' });
  check('a topic: only authors who picked it, checked first, then the newest', handles(music) === 'carl,anna', handles(music));
  const games = await list(env, { filter: 'games' });
  check('a topic: a pinned author goes before one whose pin ran out', handles(games) === 'dina,ivan', handles(games));
  const empty = await list(env, { filter: 'travel' });
  check('a topic nobody picked: an empty list', empty.authors.length === 0 && empty.hasMore === false);
  const skipTopics = await list(env, { filter: 'tech' });
  check('hidden, switched-off and channel-less authors never come up in a topic', handles(skipTopics) === 'boris,anna', handles(skipTopics));
}

console.log('\nSearch');
{
  const { env } = make([
    { handle: 'maria_a', name: 'Maria Anders', topics: ['tech'] },                   // 1
    { handle: 'marina', name: 'Marina', verified: true },                            // 2
    { handle: 'anna', name: 'Anna Maria', pin: true },                               // 3
    { handle: 'pat', name: '100% Pat' },                                             // 4
    { handle: 'mario', name: 'Mario' },                                              // 5
  ]);
  const s = await list(env, { q: 'mari' });
  check('checked authors first, then names that start with the text, then pinned, then the newest', handles(s) === 'marina,mario,maria_a,anna', handles(s));
  check('the search looks across everybody, whatever the filter', handles(await list(env, { q: 'mari', filter: 'games' })) === handles(s));
  check('the search also matches the handle', handles(await list(env, { q: 'maria_' })) === 'maria_a');
  check('any letter case', handles(await list(env, { q: 'MARINA' })) === 'marina');
  check('a % in the search is not a wildcard', handles(await list(env, { q: '%' })) === 'pat' && (await list(env, { q: '%%' })).authors.length === 0);
  check('nothing matches: an empty list', (await list(env, { q: 'zzzz' })).authors.length === 0);
}

console.log('\nThe card');
{
  const long = 'word '.repeat(60);
  const { env } = make([
    { handle: 'star', name: 'Star', star: true, verified: true, bio: '  Hello\n\n  world  ', avatar: 'a1.png' },
    { handle: 'plain', name: '', bio: long },
  ]);
  const r = await list(env, { filter: 'new' });
  const plain = r.authors[0], star = r.authors[1];
  check('the star is for the promotion program only', star.star === true && plain.star === false);
  check('the check mark and the avatar come along; the bio is on one line', star.verified === true && star.avatarKey === 'a1.png' && star.bio === 'Hello world');
  check('a profile without a name shows its handle', plain.name === 'plain');
  check('a long bio is cut to one short piece', plain.bio.length <= 110 && plain.bio.endsWith('…'));
  const pinned = make([{ handle: 'pin', name: 'Pin', pin: true }, { handle: 'pin2', name: 'Pin2', star: true }]);
  const cards = (await list(pinned.env)).authors;
  check('a pin does not make a star, and a star does not pin', cards.find((a) => a.handle === 'pin').star === false && cards.find((a) => a.handle === 'pin2').star === true && cards[0].handle === 'pin');
}

console.log('\nPaging');
{
  const many = Array.from({ length: 30 }, (_, i) => ({ handle: `user${String(i + 1).padStart(2, '0')}`, name: `User ${i + 1}` }));
  const { env } = make(many);
  const p1 = await list(env, { filter: 'new' });
  const p2 = await list(env, { filter: 'new', page: 2 });
  check('24 on a page, more to come', p1.authors.length === 24 && p1.hasMore === true);
  check('the rest on the next page, no repeats', p2.authors.length === 6 && p2.hasMore === false && !p2.authors.some((a) => p1.authors.some((b) => b.handle === a.handle)));
  const far = await list(env, { filter: 'new', page: 999 });
  check('a page far away is just empty', far.authors.length === 0 && far.hasMore === false);
  const junk = await list(env, { filter: 'new', page: -3 });
  check('a bad page number opens the first page', junk.authors.length === 24);
}

console.log('\nTopics with authors');
{
  const { env } = make(PEOPLE);
  const t = await authors.topicsInUse(env);
  check('only topics that live authors picked, with the count, most first', t.map((x) => `${x.id}:${x.count}`).join() === 'tech:2,music:2,games:2', JSON.stringify(t));
  check('hidden, switched-off and channel-less authors are not counted', t.find((x) => x.id === 'tech').count === 2);
  check('a skipped question counts for nothing', t.every((x) => ['tech', 'music', 'games'].includes(x.id)));
  check('each has a label', t.every((x) => x.label.length > 2));
}

console.log('\nRoute: GET /api/authors');
{
  const { env } = make(PEOPLE);
  const get = async (qs = '', cookie = '', ip = '203.0.113.5') => {
    const res = await api.onRequestGet({ request: new Request(`https://vaneapp.dev/api/authors${qs}`, { headers: { 'cf-connecting-ip': ip, ...(cookie ? { cookie } : {}) } }), env, params: {}, waitUntil() {} });
    let data = null; try { data = await res.json(); } catch { /* */ }
    return { status: res.status, data, headers: res.headers };
  };
  const anon = await get();
  check('open to everybody: the recommended list, the topics, no paging left', anon.status === 200 && anon.data.filter === 'recommended' && anon.data.authors[0].handle === 'egor' && anon.data.hasMore === false && anon.data.topics.length >= 3, JSON.stringify(anon.data).slice(0, 200));
  check('a card carries what the page shows and nothing about pins', Object.keys(anon.data.authors[0]).sort().join() === 'avatarUrl,bio,handle,name,star,verified' && !/pin/i.test(JSON.stringify(anon.data)));
  check('the answer is never cached by the browser', /no-store/.test(anon.headers.get('cache-control') ?? ''));

  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), id(2));   // boris: tech
  const mine = await get('', `vane_session=${t}`);
  check('a signed-in viewer with topics: the matching authors come before the rest, and not the viewer themselves', mine.status === 200 && mine.data.authors.map((a) => a.handle).join() === 'egor,dina,anna,carl,jane,ivan', mine.data.authors.map((a) => a.handle).join());
  const stale = await get('', 'vane_session=not-a-session');
  check('a broken session is treated as signed out', stale.status === 200 && stale.data.authors[0].handle === 'egor');

  check('"new" and a topic and a search', (await get('?filter=new')).data.authors[0].handle === 'jane' && (await get('?filter=music')).data.authors.map((a) => a.handle).join() === 'carl,anna' && (await get('?q=boris')).data.authors.map((a) => a.handle).join() === 'boris');
  check('an unknown filter is the recommended list', (await get('?filter=%27%3Bdrop')).data.filter === 'recommended');
  const avatar = make([{ handle: 'pic', name: 'Pic', avatar: 'k.png' }]);
  const r = await api.onRequestGet({ request: new Request('https://vaneapp.dev/api/authors', { headers: { 'cf-connecting-ip': '203.0.113.6' } }), env: avatar.env, params: {}, waitUntil() {} });
  check('the avatar is a link to the media route', (await r.json()).authors[0].avatarUrl === '/api/media/k.png');

  let last = 0;
  for (let i = 0; i < 62; i++) last = (await get('', '', '198.51.100.77')).status;
  check('one address cannot ask more than 60 times a minute', last === 429);
  const del = await api.onRequest({ request: new Request('https://vaneapp.dev/api/authors', { method: 'DELETE' }), env, params: {}, waitUntil() {} });
  check('any other method: 405', del.status === 405);
}

console.log('\nBefore the migration is applied');
{
  const { env } = make(PEOPLE, { withTable: false });
  const res = await api.onRequestGet({ request: new Request('https://vaneapp.dev/api/authors', { headers: { 'cf-connecting-ip': '203.0.113.8' } }), env, params: {}, waitUntil() {} });
  const d = await res.json();
  check('the page says what to run', res.status === 503 && /db:migrate:authors/.test(d.error));
}

console.log('\nThe promotion program flag');
{
  const { env } = make(PEOPLE);
  await promo.setPromo(env, id(1), { participant: true });
  check('turning it on gives the star', (await list(env, { filter: 'new' })).authors.find((a) => a.handle === 'anna').star === true);
  await promo.setPromo(env, id(1), { participant: false });
  check('turning it off takes it away', (await list(env, { filter: 'new' })).authors.find((a) => a.handle === 'anna').star === false);
  check('the admin\'s request accepts it, and only true or false', promo.parsePromoPatch({ participant: true }).ok && !promo.parsePromoPatch({ participant: 'yes' }).ok);

  const adm = async (handler, o = {}) => {
    const res = await handler({ request: new Request('https://vaneapp.dev/api/admin/x', { method: o.method ?? 'GET', headers: { 'content-type': 'application/json' }, body: o.body === undefined ? undefined : JSON.stringify(o.body) }), env, params: {}, waitUntil() {} });
    let data = null; try { data = await res.json(); } catch { /* */ }
    return { status: res.status, data };
  };
  // an application, approved by the admin → the star comes with it
  env.DB.prepare(`INSERT INTO promo_applications (id, user_id, proof_url) VALUES ('44444444-4444-4444-8444-444444444444', ?, 'https://example.com/p')`).bind(id(2)).run();
  const ok = await adm(queue.onRequestPut, { method: 'PUT', body: { kind: 'application', id: '44444444-4444-4444-8444-444444444444', action: 'approve', pin: false } });
  check('approving an application puts the author in the program', ok.status === 200 && (await list(env, { filter: 'new' })).authors.find((a) => a.handle === 'boris').star === true);
  const l = await adm(adminProfiles.onRequestGet);
  check('the admin list shows who is in the program', l.data.profiles.find((p) => p.handle === 'boris').participant === true && l.data.profiles.find((p) => p.handle === 'anna').participant === false);
  const off = await adm(adminProfiles.onRequestPut, { method: 'PUT', body: { userId: id(2), participant: false } });
  check('the admin can take the star away by hand', off.status === 200 && (await list(env, { filter: 'new' })).authors.find((a) => a.handle === 'boris').star === false);
  const missing = make(PEOPLE, { withTable: false });
  const res = await adminProfiles.onRequestPut({ request: new Request('https://vaneapp.dev/api/admin/profiles', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: id(1), participant: true }) }), env: missing.env, params: {}, waitUntil() {} });
  check('without the table the admin is told what to run', res.status === 503);
}

console.log('\nYour own profile is not recommended to you');
{
  const { env } = make(PEOPLE);
  const mine = async (filter, n, o = {}) => handles(await authors.listAuthors(env, { filter: authors.parseFilter(filter), q: o.q ?? '', page: 1, viewerTopics: o.topics ?? [], viewerId: id(n) }));
  check('recommended: an author who is first for everybody else is gone for that author', handles(await list(env)).startsWith('egor,') && !(await mine('recommended', 5)).split(',').includes('egor') && (await mine('recommended', 5)).startsWith('dina,'), await mine('recommended', 5));
  check('recommended: everybody else is still there, in the same order', (await mine('recommended', 3)) === handles(await list(env)).split(',').filter((h) => h !== 'carl').join(','));
  check('a topic list leaves the viewer out too', (await mine('tech', 1)) === 'boris' && handles(await list(env, { filter: 'tech' })) === 'boris,anna');
  check('"new" still has the viewer', (await mine('new', 1)).split(',').includes('anna'));
  check('a search still finds the viewer', (await mine('recommended', 1, { q: 'anna' })) === 'anna');
  const t = await authors.topicsInUse(env, id(1));
  check('the topic counts do not count the viewer; a topic only they have disappears', t.find((x) => x.id === 'tech').count === 1 && t.find((x) => x.id === 'music').count === 1);
  const solo = make([{ handle: 'solo', name: 'Solo', topics: ['food'] }, { handle: 'other', name: 'Other', topics: ['tech'] }]);
  const tt = await authors.topicsInUse(solo.env, id(1));
  check('a topic that only the viewer picked is not offered to them', !tt.some((x) => x.id === 'food') && tt.some((x) => x.id === 'tech'));
  const via = async (n) => {
    const tok = n ? await session.createSession(env, new Request('https://vaneapp.dev/'), id(n)) : '';
    const res = await api.onRequestGet({ request: new Request('https://vaneapp.dev/api/authors?filter=recommended', { headers: { 'cf-connecting-ip': `203.0.113.${40 + (n || 0)}`, ...(tok ? { cookie: `vane_session=${tok}` } : {}) } }), env, params: {}, waitUntil() {} });
    return res.json();
  };
  const signedOut = await via(0), asEgor = await via(5);
  check('the route: signed out sees everybody, the signed-in author does not see themselves', signedOut.authors.some((a) => a.handle === 'egor') && !asEgor.authors.some((a) => a.handle === 'egor') && asEgor.authors.some((a) => a.handle === 'dina'));
}

console.log('\nWiring');
{
  const html = read('public/authors.html'), js = read('public/assets/authors.js');
  check('the avatar stays above the cover on hover (the cover gets a filter, which would paint over it)', /\.au-card \.au-av \{ position: relative; z-index: 0; \}/.test(html));
  check('the page opens on Recommended and has a search box', /data-f="recommended" aria-pressed="true"/.test(html) && /id="q"/.test(html));
  check('the star is not a button: it shows a short text on hover or focus, with a way to join', /au-star/.test(js) && /\.au-star:hover \.au-tip/.test(html) && /\/profile#promo/.test(js) && /tabindex="0"/.test(js));
  check('a card is one link to the profile (the star sits above it, not inside)', /class="au-link" href="\/@/.test(js));
  check('the page can be indexed and is in the sitemap', !/noindex/.test(html) && /rel="canonical"/.test(html) && /\/authors/.test(read('functions/sitemap-profiles.xml.ts')));
  check('every public profile links to the Authors page', /\/authors">Authors<\/a>/.test(read('functions/api/lib/publicprofile.ts')));
  check('the admin has a switch for the program', /prof-part/.test(read('public/assets/admin.js')));
  check('the migration, the check and the npm script know the table', /program_members/.test(read('migrations/0010-authors-page.sql')) && /program_members/.test(read('scripts/db-check.sql')) && /0010-authors-page/.test(read('package.json')));
  check('nothing on the page or in its script says "pinned"', !/pinned/i.test(html) && !/pinned/i.test(js));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.error('\nFAILED:\n - ' + failed.join('\n - ')); process.exit(1); }
