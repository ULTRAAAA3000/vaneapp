#!/usr/bin/env node
/**
 * Public author profile (vaneapp.dev/@handle): validation, the dashboard routes and the public page, on the REAL code
 * and the REAL schema.sql (in-memory SQLite). A profile is only ever shown/indexed with enabled=1 AND a connected channel.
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
writeFileSync(join(dir, 'entry.ts'), [
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
  `export * as api from '${root}/functions/api/profile/index.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { profiles, api, pub, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

function make() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => {
    const st = {
      bind(...a) { const c = mk(sql); c.args = a; return c; },
      async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
      async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
      async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
      args: [],
    };
    return st;
  };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk } };
  db.exec(`INSERT INTO users (id, email) VALUES ('u1', 'a@example.com'), ('u2', 'b@example.com')`);
  return { db, env };
}

const chan = (db, user, type = 'telegram', active = 1) =>
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, ?, 'C', 'x', ?)`)
    .run(`${user}-${type}-${Math.random()}`, user, type, active);
const media = (db, user, key = 'pic.jpg', kind = 'image') =>
  db.prepare(`INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, name) VALUES (?, ?, ?, ?, 'image/jpeg', 100, 'pic')`)
    .run(`m-${Math.random()}`, user, key, kind);

async function call(env, handler, { method = 'PUT', body, user = 'u1' } = {}) {
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), user);
  const req = new Request('https://vaneapp.dev/api/profile', {
    method,
    headers: { 'content-type': 'application/json', cookie: `vane_session=${t}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}
const get = (env, user = 'u1') => call(env, api.onRequestGet, { method: 'GET', user });
const put = (env, body, user = 'u1') => call(env, api.onRequestPut, { body, user });

console.log('\nValidation');
{
  check('too short', !!profiles.handleProblem('ab'));
  check('bad characters', !!profiles.handleProblem('Jo Han!'));
  check('reserved word', !!profiles.handleProblem('admin'));
  check('reserved word, any case', !!profiles.handleProblem('Admin'));
  check('a good handle passes', profiles.handleProblem('artem_dev') === null);
  check('not a string', !!profiles.handleProblem(42));

  const bad = profiles.parseLinks([{ label: 'Blog', url: 'http://example.com' }]);
  check('a non-https link is refused', !!bad.problem);
  const ok = profiles.parseLinks([{ label: '', url: 'https://bsky.app/profile/me' }]);
  check('a link with no label is auto-named from the host', ok.problem === null && ok.links[0].label === 'Bluesky', JSON.stringify(ok));
  const many = profiles.parseLinks(Array.from({ length: 9 }, (_, i) => ({ url: `https://example${i}.com/` })));
  check('more than 8 links is refused', !!many.problem);
  check('no links is fine', profiles.parseLinks(undefined).problem === null);
}

console.log('\nRoutes: GET/PUT /api/profile');
{
  const { env } = make();
  const unauth = await api.onRequestGet({ request: new Request('https://vaneapp.dev/api/profile'), env, params: {}, waitUntil() {} });
  check('signed out: 401', unauth.status === 401);

  const g0 = await get(env);
  check('no profile yet: empty defaults, no channel', g0.status === 200 && g0.data.profile.handle === '' && g0.data.hasChannel === false, JSON.stringify(g0.data));

  const noChan = await put(env, { handle: 'artem', name: 'Artem', bio: 'hi', enabled: true });
  check('asking to enable with no channel connected is saved as asked: the page waits for a channel (see profile-enabled-unit)', noChan.status === 200 && noChan.data.profile.enabled === true && noChan.data.hasChannel === false, JSON.stringify(noChan));

  const reserved = await put(env, { handle: 'admin', name: 'Artem', bio: '' });
  check('a reserved handle: 400 bad_handle', reserved.status === 400 && reserved.data.code === 'bad_handle');

  const saved = await put(env, { handle: 'Artem_Dev', name: 'Artem', bio: 'Builds things.', links: [{ label: 'Blog', url: 'https://example.com/' }] });
  check('saved with enabled left out (false) and the handle lower-cased', saved.status === 200 && saved.data.profile.handle === 'artem_dev' && saved.data.profile.enabled === false, JSON.stringify(saved.data));
  check('no public URL while disabled', saved.data.profile.publicUrl === null);
}

console.log('\nTaken handles, channel gate, pictures');
{
  const { db, env } = make();
  await put(env, { handle: 'artem', name: 'Artem', bio: '' }, 'u1');
  const taken = await put(env, { handle: 'ARTEM', name: 'Someone', bio: '' }, 'u2');
  check('the same handle (any case) for another user: 409 handle_taken', taken.status === 409 && taken.data.code === 'handle_taken');

  const noPic = await put(env, { handle: 'artem', name: 'Artem', bio: '', avatarKey: 'nope.jpg' }, 'u1');
  check("a picture key the user does not own: 400 bad_avatar", noPic.status === 400 && noPic.data.code === 'bad_avatar');

  media(db, 'u1', 'mine.jpg');
  const withPic = await put(env, { handle: 'artem', name: 'Artem', bio: '', avatarKey: 'mine.jpg' }, 'u1');
  check('an owned image key is accepted', withPic.status === 200 && withPic.data.profile.avatarUrl === 'https://vaneapp.dev/api/media/mine.jpg', JSON.stringify(withPic.data));

  chan(db, 'u1', 'telegram');
  const on = await put(env, { handle: 'artem', name: 'Artem', bio: '', enabled: true }, 'u1');
  check('turning it on once a channel is connected works, and gives a public URL', on.status === 200 && on.data.profile.enabled === true && on.data.profile.publicUrl === 'https://vaneapp.dev/@artem');
}

console.log('\nThe public page: /@handle');
{
  const { db, env } = make();
  const miss = await pub.profilePage(env, 'nosuchhandle');
  check('no such profile: 404, noindex', miss.status === 404 && miss.headers.get('X-Robots-Tag') === 'noindex, nofollow');

  await put(env, { handle: 'artem', name: 'Artem K.', bio: 'I post about code.', links: [{ label: 'Blog', url: 'https://example.com/' }], enabled: true }, 'u1');
  const noChanYet = await pub.profilePage(env, 'artem');
  check('asked to enable but no channel connected: still 404', noChanYet.status === 404);

  chan(db, 'u1', 'telegram');
  await put(env, { handle: 'artem', name: 'Artem K.', bio: 'I post about code.', links: [{ label: 'Blog', url: 'https://example.com/' }], enabled: true }, 'u1');
  const live = await pub.profilePage(env, 'ARTEM');
  const html = await live.text();
  check('live once a channel exists; the lookup is case-insensitive', live.status === 200 && live.headers.get('Cache-Control').includes('max-age') && !html.includes('noindex'), String(live.status));
  check('the page shows the name, bio and link', html.includes('Artem K.') && html.includes('I post about code.') && html.includes('https://example.com/'), html.length);

  db.prepare(`UPDATE channels SET is_active = 0 WHERE user_id = 'u1'`).run();
  const unplugged = await pub.profilePage(env, 'artem');
  check('disconnecting the only channel takes the live page down again', unplugged.status === 404);
}

console.log('\nSimilar authors');
{
  const { db, env } = make();
  chan(db, 'u1', 'telegram');
  chan(db, 'u2', 'telegram');
  await put(env, { handle: 'artem', name: 'Artem', bio: '', enabled: true }, 'u1');
  await put(env, { handle: 'bogdan', name: 'Bogdan', bio: '', enabled: true }, 'u2');
  const mine = await profiles.similarAuthors(env, 'u1');
  check('another author sharing a network shows up', mine.length === 1 && mine[0].handle === 'bogdan', JSON.stringify(mine));
  const theirs = await profiles.similarAuthors(env, 'u2');
  check('it is mutual', theirs.length === 1 && theirs[0].handle === 'artem');

  chan(db, 'u1', 'bluesky');
  chan(db, 'u2', 'bluesky', 0);   // not active: does not count
  const stillOne = await profiles.similarAuthors(env, 'u1');
  check('an inactive channel on the other side does not create a second match', stillOne.length === 1);
}

console.log(`\n${passed} passed, ${failed.length} failed${failed.length ? ':\n  - ' + failed.join('\n  - ') : ''}`);
process.exit(failed.length ? 1 : 0);
