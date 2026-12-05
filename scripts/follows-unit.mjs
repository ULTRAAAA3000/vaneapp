#!/usr/bin/env node
/**
 * Follows between public profiles: the rules (a profile of your own, no self-follow, live profiles only), the lists and counts, the limits,
 * the Follow button on the public page and the "⋯" menu on /profile. On the REAL code and the REAL schema.sql (in-memory SQLite).
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as follows from '${root}/functions/api/lib/follows.ts';`,
  `export * as api from '${root}/functions/api/follows/index.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as modules from '${root}/functions/api/lib/modules.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { follows, api, pub, modules, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

/** u1 anna, u2 ben, u3 cleo (all live: enabled + a channel), u4 dan (has a profile that is switched off), u5 eve (no profile at all). */
function make({ withTable = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!withTable) db.exec('DROP TABLE profile_follows');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  for (const [id, handle, enabled, channel] of [['u1', 'anna', 1, 1], ['u2', 'ben', 1, 1], ['u3', 'cleo', 1, 1], ['u4', 'dan', 0, 1], ['u5', null, 0, 0]]) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(id, `${id}@example.com`);
    if (handle) db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, ?)').run(id, handle, handle.toUpperCase(), enabled);
    if (channel) db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${id}`, id);
  }
  return { db, env };
}

async function call(env, handler, { method = 'GET', body, user = 'u1', query = '' } = {}) {
  const headers = { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' };
  if (user) headers.cookie = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), user)}`;
  const req = new Request(`https://vaneapp.dev/api/follows${query}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data, headers: res.headers };
}
const get = (env, query, user = 'u1') => call(env, api.onRequestGet, { query, user });
const put = (env, handle, on, user = 'u1') => call(env, api.onRequestPut, { method: 'PUT', body: { handle, follow: on }, user });

console.log('\nRoutes: signed out and bad requests');
{
  const { env } = make();
  check('GET signed out: 401', (await call(env, api.onRequestGet, { user: null, query: '?handle=anna' })).status === 401);
  check('PUT signed out: 401', (await call(env, api.onRequestPut, { method: 'PUT', user: null, body: { handle: 'anna', follow: true } })).status === 401);
  check('another method: 405', (await call(env, api.onRequest, { method: 'DELETE' })).status === 405);
  check('PUT without follow: true or false: 400', (await call(env, api.onRequestPut, { method: 'PUT', body: { handle: 'anna' }, user: 'u2' })).status === 400);
  check('a body that is not an object: 400', (await call(env, api.onRequestPut, { method: 'PUT', body: [1], user: 'u2' })).status === 400);
  check('an unknown handle: 404', (await put(env, 'nobody', true, 'u2')).status === 404);
  check('a handle that cannot exist: 404', (await put(env, 'no way!', true, 'u2')).status === 404);
}

console.log('\nFollowing and unfollowing');
{
  const { env, db } = make();
  const r1 = await put(env, 'anna', true, 'u2');
  check('ben follows anna: ok, and the new number comes back', r1.status === 200 && r1.data.following === true && r1.data.followers === 1, JSON.stringify(r1.data));
  const again = await put(env, 'ANNA', true, 'u2');
  check('again (any case in the handle) is fine and stays one follow', again.status === 200 && again.data.followers === 1 && db.prepare('SELECT COUNT(*) AS n FROM profile_follows').get().n === 1);
  const self = await put(env, 'anna', true, 'u1');
  check('you cannot follow yourself', self.status === 400 && self.data.code === 'self', JSON.stringify(self.data));
  const noProfile = await put(env, 'anna', true, 'u5');
  check('without a profile of your own: 403 profile_required', noProfile.status === 403 && noProfile.data.code === 'profile_required', JSON.stringify(noProfile.data));
  const off = await put(env, 'dan', true, 'u2');
  check('a profile that is switched off cannot be followed: 404', off.status === 404);
  db.prepare('DELETE FROM channels WHERE user_id = ?').run('u3');
  check('nor one without a connected channel', (await put(env, 'cleo', true, 'u2')).status === 404);
  db.prepare('INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, ?, ?, 1)').run('c-u3b', 'u3', 'telegram', 'C', 'x');
  db.prepare('INSERT INTO profile_promos (user_id, hidden) VALUES (?, 1)').run('u3');
  check('nor one the admin hid', (await put(env, 'cleo', true, 'u2')).status === 404);
  db.prepare('DELETE FROM profile_promos WHERE user_id = ?').run('u3');
  check('hiding is undone: followable again', (await put(env, 'cleo', true, 'u2')).status === 200);

  const off2 = await put(env, 'anna', false, 'u2');
  check('unfollow: ok and the number drops', off2.status === 200 && off2.data.following === false && off2.data.followers === 0, JSON.stringify(off2.data));
  check('unfollowing someone you do not follow is fine too', (await put(env, 'anna', false, 'u2')).status === 200);
  await put(env, 'cleo', true, 'u2');
  db.prepare('UPDATE profiles SET enabled = 0 WHERE user_id = ?').run('u3');
  check('you can still unfollow a profile that went offline', (await put(env, 'cleo', false, 'u2')).status === 200 && db.prepare('SELECT COUNT(*) AS n FROM profile_follows WHERE follower_id = ?').get('u2').n === 0);
}

console.log('\nThe own channel of a page is not a connection');
{
  const { env, db } = make();
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('u6', 'u6@example.com');
  db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run('u6', 'vera', 'VERA');
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('c-u6', 'u6', 'vane', '@vera', '{}', 1)`).run();
  check('a profile that has only the channel for posting to its own page is not live: it cannot be followed', (await put(env, 'vera', true, 'u2')).status === 404);
  db.prepare('INSERT INTO profile_follows (follower_id, followee_id) VALUES (?, ?)').run('u6', 'u1');
  check('and as a follower it is not counted or listed', (await follows.followerCount(env, 'u1')) === 0 && (await get(env, '?type=followers', 'u1')).data.people.length === 0);
  check('the Authors list uses the same rule', /c\.is_active = 1 AND c\.type != 'vane'/.test(read('functions/api/lib/authors.ts')));
}

