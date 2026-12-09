#!/usr/bin/env node
/**
 * Which profiles can be seen in a browser and which are indexed (admin → Profiles): the flags the admin list gives, the filters, the title and
 * description it shows, and the preview page. The admin's "indexed" is checked against what the public page and the sitemap really do.
 * Real code and the real schema.sql (in-memory SQLite); only the admin sign-in check is replaced by "allowed".   npm run test:unit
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
  `export * as preview from '${root}/functions/api/admin/profile-preview.ts';`,
  `export * as meta from '${root}/functions/api/lib/profilemeta.ts';`,
  `export * as vis from '${root}/functions/api/lib/profileindex.ts';`,
  `export * as sitemap from '${root}/functions/sitemap-profiles.xml.ts';`,
  `export * as interests from '${root}/functions/api/lib/interests.ts';`,
].join('\n'));
const stubAdmin = { name: 'stub-admin', setup(b) { b.onResolve({ filter: /\/lib\/admin$/ }, () => ({ path: join(dir, 'admin-stub.ts') })); } };
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent', plugins: [stubAdmin] });
const { promo, profiles, pub, admin, preview, meta, vis, sitemap, interests } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const U4 = '44444444-4444-4444-8444-444444444444';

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
  const U5 = '55555555-5555-4555-8555-555555555555';
  db.exec(`INSERT INTO users (id, email, name) VALUES ('${U1}', 'anna@example.com', 'Anna'), ('${U2}', 'boris@example.com', 'Boris'), ('${U3}', 'carl@example.com', 'Carl'), ('${U4}', 'dana@example.com', 'Dana'), ('${U5}', 'eve@example.com', 'Eve')`);
  const author = (id, handle, name, { enabled = 1, channel = true, bio = 'Writes things.' } = {}) => {
    db.prepare(`INSERT INTO profiles (user_id, handle, name, bio, links, enabled) VALUES (?, ?, ?, ?, '[]', ?)`).run(id, handle, name, bio, enabled);
    if (channel) db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${id}`, id);
  };
  author(U1, 'anna', 'Anna', { bio: 'Anna writes about   cooking\nand travel.' });   // live and searchable
  author(U2, 'boris', 'Boris');                                      // live, but the author switched search off
  author(U3, 'carl', 'Carl');                                        // live, but hidden by the admin
  author(U4, 'dana', 'Dana', { enabled: 0 });                        // the author switched the page off
  author(U5, 'eve', 'Eve', { channel: false, bio: '' });             // no connected channel, no bio
  db.prepare(`INSERT INTO profile_feed_prefs (user_id, show_in_search) VALUES (?, 0)`).run(U2);
  return { db, env };
}

async function adminCall(env, { method = 'GET', query = '' } = {}) {
  const req = new Request(`https://vaneapp.dev/api/admin/profiles${query}`, { method });
  const res = method === 'GET' ? await admin.onRequestGet({ request: req, env, params: {}, waitUntil() {} }) : await admin.onRequest({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}
async function previewCall(env, handle, method = 'GET') {
  const req = new Request(`https://vaneapp.dev/api/admin/profile-preview${handle === undefined ? '' : `?handle=${encodeURIComponent(handle)}`}`, { method });
  const res = method === 'GET' ? await preview.onRequestGet({ request: req, env, params: {}, waitUntil() {} }) : await preview.onRequest({ request: req, env, params: {}, waitUntil() {} });
  return { status: res.status, headers: res.headers, text: await res.text() };
}
const by = (data, h) => data.profiles.find((p) => p.handle === h);
const metaOf = (html, name) => (html.match(new RegExp(`<meta name="${name}" content="([^"]*)"`)) ?? [])[1];

console.log('\nThe rule, written once');
{
  const ok = { enabled: true, channels: 2, hidden: false, searchable: true };
  check('a switched-on profile with a channel is visible and indexed', JSON.stringify(vis.visibility(ok)) === JSON.stringify({ visible: true, indexed: true, why: [], searchOff: false }));
  check('search off: visible, not indexed', (() => { const v = vis.visibility({ ...ok, searchable: false }); return v.visible && !v.indexed && v.searchOff && !v.why.length; })());
  check('switched off by the author: not visible, so not indexed either', (() => { const v = vis.visibility({ ...ok, enabled: false }); return !v.visible && !v.indexed && v.why.join() === 'off' && !v.searchOff; })());
  check('no channel / hidden: the reasons are all given, the author’s first', vis.visibility({ enabled: false, channels: 0, hidden: true, searchable: true }).why.join() === 'off,no-channel,hidden');
  check('a profile nobody can see is not "search off", whatever the switch says', !vis.visibility({ ...ok, enabled: false, searchable: false }).searchOff);
}

console.log('\nThe admin list');
{
  const { db, env } = make();
  await promo.setPromo(env, U3, { hidden: true });
  const r = await adminCall(env);
  const d = r.data;
  check('the list answers and has everybody', r.status === 200 && d.ok && d.profiles.length === 5, JSON.stringify(d).slice(0, 200));
  const a = by(d, 'anna'), b = by(d, 'boris'), c = by(d, 'carl'), dn = by(d, 'dana'), e = by(d, 'eve');
  check('anna: visible and indexed', a.live && a.indexed && !a.searchOff && a.why.length === 0);
  check('boris: visible, not indexed (the author switched search off)', b.live && !b.indexed && b.searchOff && b.why.length === 0);
  check('carl: hidden by the admin, so not visible and not indexed', !c.live && !c.indexed && !c.searchOff && c.why.join() === 'hidden');
  check('dana: switched off by the author', !dn.live && !dn.indexed && dn.why.join() === 'off');
  check('eve: no connected channel', !e.live && !e.indexed && e.why.join() === 'no-channel');
  check('the totals: 5 profiles, 2 visible, 1 indexed, 1 visible but not indexed, 3 nobody can see', JSON.stringify([d.totals.profiles, d.totals.live, d.totals.indexed, d.totals.unindexed, d.totals.offline]) === '[5,2,1,1,3]', JSON.stringify(d.totals));

  // what a search result shows, from the same function as the page
  check('the meta is the title, the description (one line, trimmed), the address and a picture', a.meta.title === 'Anna (@anna) on Vane' && a.meta.description === 'Anna writes about cooking and travel.' && a.meta.url === 'https://vaneapp.dev/@anna' && a.meta.image === 'https://vaneapp.dev/assets/og.png', JSON.stringify(a.meta));
  check('no bio: the text a search engine would show instead', e.meta.description === 'Eve publishes on multiple networks, all in one place.');
  check('the meta is the same function the page uses', JSON.stringify(a.meta) === JSON.stringify(meta.profileMeta({ handle: 'anna', name: 'Anna', bio: 'Anna writes about   cooking\nand travel.', site: 'https://vaneapp.dev' })));

  // the admin's "indexed" is what the page and the sitemap really do
  const xml = await (await sitemap.onRequestGet({ env })).text();
  for (const p of d.profiles) {
    const page = await pub.profilePage(env, p.handle);
    const html = await page.text();
    const inMap = xml.includes(`/@${p.handle}<`);
    const noindex = page.status !== 200 || /noindex/i.test(page.headers.get('x-robots-tag') ?? '') || /<meta name="robots" content="noindex/.test(html);
    check(`${p.handle}: "visible" is a page that opens, "indexed" is in the sitemap and has no noindex`, (page.status === 200) === p.live && inMap === p.indexed && (!noindex) === p.indexed, JSON.stringify({ status: page.status, inMap, noindex, live: p.live, indexed: p.indexed }));
  }
  const live = await (await pub.profilePage(env, 'anna')).text();
  check('the title and description of the real page are the ones the admin shows', /<title>Anna \(@anna\) on Vane<\/title>/.test(live) && metaOf(live, 'description') === a.meta.description);

  // filters
  const ids = async (view) => (await adminCall(env, { query: `?view=${view}` })).data.profiles.map((p) => p.handle).sort().join();
  check('view=visible: everybody whose page opens', (await ids('visible')) === 'anna,boris');
  check('view=indexed: only the indexed ones', (await ids('indexed')) === 'anna');
  check('view=unindexed: visible but search is off', (await ids('unindexed')) === 'boris');
  check('view=offline: nobody can see them', (await ids('offline')) === 'carl,dana,eve');
  const f = (await adminCall(env, { query: '?view=offline' })).data;
  check('the count and the paging follow the filter, the totals do not', f.total === 3 && f.totals.profiles === 5, JSON.stringify([f.total, f.totals.profiles]));
  check('a filter and a search work together', (await adminCall(env, { query: '?view=offline&q=dana' })).data.profiles.length === 1 && (await adminCall(env, { query: '?view=indexed&q=dana' })).data.profiles.length === 0);
  check('an unknown view is no filter', (await adminCall(env, { query: '?view=whatever' })).data.profiles.length === 5);

  // the author turns search off: it follows at once
  db.prepare(`INSERT INTO profile_feed_prefs (user_id, show_in_search) VALUES (?, 0) ON CONFLICT(user_id) DO UPDATE SET show_in_search = 0`).run(U1);
  check('when the author switches search off the profile is not indexed any more', by((await adminCall(env)).data, 'anna').searchOff === true && (await ids('indexed')) === '');
}

console.log('\nThe preview page');
{
  const { env } = make();
  await promo.setPromo(env, U3, { hidden: true });
  const live = await previewCall(env, 'anna');
  check('a live profile: the page as it renders, 200', live.status === 200 && /<title>Anna \(@anna\) on Vane<\/title>/.test(live.text) && live.text.includes('Anna'));
  check('no ribbon on a profile that is fine', !live.text.includes('Preview only') && !live.text.includes('Visible to visitors, but'));
  check('it can be framed by the admin only, is never cached and never indexed', /frame-ancestors 'self'/.test(live.headers.get('content-security-policy')) && live.headers.get('cache-control') === 'no-store' && /noindex/.test(live.headers.get('x-robots-tag')));
  const real = await (await pub.profilePage(env, 'anna')).text();
  check('it is the same page as the public one (apart from the new-tab base)', live.text.replace('<base target="_blank">', '') === real);
  check('links in it open in a new tab, which the page may allow', live.text.includes('<head><base target="_blank">') && /base-uri 'self'/.test(live.headers.get('content-security-policy')));
  const off = await previewCall(env, 'dana');
  check('a profile that visitors get a 404 for can still be previewed, with the reason', off.status === 200 && off.text.includes('Preview only') && off.text.includes('the author switched the page off') && /<title>Dana \(@dana\) on Vane<\/title>/.test(off.text));
  check('and the public page really is a 404', (await pub.profilePage(env, 'dana')).status === 404);
  const eve = await previewCall(env, 'eve');
  check('every reason that applies is named', eve.text.includes('no connected channel'));
  const carl = await previewCall(env, 'carl');
  check('hidden by an admin is named', carl.text.includes('an admin hid it'));
  const boris = await previewCall(env, 'boris');
  check('visible but not indexed: a ribbon says search engines are told not to list it', boris.status === 200 && boris.text.includes('search engines are told not to list it'));
  check('the ribbon is in the page once, at the end', (off.text.match(/Preview only/g) ?? []).length === 1 && off.text.indexOf('Preview only') > off.text.indexOf('</section>') && /<\/div>\s*<\/body>/i.test(off.text));
  check('a handle that does not exist: 404', (await previewCall(env, 'nobody')).status === 404);
  check('no handle or a bad one: 400', (await previewCall(env)).status === 400 && (await previewCall(env, 'a b')).status === 400);
  check('only GET', (await previewCall(env, 'anna', 'POST')).status === 405);
  const { db: db2, env: env2 } = make();
  db2.prepare(`UPDATE profiles SET bio = ?, name = ? WHERE user_id = ?`).run('<script>alert(1)</script> <img src=x onerror=alert(2)>', 'Ann <b>A</b>', U1);
  const evil = await previewCall(env2, 'anna');
  check('a bio and a name with markup are shown as text, in the preview and in the admin list', !evil.text.includes('<script>alert(1)') && !evil.text.includes('<img src=x') && evil.text.includes('&lt;script&gt;alert(1)') && evil.text.includes('Ann &lt;b&gt;A&lt;/b&gt;'));
  const evilList = (await adminCall(env2)).data;
  check('the admin list carries them as plain strings (the admin page escapes them)', typeof by(evilList, 'anna').meta.description === 'string' && by(evilList, 'anna').meta.title.includes('Ann <b>A</b>'));
}

console.log('\nAn older database (no search switch yet)');
{
  const { db, env } = make();
  db.exec('DROP TABLE profile_feed_prefs');
  const r = await adminCall(env);
  check('the list still works and everybody who is visible is searchable', r.status === 200 && by(r.data, 'boris').indexed === true && r.data.totals.unindexed === 0, JSON.stringify(r.data && r.data.totals));
  check('the filters still work', (await adminCall(env, { query: '?view=indexed' })).data.profiles.length === 3);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
