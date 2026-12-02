#!/usr/bin/env node
/**
 * Profile links: the network catalog (server), what the editor makes of a typed username or pasted link (client), the links the API
 * accepts / refuses and how clearly, and the links offered from connected channels. Real code, real schema.sql (in-memory SQLite).
 *   npm run test:unit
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
  `export * as links from '${root}/functions/api/lib/profilelinks.ts';`,
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
  `export * as api from '${root}/functions/api/profile/index.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { links, profiles, api, pub, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

function make() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  db.exec(`INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')`);
  return { db, env: { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk } } };
}
async function call(env, handler, { method = 'PUT', body } = {}) {
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), 'u1');
  const req = new Request('https://vaneapp.dev/api/profile', {
    method,
    headers: { 'content-type': 'application/json', cookie: `vane_session=${t}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}

// the browser module, run the way the page loads it
const ctx = { Vane: {}, window: null, URL };   // a browser has URL; a bare vm context does not
ctx.window = ctx;
vm.runInNewContext(read('public/assets/profile-links.js'), ctx);
const PL = ctx.Vane.profileLinks;
PL.init(JSON.parse(JSON.stringify(links.platformCatalog())));
const resolve = (id, v) => PL.resolve(id, v);

console.log('\nThe network catalog');
{
  const ICONS = JSON.parse(read('scripts/net-icons.json'));
  check('every network that net-icons.json has uses the very same glyph', Object.entries(ICONS).filter(([k]) => links.platformById(k)).every(([k, v]) => links.platformById(k).d === v.d));
  check('X, TikTok, Pinterest and GitHub are in it too', ['x', 'tiktok', 'pinterest', 'github'].every((k) => links.platformById(k)?.d.length > 50));
  check('a username network has a base address, a prefix and a username pattern; the others need a full address', links.LINK_PLATFORMS.every((p) => p.kind === 'user' ? p.base && p.prefix && p.pattern : !p.base));
  check('every prefix is the base address without https://www.', links.LINK_PLATFORMS.filter((p) => p.kind === 'user').every((p) => p.base.replace(/^https:\/\/(www\.)?/, '') === p.prefix));
  check('every network has a brand colour for its icon tile', [...links.LINK_PLATFORMS, links.WEBSITE].every((p) => /^#[0-9A-F]{6}$/i.test(p.color)) && JSON.parse(JSON.stringify(links.platformCatalog())).every((p) => /^#[0-9A-F]{6}$/i.test(p.color)));
  check('there is a Website entry for everything else', links.platformById('website')?.kind === 'url');
  check('an address is recognised by its host', links.platformOf('https://www.instagram.com/a').id === 'instagram' && links.platformOf('https://twitter.com/a').id === 'x' && links.platformOf('https://youtu.be/xyz').id === 'youtube' && links.platformOf('https://threads.net/@a').id === 'threads' && links.platformOf('https://example.com').id === 'website');
  check('the catalog is plain JSON for the browser (regular expressions as their source)', JSON.parse(JSON.stringify(links.platformCatalog())).every((p) => typeof p.hosts === 'string' && (p.pattern === null || typeof p.pattern === 'string')));
}

console.log('\nWhat the server accepts');
{
  const ok = (v) => profiles.parseLinks([{ url: v }]);
  check('a full https link is kept', ok('https://instagram.com/artem').links[0].url === 'https://instagram.com/artem');
  check('a bare address with no scheme gets https', ok('instagram.com/artem').links[0]?.url === 'https://instagram.com/artem' && ok('//t.me/artem').links[0]?.url === 'https://t.me/artem');
  check('and is named after its network', ok('instagram.com/artem').links[0].label === 'Instagram' && ok('https://my-blog.dev').links[0].label === 'Website');
  check('a label the person gave wins', profiles.parseLinks([{ label: 'My shop', url: 'https://example.com/shop' }]).links[0].label === 'My shop');
  check('plain http:// is still refused, and the message says what to do', /https:\/\//.test(ok('http://example.com').problem ?? '') && ok('http://example.com').links.length === 0);
  check('javascript:, mailto: and data: are refused', ['javascript:alert(1)', 'mailto:a@b.co', 'data:text/html,hi'].every((v) => !!ok(v).problem));
  check('localhost, IP addresses and Vane itself are refused', ['https://localhost/a', 'https://10.0.0.1/a', 'https://127.0.0.1', 'https://vaneapp.dev/@x'].every((v) => !!ok(v).problem));
  check('a bare username is refused with a message that shows what was typed', /“@artem”/.test(ok('@artem').problem ?? '') && /Link 1/.test(ok('@artem').problem ?? ''));
  const two = profiles.parseLinks([{ url: 'https://example.com' }, { url: 'nonsense' }]);
  check('the message names which link is wrong', /^Link 2/.test(two.problem ?? ''), two.problem);
  const dup = profiles.parseLinks([{ url: 'https://instagram.com/a' }, { url: 'instagram.com/A/' }, { url: 'https://x.com/a' }]);
  check('the same address twice is saved once', dup.links.length === 2, JSON.stringify(dup));
  check('the limit of 8 is unchanged', profiles.parseLinks(Array.from({ length: 9 }, (_, i) => ({ url: `https://example${i}.com/` }))).problem === 'Up to 8 links.');
}

console.log('\nWhat the editor makes of what is typed');
{
  check('a username on Instagram', resolve('instagram', 'artem').url === 'https://instagram.com/artem');
  check('with a leading @', resolve('instagram', '@artem').url === 'https://instagram.com/artem');
  check('TikTok keeps the @ in the address', resolve('tiktok', 'artem').url === 'https://www.tiktok.com/@artem');
  check('X, Telegram, GitHub, LinkedIn', resolve('x', '@artem_k').url === 'https://x.com/artem_k' && resolve('telegram', 'vane_dev').url === 'https://t.me/vane_dev' && resolve('github', 'ULTRAAAA3000').url === 'https://github.com/ULTRAAAA3000' && resolve('linkedin', 'artem-k').url === 'https://www.linkedin.com/in/artem-k');
  check('a Bluesky handle with dots is a handle, not a web address', resolve('bluesky', 'artem.bsky.social').url === 'https://bsky.app/profile/artem.bsky.social' && resolve('bluesky', 'artem').error !== '');
  check('a full link is used as is', resolve('instagram', 'https://www.instagram.com/artem/').url === 'https://www.instagram.com/artem/');
  check('a link without the scheme gets https', resolve('instagram', 'instagram.com/artem').url === 'https://instagram.com/artem');
  check('http:// is shown and sent as https://', resolve('website', 'http://example.com/a').url === 'https://example.com/a');
  check('a link of another network switches the row to that network', resolve('website', 'https://github.com/artem').platform === 'github' && resolve('instagram', 'https://t.me/artem').platform === 'telegram');
  check('a link to an unknown site is a website', resolve('instagram', 'https://example.org/me').platform === 'website');
  check('an unknown Mastodon server stays Mastodon', resolve('mastodon', 'https://infosec.exchange/@me').platform === 'mastodon');
  check('@me@server for Mastodon becomes the profile address', resolve('mastodon', '@me@mastodon.social').url === 'https://mastodon.social/@me');
  check('a website needs a real domain', resolve('website', 'hello').error !== '' && resolve('website', 'my site.com').error !== '' && resolve('website', 'my-site.com').url === 'https://my-site.com');
  check('a bad username says so, naming the network', /Instagram/.test(resolve('instagram', 'not a name!').error));
  check('an empty field is no error and no link', resolve('instagram', '  ').error === '' && resolve('instagram', '').url === '');
  check('a saved address is shown as just the username', PL.valueOf('instagram', 'https://instagram.com/artem/') === 'artem' && PL.valueOf('instagram', 'https://example.com/x') === 'https://example.com/x' && PL.valueOf('website', 'https://example.com') === 'https://example.com');
  check('everything the editor builds, the server accepts', [['instagram', 'a.b_c'], ['tiktok', 'a.b'], ['x', 'a_b'], ['youtube', 'artem-dev'], ['telegram', 'vane_dev'], ['threads', 'a.b'], ['bluesky', 'a.bsky.social'], ['linkedin', 'artem-k'], ['facebook', 'artem.k'], ['pinterest', 'artem_k'], ['github', 'a-b'], ['reddit', 'artem_k'], ['devto', 'artem'], ['hashnode', 'artem'], ['mastodon', '@a@mastodon.social']]
    .every(([id, v]) => { const r = resolve(id, v); return !r.error && profiles.parseLinks([{ url: r.url }]).problem === null; }));
}

console.log('\nLinks offered from the connected channels');
{
  const s = (rows) => links.suggestLinks(rows);
  check('a public Telegram @username', s([{ type: 'telegram', name: '@vane_dev' }])[0]?.url === 'https://t.me/vane_dev');
  check('a Bluesky handle', s([{ type: 'bluesky', name: '@Artem.bsky.social' }])[0]?.url === 'https://bsky.app/profile/artem.bsky.social');
  check('a Mastodon account', s([{ type: 'mastodon', name: '@artem@mastodon.social' }])[0]?.url === 'https://mastodon.social/@artem');
  check('a Threads and an X username', s([{ type: 'threads', name: '@artem' }, { type: 'x', name: '@artem_k' }]).map((x) => x.url).join() === 'https://www.threads.com/@artem,https://x.com/artem_k');
  check('a label that is not a username gives nothing (a chat title, a webhook, a person\'s name)', s([{ type: 'telegram', name: 'My team chat' }, { type: 'discord', name: 'Announcements' }, { type: 'linkedin', name: 'Artem K' }, { type: 'bluesky', name: 'My Bluesky' }]).length === 0);
  check('one suggestion per network', s([{ type: 'telegram', name: '@first_one' }, { type: 'telegram', name: '@second_one' }]).length === 1);
  check('every suggestion is something the server accepts', s([{ type: 'telegram', name: '@vane_dev' }, { type: 'mastodon', name: '@a@mastodon.social' }, { type: 'x', name: '@a' }]).every((x) => profiles.parseLinks([{ url: x.url }]).problem === null));
}

console.log('\nThe routes');
{
  const { db, env } = make();
  const g = await call(env, api.onRequestGet, { method: 'GET' });
  check('GET hands the editor the network list', g.status === 200 && g.data.platforms.length >= 17 && g.data.platforms.some((p) => p.id === 'website'));
  check('and no suggestions while nothing is connected', Array.isArray(g.data.suggestions) && g.data.suggestions.length === 0);
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c1', 'u1', 'telegram', '@vane_dev', 'x'), ('c2', 'u1', 'discord', 'Team', 'x')`).run();
  const g2 = await call(env, api.onRequestGet, { method: 'GET' });
  check('a connected channel with a public username is suggested; a webhook-like one is not', g2.data.suggestions.length === 1 && g2.data.suggestions[0].url === 'https://t.me/vane_dev' && g2.data.suggestions[0].name === 'Telegram');

  const put = (body) => call(env, api.onRequestPut, { body: { handle: 'artem', name: 'Artem', bio: '', ...body } });
  const bare = await put({ links: [{ label: '', url: 'instagram.com/artem' }, { url: 'https://github.com/artem' }] });
  check('a link typed without https:// now saves', bare.status === 200 && bare.data.profile.links.length === 2 && bare.data.profile.links[0].url === 'https://instagram.com/artem', JSON.stringify(bare.data));
  check('each saved link says which network it is, for the icon', bare.data.profile.links.map((l) => l.network).join() === 'instagram,github');
  const bad = await put({ links: [{ url: 'https://example.com' }, { url: '@artem' }] });
  check('a wrong link: 400 bad_links naming the link, and nothing is half-saved', bad.status === 400 && bad.data.code === 'bad_links' && /^Link 2/.test(bad.data.error) && (await call(env, api.onRequestGet, { method: 'GET' })).data.profile.links.length === 2, JSON.stringify(bad.data));
}

console.log('\nThe public page shows each link with its network\'s mark');
{
  const html = pub.renderProfile({ handle: 'a', name: 'A', bio: '', avatar: null, background: null, similar: [], site: 'https://vaneapp.dev',
    links: [{ label: 'Instagram', url: 'https://instagram.com/a' }, { label: 'My blog', url: 'https://example.com' }] });
  const rows = html.split('class="lnk"').slice(1);
  check('a known network gets its brand glyph (filled)', rows[0].includes(`d="${links.platformById('instagram').d}"`) && /fill="currentColor"/.test(rows[0]));
  check('an unknown site gets the chain link', rows[1].includes(`d="${links.WEBSITE_GLYPH}"`) && /stroke="currentColor"/.test(rows[1]));
  check('links are still opened safely', rows.every((r) => /rel="noopener noreferrer ugc nofollow"/.test(r)));
}

console.log('\nThe editor page');
{
  const pg = read('public/profile.html'), js = read('public/assets/profile.js');
  check('the page loads the link module before its own script', pg.indexOf('/assets/profile-links.js') > 0 && pg.indexOf('/assets/profile-links.js') < pg.indexOf('/assets/profile.js'));
  check('the handle hint matches what the server accepts (no dots)', !/dots/.test(pg) && /lowercase letters, numbers, “_” and “-”/.test(pg) && profiles.handleProblem('a.b') !== null);
  check('the links section has its picker, the suggestions and the list', ['id="ePicker"', 'id="eSuggest"', 'id="eLinks"', 'id="eLinkN"'].every((x) => pg.includes(x)));
  check('the visibility option is a switch that keeps its id', /id="eEnabled" type="checkbox" role="switch"/.test(pg));
  check('the script reads the list and the suggestions from the API and nothing is typed twice', /pr\.data\.platforms/.test(js) && /pr\.data\.suggestions/.test(js) && !/GUESS|instagram\.com/.test(js));
  check('a wrong link stops the save and is shown on its own row', /Fix the highlighted link/.test(js) && /paintMsg\(i\)/.test(js));
}

console.log('\nThe setting around the form');
{
  const pg = read('public/profile.html'), js = read('public/assets/profile.js');
  const ov = pg.match(/\.pf-ov \{[^}]*\}/)[0];
  check('the backdrop is the site\'s dark, blurred one, not the grey-blue scrim of X', /rgba\(3,4,7/.test(ov) && /backdrop-filter: blur/.test(ov) && !/91, ?112, ?131/.test(pg));
  check('the banner, the avatar and the cover have gradients, not a flat grey', !/#2a2d33/.test(pg + js) && /\.pf-banner::before/.test(pg) && /\.pf-dav \{[^}]*linear-gradient/.test(pg));
  check('the page behind a dialog (editor, followers list) is switched off while it is open, and back on after', (js.match(/\$\('app'\)\.inert = true/g) || []).length === 2 && (js.match(/\$\('app'\)\.inert = false/g) || []).length === 2);   // the editor and the followers list
  check('a picture replaces the gradient (has-img) in the page and in the editor', (js.match(/classList\.toggle\('has-img'/g) || []).length === 2 && /\.has-img::before \{ display: none/.test(pg));
  check('icons take their brand colour from one place', /--c:/.test(js) && /\.pf-li \{[^}]*var\(--c/.test(pg) && /\.pf-lnk svg \{[^}]*var\(--c/.test(pg));
  check('motion is switched off for people who ask for less', /prefers-reduced-motion: reduce[\s\S]*animation: none/.test(pg));
  check('a pill or icon button with the hidden attribute really is hidden ("Show more" with nothing more)', /\.pf-pill\[hidden\]/.test(pg));
  check('no remote images or fonts were added (the page CSP stays as it is)', !/url\(['"]?https?:/.test(pg));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