console.log('\nThe Follow button: who is looking');
{
  const { env } = make();
  await put(env, 'anna', true, 'u2');
  const own = await get(env, '?handle=anna', 'u1');
  check('your own page: self', own.status === 200 && own.data.self === true && own.data.followers === 1, JSON.stringify(own.data));
  const seen = await get(env, '?handle=anna', 'u2');
  check('a follower sees following: true and the count', seen.data.self === false && seen.data.following === true && seen.data.followers === 1 && seen.data.hasProfile === true, JSON.stringify(seen.data));
  const other = await get(env, '?handle=anna', 'u3');
  check('someone else sees following: false', other.data.following === false);
  check('a visitor without a profile is told so', (await get(env, '?handle=anna', 'u5')).data.hasProfile === false && (await get(env, '?handle=anna', 'u5')).data.me === null);
  check('one with a profile gets their own handle, so the cached page can hide them from the Similar authors', seen.data.me === 'ben' && own.data.me === 'anna' && other.data.me === 'cleo', JSON.stringify([seen.data.me, own.data.me, other.data.me]));
  check('a profile that is not live: 404', (await get(env, '?handle=dan', 'u2')).status === 404);
  check('no handle at all: 404', (await get(env, '', 'u2')).status === 404);
}

console.log('\nThe lists');
{
  const { env, db } = make();
  const at = (a, b, t) => db.prepare('INSERT INTO profile_follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)').run(a, b, t);
  at('u2', 'u1', 100); at('u3', 'u1', 200); at('u1', 'u2', 300); at('u1', 'u3', 400);
  const fl = await get(env, '?type=followers', 'u1');
  check('followers: newest first, with the count', fl.status === 200 && fl.data.people.map((p) => p.handle).join() === 'cleo,ben' && fl.data.followers === 2, JSON.stringify(fl.data));
  check('followers say whether you follow them back', fl.data.people.every((p) => p.youFollow === true));
  at('u4', 'u1', 500);
  at('u2', 'u3', 600);
  check('a follower whose page is switched off is not listed or counted', (await get(env, '?type=followers', 'u1')).data.followers === 2);
  db.prepare('DELETE FROM profile_follows WHERE follower_id = ? AND followee_id = ?').run('u1', 'u3');
  const back = await get(env, '?type=followers', 'u1');
  check('no follow back: youFollow is false for that person', back.data.people.find((p) => p.handle === 'cleo').youFollow === false);

  const fg = await get(env, '?type=following', 'u1');
  check('following: the people you follow', fg.status === 200 && fg.data.people.map((p) => p.handle).join() === 'ben' && fg.data.people[0].youFollow === true, JSON.stringify(fg.data));
  check('how many you follow is never returned', !('followers' in fg.data) && !('total' in fg.data) && !('count' in fg.data) && Object.keys(fg.data).sort().join() === 'more,ok,people', Object.keys(fg.data).join());
  db.prepare('INSERT INTO profile_promos (user_id, hidden) VALUES (?, 1)').run('u2');
  check('a hidden profile disappears from your following', (await get(env, '?type=following', 'u1')).data.people.length === 0);
  check('and from the follower counts', (await follows.followerCount(env, 'u3')) === 0);
  check('lists are private: you only ever see your own', (await get(env, '?type=followers', 'u5')).data.people.length === 0);
}

