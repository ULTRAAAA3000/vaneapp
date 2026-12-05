#!/usr/bin/env node
/**
 * The profile: the public page vaneapp.dev/@handle in a Threads / X layout, the networks the own-profile page lists, and the standalone
 * /profile page that replaced the dashboard tab (opened from the account in the header).   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as page from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { page, profiles } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

function make() {
  const db = new DatabaseSync(':memory:');
  db.exec(read('schema.sql'));
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  return { db, env: { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk } } };
}

const base = {
  handle: 'artem', name: 'Artem', bio: 'Builds things.\nSecond line.', avatar: 'https://vaneapp.dev/api/media/a1', background: 'https://vaneapp.dev/api/media/b1',
  links: [{ label: 'My site', url: 'https://example.com' }], similar: [{ handle: 'anna', name: 'Anna', avatar: null }], site: 'https://vaneapp.dev',
};

console.log('\nThe public page, Threads / X layout');
{
  const html = page.renderProfile(base);
  check('a banner on top and the picture over it, then name and @handle', /class="cover"/.test(html) && /class="avatar"/.test(html) && html.indexOf('class="cover"') < html.indexOf('class="avatar"') && /<h1>Artem<\/h1>/.test(html) && /class="handle">@artem</.test(html));
  check('the banner is the background picture when there is one', html.includes(`url('https://vaneapp.dev/api/media/b1')`));
  check('a sticky top bar with the name and a way back', /class="top"/.test(html) && /class="back"/.test(html));
  check('the bio keeps its line breaks', /white-space:pre-wrap/.test(html) && html.includes('Builds things.\nSecond line.'));
  check('links are blue rows with an icon, opened safely', /class="lnk"[^>]*rel="noopener noreferrer ugc nofollow"/.test(html) && /<svg/.test(html.slice(html.indexOf('class="lnk"'))) && html.includes('My site'));
  check('similar authors are small cards: one link to the profile, the name inside', /class="sc" data-h="anna"><a class="sl" href="\/@anna"/.test(html) && /<b>Anna/.test(html));
  check('a call to action to create your own', /login\?mode=register/.test(html));
  check('search engines get the canonical address and the profile data', /rel="canonical" href="https:\/\/vaneapp\.dev\/@artem"/.test(html) && /"@type":"ProfilePage"/.test(html) && /og:type" content="profile"/.test(html));

  const bare = page.renderProfile({ ...base, avatar: null, background: null, bio: '', links: [], similar: [] });
  check('no picture: a letter in the circle; no banner: the gradient, no image', /class="avatar ph"[^>]*>A</.test(bare) && !/url\(/.test(bare.slice(bare.indexOf('class="cover"'), bare.indexOf('role="img"'))));
  check('no bio, links or similar authors: those blocks are left out', !/class="bio"/.test(bare.replace(/\.bio\{[^}]*\}/, '')) && !/class="meta"/.test(bare) && !/Similar authors/.test(bare));

  const evil = page.renderProfile({ ...base, name: '<script>alert(1)</script>', bio: '"><img src=x onerror=alert(1)>', links: [{ label: '<b>x</b>', url: 'https://e.com/?a="b"' }] });
  check('nothing a person types can add markup to the page', !/<script>alert/.test(evil) && !/<img src=x/.test(evil) && !/<b>x<\/b>/.test(evil));
  check('the page keeps its strict content security policy', /Content-Security-Policy/.test(read('functions/api/lib/publicprofile.ts')) && /default-src 'none'/.test(read('functions/api/lib/publicprofile.ts')));
}

console.log('\nThe whole public route');
{
  const { env, db } = make();
  db.prepare(`INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')`).run();
  db.prepare(`INSERT INTO profiles (user_id, handle, name, bio, links, enabled) VALUES ('u1', 'artem', 'Artem', 'hi', '[{"label":"Site","url":"https://example.com"}]', 1)`).run();
  const noChannel = await page.profilePage(env, 'artem');
  check('enabled but no channel connected: not found, not indexed', noChannel.status === 404 && /noindex/.test(noChannel.headers.get('X-Robots-Tag') || ''));
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c1', 'u1', 'telegram', '@a', 'x')`).run();
  const live = await page.profilePage(env, 'ARTEM');
  const body = await live.text();
  check('with a channel it is live, in the new layout', live.status === 200 && /class="cover"/.test(body) && /@artem/.test(body));
  db.prepare(`UPDATE profiles SET enabled = 0`).run();
  check('hidden: not found again', (await page.profilePage(env, 'artem')).status === 404);
  check('a handle that cannot exist: not found', (await page.profilePage(env, 'no way!')).status === 404);
}

console.log('\nThe networks on the own page');
{
  const { env, db } = make();
  db.prepare(`INSERT INTO users (id, email) VALUES ('u1', 'a@example.com'), ('u2', 'b@example.com')`).run();
  const ch = (id, user, type, active) => db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?1, ?2, ?3, 'x', 'x', ?4)`).run(id, user, type, active);
  ch('1', 'u1', 'telegram', 1); ch('2', 'u1', 'telegram', 1); ch('3', 'u1', 'bluesky', 1); ch('4', 'u1', 'mastodon', 0); ch('5', 'u2', 'discord', 1);
  const nets = await profiles.connectedNetworks(env, 'u1');
  check('one entry per network, even with two channels on it', nets.length === 2 && nets.filter((n) => n.type === 'telegram').length === 1);
  check('a switched-off channel is not listed, and nobody else\'s either', !nets.some((n) => n.type === 'mastodon' || n.type === 'discord'));
  check('each entry has a readable name', nets.every((n) => typeof n.name === 'string' && n.name.length > 0));
  check('nothing connected: an empty list', (await profiles.connectedNetworks(env, 'nobody')).length === 0);
  check('the profile API returns them', /networks: await connectedNetworks\(env, auth\.userId\)/.test(read('functions/api/profile/index.ts')));
}

console.log('\nThe /profile page replaced the dashboard tab');
{
  const app = read('public/app.html'), studio = read('public/studio.html'), pg = read('public/profile.html'), js = read('public/assets/profile.js');
  check('the dashboard has no Public profile tab or view any more', !/data-tab="profile"/.test(app) && !/id="viewProfile"/.test(app) && !/profile\.js/.test(app));
  check('the account in the header of the dashboard and of Studio opens /profile', /id="accountChip" href="\/profile"/.test(app) && /id="accountChip" href="\/profile"/.test(studio));
  check('/profile is its own page, kept out of search engines', /<title>Profile — Vane<\/title>/.test(pg) && /noindex, nofollow/.test(pg) && /\/profile\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow/.test(read('public/_headers')));
  check('it has the banner, the big picture, name, handle, bio, links and networks', ['id="cover"', 'id="pAvatar"', 'id="pName"', 'id="pHandle"', 'id="pBio"', 'id="pLinks"', 'id="pNets"'].every((x) => pg.includes(x)));
  check('Edit profile opens a dialog with every setting: picture, banner, name, handle, bio, links, visibility',
    ['id="editBtn"', 'id="editOv"', 'id="eAvatarBtn"', 'id="eBannerBtn"', 'id="eName"', 'id="eHandle"', 'id="eBio"', 'id="eLinks"', 'id="eEnabled"', 'id="editSave"'].every((x) => pg.includes(x)));
  check('it has a back button, a way to open the public page and to copy its link', ['id="backBtn"', 'id="openBtn"', 'id="copyBtn"'].every((x) => pg.includes(x)));
  check('the page script is valid and saves through the profile API', (() => { try { new vm.Script(js); return true; } catch { return false; } })() && /'PUT', '\/api\/profile'/.test(js) && /'GET', '\/api\/profile'/.test(js));
  check('the module switch still works: a switched-off module shows a message', /id="unavailable"/.test(pg) && /unavailable/.test(js));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
