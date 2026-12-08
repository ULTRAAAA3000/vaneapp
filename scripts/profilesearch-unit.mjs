#!/usr/bin/env node
/**
 * "Show my page in search engines": the author's switch for Google and the other engines (lib/profilesearch.ts).
 * On: the public page /@handle is indexable (title with the name and the handle, structured data) and is in /sitemap-profiles.xml.
 * Off: noindex in a meta tag and in X-Robots-Tag, no structured data, out of the sitemap, out of the "Similar authors" cards of other
 * profiles; the page still opens and its link previews stay. A database without the column behaves as "on" and refuses to save "off".
 * Real code and the real schema.sql (in-memory SQLite).   npm run test:unit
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
  `export * as ps from '${root}/functions/api/lib/profilesearch.ts';`,
  `export * as page from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as sitemap from '${root}/functions/sitemap-profiles.xml.ts';`,
  `export * as api from '${root}/functions/api/profile/index.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ps, page, sitemap, api, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
console.error = () => {};

let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function fresh({ old = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  let schema = readFileSync('schema.sql', 'utf8');
  if (old) schema = schema.replace(/\s*show_in_search\s+INTEGER NOT NULL DEFAULT 1 CHECK \(show_in_search IN \(0, 1\)\),/, '');
  db.exec(schema);
  const wrap = (sql) => { let args = []; const st = {
    bind(...a) { args = a; return st; },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
  }; return st; };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: wrap, async batch(list) { return Promise.all(list.map((s) => s.all())); } } };
  for (const id of ['alice', 'bob', 'carol']) db.prepare(`INSERT INTO users (id, email) VALUES (?, ?)`).run(id, `${id}@example.com`);
  return { db, env };
}
const addChannel = (db, user, type) => db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, ?, '{}', 1)`).run(uuid(), user, type, `${type}-${user}`);
const addProfile = (db, user, handle, name) => db.prepare(`INSERT INTO profiles (user_id, handle, name, bio, enabled) VALUES (?, ?, ?, 'I write about cats', 1)`).run(user, handle, name);
/** alice and carol: live profiles on Telegram. bob: a profile without a channel (not live), no name. */
function world(o) {
  const w = fresh(o);
  addChannel(w.db, 'alice', 'telegram'); addProfile(w.db, 'alice', 'vizora', 'Vizora');
  addChannel(w.db, 'carol', 'telegram'); addProfile(w.db, 'carol', 'carol', 'Carol');
  addProfile(w.db, 'bob', 'bob', '');
  return w;
}
const open = async (env, path) => { const res = await page.profilePage(env, path.replace(/^\/@/, '').split('?')[0], path.includes('?') ? '?' + path.split('?')[1] : ''); return { status: res.status, text: await res.text(), headers: res.headers }; };
const urls = async (env) => [...(await (await sitemap.onRequestGet({ env })).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace('https://vaneapp.dev', ''));
async function call(env, { method = 'GET', user, body }) {
  const headers = { 'cf-connecting-ip': '203.0.113.7' };
  headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  if (method !== 'GET') { headers.origin = 'https://vaneapp.dev'; headers['sec-fetch-site'] = 'same-origin'; headers['content-type'] = 'application/json'; }
  const req = new Request('https://vaneapp.dev/api/profile', { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await (method === 'GET' ? api.onRequestGet : api.onRequestPut)({ request: req, env, params: {}, waitUntil() {} });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const putAlice = (env, extra = {}) => call(env, { method: 'PUT', user: 'alice', body: { handle: 'vizora', name: 'Vizora', bio: 'I write about cats', enabled: true, ...extra } });
const robots = (t) => /<meta name="robots" content="([^"]+)"/.exec(t)?.[1] ?? null;

console.log('The default: searchable');
{
  const { env } = world();
  check('no row: searchable', (await ps.showInSearch(env, 'alice')) === true);
  const p = await open(env, '/@vizora');
  check('the page opens and carries no noindex', p.status === 200 && robots(p.text) === null && !p.headers.get('x-robots-tag'));
  check('the title starts with the name, then the handle', /<title>Vizora \(@vizora\) on Vane<\/title>/.test(p.text));
  const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(p.text)[1]);
  check('structured data: a ProfilePage of a Person with the address and the handle', ld['@type'] === 'ProfilePage' && ld.url === 'https://vaneapp.dev/@vizora' && ld.mainEntity.name === 'Vizora' && ld.mainEntity.alternateName === '@vizora' && ld.mainEntity.url === ld.url);
  check('a profile with no name is titled by its handle', /<title>@bob on Vane<\/title>/.test(await (async () => { const r = await page.renderProfile({ handle: 'bob', name: '', bio: '', avatar: null, background: null, links: [], similar: [], site: 'https://vaneapp.dev', verified: false, followers: 0 }); return r; })()));
  check('the sitemap lists the live profiles (not the one without a channel)', (await urls(env)).filter((u) => u.startsWith('/@')).sort().join() === '/@carol,/@vizora');
  check('a tab and a later page stay noindex, as before', robots((await open(env, '/@vizora?tab=liked')).text) === 'noindex, follow' && robots((await open(env, '/@vizora?before=x')).text) === 'noindex, follow');
}

console.log('Switched off through the profile API');
{
  const { env, db } = world();
  const get0 = await call(env, { user: 'alice' });
  check('GET /api/profile says showInSearch: true by default', get0.data.profile.showInSearch === true);
  const put = await putAlice(env, { showInSearch: false });
  check('PUT showInSearch: false is saved and echoed', put.status === 200 && put.data.profile.showInSearch === false, JSON.stringify(put));
  check('GET shows it off', (await call(env, { user: 'alice' })).data.profile.showInSearch === false);
  check('stored as 0 in profile_feed_prefs', db.prepare("SELECT show_in_search s FROM profile_feed_prefs WHERE user_id = 'alice'").get().s === 0);

  const p = await open(env, '/@vizora');
  check('the page still opens (it is only kept out of search)', p.status === 200 && /<h1>Vizora/.test(p.text));
  check('noindex in the meta tag and in X-Robots-Tag', robots(p.text) === 'noindex, follow' && p.headers.get('x-robots-tag') === 'noindex');
  check('no structured data', !/application\/ld\+json/.test(p.text));
  check('link previews stay: og:title and og:image are still there', /property="og:title"/.test(p.text) && /property="og:image"/.test(p.text));
  check('out of the sitemap, the others stay', (await urls(env)).filter((u) => u.startsWith('/@')).join() === '/@carol');
  const other = await open(env, '/@carol');
  check('not offered as a "Similar authors" card on another profile', !other.text.includes('/@vizora') && robots(other.text) === null, other.text.match(/class="sl" href="[^"]+"/g)?.join());
  check('another author is not touched', (await ps.showInSearch(env, 'carol')) === true && robots(other.text) === null);

  const keep = await putAlice(env);
  check('a save that does not mention the switch leaves it as it was', keep.status === 200 && keep.data.profile.showInSearch === false);
  const back = await putAlice(env, { showInSearch: true });
  check('switched back on', back.data.profile.showInSearch === true && robots((await open(env, '/@vizora')).text) === null);
  check('back in the sitemap and in the cards', (await urls(env)).includes('/@vizora') && (await open(env, '/@carol')).text.includes('/@vizora'));
}

console.log('A database without the column yet');
{
  const { env, db } = world({ old: true });
  check('the column is really absent in this schema', !db.prepare("PRAGMA table_info(profile_feed_prefs)").all().some((c) => c.name === 'show_in_search'));
  check('everybody counts as searchable', (await ps.showInSearch(env, 'alice')) === true);
  check('the page renders and is indexable', robots((await open(env, '/@vizora')).text) === null);
  check('the sitemap still works and lists the live profiles', (await urls(env)).filter((u) => u.startsWith('/@')).sort().join() === '/@carol,/@vizora');
  check('"Similar authors" still works', (await open(env, '/@carol')).text.includes('/@vizora'));
  const put = await putAlice(env, { showInSearch: false, name: 'Renamed' });
  check('keeping the page out of search cannot be saved: 503 with the command to run', put.status === 503 && /db:migrate:profile-search/.test(put.data.error), JSON.stringify(put));
  check('and nothing else was saved either', db.prepare("SELECT name FROM profiles WHERE user_id = 'alice'").get().name === 'Vizora');
  const ok = await putAlice(env, { name: 'Renamed' });
  check('a save that does not touch the switch works as before', ok.status === 200 && ok.data.profile.name === 'Renamed');
  const form = await putAlice(env, { showInSearch: true, name: 'Renamed again' });
  check('the form sends the switch with every Save: "on" is accepted before the migration, so saving a profile keeps working', form.status === 200 && form.data.profile.name === 'Renamed again' && form.data.profile.showInSearch === true, JSON.stringify(form));
}

console.log('The migration and the form');
{
  const { db } = fresh();
  check('schema.sql: the column exists, default 1', db.prepare("PRAGMA table_info(profile_feed_prefs)").all().some((c) => c.name === 'show_in_search' && c.dflt_value === '1'));
  let bad = false; try { db.prepare("INSERT INTO profile_feed_prefs (user_id, show_in_search) VALUES ('alice', 2)").run(); } catch { bad = true; }
  check('only 0 and 1 are allowed', bad);
  // the migration on the old shape of the table
  const old = new DatabaseSync(':memory:');
  old.exec('CREATE TABLE users (id TEXT PRIMARY KEY); CREATE TABLE profile_feed_prefs (user_id TEXT PRIMARY KEY REFERENCES users(id), show_liked INTEGER NOT NULL DEFAULT 1, show_reposted INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL DEFAULT 0)');
  old.exec("INSERT INTO users VALUES ('a'); INSERT INTO profile_feed_prefs (user_id, show_liked) VALUES ('a', 0)");
  old.exec(readFileSync('migrations/0018-profile-search.sql', 'utf8'));
  check('the migration adds the column and every existing author stays searchable', old.prepare("SELECT show_in_search s, show_liked l FROM profile_feed_prefs").get().s === 1 && old.prepare("SELECT show_liked l FROM profile_feed_prefs").get().l === 0);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  check('npm run db:migrate:profile-search runs it', /0018-profile-search\.sql/.test(pkg.scripts['db:migrate:profile-search'] ?? ''));
  const html = readFileSync('public/profile.html', 'utf8');
  const js = readFileSync('public/assets/profile.js', 'utf8');
  check('Edit profile has the switch, in plain words', /id="eShowInSearch"/.test(html) && /Show my page in search engines/.test(html) && /Google/.test(html));
  check('the form reads and sends it', /\$\('eShowInSearch'\)\.checked = p\.showInSearch !== false/.test(js) && /showInSearch: \$\('eShowInSearch'\)\.checked/.test(js));
  check('"Public page" no longer promises indexing by itself', !/let search engines index it/.test(html));
}

if (failed.length) { console.log(`\n${failed.length} failed: ${failed.join('; ')}`); process.exit(1); }
console.log(`\n${passed} passed, 0 failed`);