console.log('\nPages and limits');
{
  const { env, db } = make();
  for (let i = 0; i < 35; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`f${i}`, `f${i}@example.com`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run(`f${i}`, `fan-${String(i).padStart(2, '0')}`, `Fan ${i}`);
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`cf${i}`, `f${i}`);
    db.prepare('INSERT INTO profile_follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)').run(`f${i}`, 'u1', 1000 + i);
  }
  const p1 = await get(env, '?type=followers&page=1', 'u1'), p2 = await get(env, '?type=followers&page=2', 'u1');
  check('30 on the first page and a next one', p1.data.people.length === 30 && p1.data.more === true && p1.data.followers === 35);
  check('the rest on the second, no more after it', p2.data.people.length === 5 && p2.data.more === false && p2.data.people[4].handle === 'fan-00');
  check('a nonsense page is page 1', (await get(env, '?type=followers&page=abc', 'u1')).data.people.length === 30);

  const { env: env2, db: db2 } = make();
  const ins = db2.prepare('INSERT INTO users (id, email) VALUES (?, ?)'), fol = db2.prepare('INSERT INTO profile_follows (follower_id, followee_id) VALUES (?, ?)');
  for (let i = 0; i < follows.MAX_FOLLOWING; i++) { ins.run(`t${i}`, `t${i}@example.com`); fol.run('u2', `t${i}`); }
  const over = await put(env2, 'anna', true, 'u2');
  check('at the limit: 409 follow_limit', over.status === 409 && over.data.code === 'follow_limit', JSON.stringify(over.data));
  check('the limit does not stop an unfollow', (await put(env2, 'anna', false, 'u2')).status === 200);

  const { env: env3, db: db3 } = make();
  db3.prepare('INSERT INTO rate_limits (key, count, reset_at) VALUES (?, ?, ?)').run('follow:u2', 120, Math.floor(Date.now() / 1000) + 600);
  const slow = await put(env3, 'anna', true, 'u2');
  check('too many in an hour: 429 with Retry-After', slow.status === 429 && Number(slow.headers.get('Retry-After')) > 0);
}

console.log('\nAccounts and databases');
{
  const { env, db } = make();
  await put(env, 'anna', true, 'u2'); await put(env, 'ben', true, 'u1');
  db.prepare('DELETE FROM users WHERE id = ?').run('u2');
  check('deleting an account removes its follows, both ways', db.prepare('SELECT COUNT(*) AS n FROM profile_follows').get().n === 0);
  check('a person cannot follow themselves even straight in the database', (() => { try { db.prepare('INSERT INTO profile_follows (follower_id, followee_id) VALUES (?, ?)').run('u1', 'u1'); return false; } catch { return true; } })());

  const old = make({ withTable: false });
  check('before the migration the count is 0 and nothing breaks', (await follows.followerCount(old.env, 'u1')) === 0);
  const r = await put(old.env, 'anna', true, 'u2');
  check('following says what to run', r.status === 503 && /db:migrate:follows/.test(r.data.error), JSON.stringify(r));
  const st = await get(old.env, '?handle=anna', 'u2');
  check('the Follow button status still answers: not following, nobody follows', st.status === 200 && st.data.following === false && st.data.followers === 0);
  check('the public page still opens', (await pub.profilePage(old.env, 'anna')).status === 200);
  check('the module switch for the public profile covers the follows too', modules.moduleOfPath('/api/follows') === 'profile' && modules.moduleOfPath('/api/profile') === 'profile');
}

console.log('\nThe public page');
{
  const { env } = make();
  const none = await (await pub.profilePage(env, 'anna')).text();
  check('a Follow button for visitors, in the place of the old top button', /id="fbtn" class="btn" href="https:\/\/vaneapp\.dev\/login" data-handle="anna">Follow</.test(none));
  check('no followers yet: the count is there but hidden', /id="fol" class="stat" hidden>/.test(none));
  await put(env, 'anna', true, 'u2');
  const one = await (await pub.profilePage(env, 'anna')).text();
  check('one follower: "1 follower"', /id="fol" class="stat"><b>1<\/b> <span>follower<\/span>/.test(one));
  await put(env, 'anna', true, 'u3');
  const two = await (await pub.profilePage(env, 'anna')).text();
  check('two: "2 followers"', /<b>2<\/b> <span>followers<\/span>/.test(two));
  check('the page still invites visitors to create their own', /login\?mode=register/.test(two));
  check('the one script is ours (its link carries a content hash, /assets is cached for a year), and the policy allows only it', /<script src="\/assets\/follow\.js\?v=[0-9a-f]{10}"><\/script>/.test(two) && /script-src 'self'; connect-src 'self'/.test(read('functions/api/lib/publicprofile.ts')) && !/script-src[^;]*unsafe/.test(read('functions/api/lib/publicprofile.ts').split('PAGE_HEADERS')[1].split('};')[0]));
  const want = createHash('sha1').update(readFileSync('public/assets/follow.js')).digest('hex').slice(0, 10);
  check('the link names the current content of follow.js, so a browser that cached an older copy fetches the new one', two.includes(`/assets/follow.js?v=${want}`), `want ${want}`);
  check('every Similar authors card names its handle, and the invitation and the block can be found by the script', /<div class="sc" data-h="(ben|cleo)">/.test(two) && /id="simsec"/.test(two) && /<section id="cta" class="cta">/.test(two));
  const res = await pub.profilePage(env, 'anna');
  check('a visitor sees only the number of followers, never a list of them', !/<h2>Follow/i.test(two) && !/Following/.test(two.split('<script type')[0].split('<body>')[1] ?? '') && res.status === 200);
  const js = read('public/assets/follow.js');
  check('it hides the invitation for anyone who has a profile, and removes the viewer from the Similar authors (the block too when nobody is left)', /d\.hasProfile && cta/.test(js) && /getAttribute\('data-h'\) === me/.test(js) && /sim\.hidden = true/.test(js) && /forYou\(r\.data\)/.test(js));
  check('the page script is valid and talks to /api/follows', (() => { try { new vm.Script(js); return true; } catch { return false; } })() && /\/api\/follows\?handle=/.test(js) && /'PUT', '\/api\/follows'/.test(js));
}

console.log('\nfollow.js, run for real on a page with Similar authors');
{
  /** A page with a Similar authors block and the invitation; follow.js runs against it with the answer the API would give. */
  async function run(answer, handles = ['iteris_code', 'vaneapp_org', 'ben.k']) {
    const el = (attrs = {}) => ({ hidden: false, textContent: '', innerHTML: '', className: '', attrs, listeners: {}, getAttribute(k) { return this.attrs[k] ?? null; }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, addEventListener(k, f) { this.listeners[k] = f; }, querySelector() { return { textContent: '' }; } });
    let cards = handles.map((h) => ({ ...el({ 'data-h': h }), remove() { cards = cards.filter((c) => c !== this); } }));
    const sim = { ...el(), querySelectorAll: () => [...cards], querySelector: () => cards[0] ?? null };
    const nodes = { fbtn: el({ 'data-handle': 'anna' }), fol: el(), fmsg: el(), mbtn: el(), cta: el(), simsec: sim };
    const sandbox = {
      document: { getElementById: (id) => nodes[id] ?? null },
      fetch: async (url) => ({ status: 200, json: async () => answer }),
      console, encodeURIComponent, Promise, setTimeout, JSON,
    };
    vm.runInNewContext(read('public/assets/follow.js'), sandbox);
    await new Promise((r) => setTimeout(r, 20));
    return { nodes, left: () => cards.map((c) => c.attrs['data-h']), sim };
  }
  const base = { ok: true, followers: 1, following: false, self: false };
  const a = await run({ ...base, hasProfile: true, me: 'vaneapp_org' });
  check('a handle with an underscore (vaneapp_org) is found among the cards and removed', a.left().join() === 'iteris_code,ben.k', a.left().join());
  check('so is one with a dot', (await run({ ...base, hasProfile: true, me: 'ben.k' })).left().join() === 'iteris_code,vaneapp_org');
  check('case does not matter', (await run({ ...base, hasProfile: true, me: 'VaneApp_Org' })).left().join() === 'iteris_code,ben.k');
  check('somebody with a profile is not invited to create one', a.nodes.cta.hidden === true);
  const none = await run({ ...base, hasProfile: false, me: null });
  check('somebody without a profile still sees the invitation and every card', none.nodes.cta.hidden === false && none.left().length === 3);
  const only = await run({ ...base, hasProfile: true, me: 'vaneapp_org' }, ['vaneapp_org']);
  check('when you were the only one, the whole block goes', only.sim.hidden === true && only.left().length === 0);
  const own = await run({ ...base, self: true, hasProfile: true, me: 'iteris_code' });
  check('on your own page too: no invitation, and you are not in your own similar authors', own.nodes.cta.hidden === true && !own.left().includes('iteris_code'));
}

console.log('\nThe ⋯ menu on /profile');
{
  const pg = read('public/profile.html'), js = read('public/assets/profile.js');
  check('a ⋯ button with a menu: Following and Followers', ['id="moreBtn"', 'id="moreMenu"', 'data-list="following"', 'data-list="followers"'].every((x) => pg.includes(x)));
  check('the number of followers is under the bio and opens the list', ['id="pStats"', 'id="fCount"', 'id="fNum"'].every((x) => pg.includes(x)));
  check('a dialog for the lists, with a way to load more', ['id="fOv"', 'id="fList"', 'id="fMore"', 'id="fClose"'].every((x) => pg.includes(x)));
  check('the script is valid and uses the follows API for both lists and for follow / unfollow', (() => { try { new vm.Script(js); return true; } catch { return false; } })() && /type=followers/.test(js) && /'\/api\/follows\?type=' \+ list\.type/.test(js) && /'PUT', '\/api\/follows'/.test(js));
  check('how many you follow is shown nowhere on the page', !/pFollowing|followingCount|following count/i.test(pg + js));
  check('the migration and the check know the table', /profile_follows/.test(read('migrations/0011-follows.sql')) && /profile_follows/.test(read('scripts/db-check.sql')) && /db:migrate:follows/.test(read('package.json')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
