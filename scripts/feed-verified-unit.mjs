#!/usr/bin/env node
/**
 * The check mark next to an author's name in the feed. An author the admin has checked (profile_promos.verified) shows it on the author's
 * page and in search; now also on every post of theirs in the feed: on the card and in the open post.
 *  - the server, on the real handlers and schema.sql (in-memory SQLite): /api/feed (all posts, one author's posts) and /api/feed/post say
 *    `verified` for each post, true only for a checked author; taking the mark away or giving it shows on the next answer; a page of posts
 *    costs one extra query, not one per post; a database that has no profile_promos yet answers as before, nobody checked;
 *  - the page: the card and the open post put the mark next to the name, it is the same one that the author's header and the search use,
 *    and the stylesheet keeps it from being cut off by a long name.
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as feed from '${root}/functions/api/feed/index.ts';\nexport * as one from '${root}/functions/api/feed/post.ts';\nexport * as promo from '${root}/functions/api/lib/profilepromo.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { feed, one, promo } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

/** anna: checked by the admin. ben: a plain profile (no row). cara: has a row (pinned) but is not checked. */
function world() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const queries = [];
  const mk = (sql) => ({ args: [], bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { queries.push(sql); return db.prepare(sql).get(...this.args) ?? null; },
    async run() { queries.push(sql); const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { queries.push(sql); return { results: db.prepare(sql).all(...this.args) }; } });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk } };
  const now = Math.floor(Date.now() / 1000);
  const ids = {};
  [['u1', 'anna', 'Anna'], ['u2', 'ben', 'Ben'], ['u3', 'cara', 'Cara']].forEach(([u, handle, name], i) => {
    db.exec(`INSERT INTO users (id, email) VALUES ('${u}', '${handle}@example.com')`);
    db.exec(`INSERT INTO profiles (user_id, handle, name, enabled) VALUES ('${u}', '${handle}', '${name}', 1)`);
    db.exec(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('ct${u}', '${u}', 'telegram', 'T', 'x', 1), ('cv${u}', '${u}', 'vane', 'Vane', 'x', 1)`);
    ids[handle] = randomUUID();
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, 'sent', ?)`)
      .run(ids[handle], randomUUID(), u, `cv${u}`, `post by ${handle}`, now - i * 60, now - i * 60);
  });
  db.exec(`INSERT INTO profile_promos (user_id, verified) VALUES ('u1', 1)`);
  db.exec(`INSERT INTO profile_promos (user_id, verified, pinned) VALUES ('u3', 0, 1)`);
  return { db, env, ids, queries };
}
const get = async (mod, env, path) => {
  const res = await mod.onRequestGet({ request: new Request(`https://vaneapp.dev${path}`), env, params: {}, waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
const marks = (posts) => Object.fromEntries(posts.map((p) => [p.handle, p.verified]));

console.log('\nThe feed says which authors are checked');
{
  const { env, ids } = world();
  const all = await get(feed, env, '/api/feed');
  check('/api/feed: a checked author\'s post says verified, the others do not', all.status === 200 && all.body.posts.length === 3 && marks(all.body.posts).anna === true && marks(all.body.posts).ben === false && marks(all.body.posts).cara === false, JSON.stringify(marks(all.body.posts ?? [])));
  check('every post carries a real boolean, never a missing field', all.body.posts.every((p) => typeof p.verified === 'boolean'));
  const anna = await get(feed, env, '/api/feed?handle=anna');
  check('one author\'s page: the posts say verified, and so does the header (as before)', anna.body.posts.length === 1 && anna.body.posts[0].verified === true && anna.body.author.verified === true);
  const ben = await get(feed, env, '/api/feed?handle=ben');
  check('a plain author\'s page: not verified anywhere', ben.body.posts[0].verified === false && ben.body.author.verified === false);
  const cara = await get(feed, env, '/api/feed?handle=cara');
  check('a profile with a promo row that is not checked (pinned only) is not verified', cara.body.posts[0].verified === false);
  const opened = await get(one, env, `/api/feed/post?id=${ids.anna}`);
  const openedBen = await get(one, env, `/api/feed/post?id=${ids.ben}`);
  check('/api/feed/post (a post opened from a link) says the same', opened.body.post.verified === true && openedBen.body.post.verified === false, JSON.stringify([opened.body.post?.verified, openedBen.body.post?.verified]));
}

console.log('\nThe admin gives and takes the mark');
{
  const { db, env } = world();
  db.exec(`UPDATE profile_promos SET verified = 0 WHERE user_id = 'u1'`);
  db.exec(`INSERT INTO profile_promos (user_id, verified) VALUES ('u2', 1)`);
  const m = marks((await get(feed, env, '/api/feed')).body.posts);
  check('the mark taken from anna is gone and the one given to ben shows, on the next answer', m.anna === false && m.ben === true && m.cara === false, JSON.stringify(m));
  db.exec(`UPDATE profile_promos SET hidden = 1 WHERE user_id = 'u2'`);
  check('a hidden profile\'s posts are not in the feed at all (nothing about the mark leaks)', !(await get(feed, env, '/api/feed')).body.posts.some((p) => p.handle === 'ben'));
}

console.log('\nCost and old databases');
{
  const { env, queries } = world();
  queries.length = 0;
  await get(feed, env, '/api/feed');
  const lookups = queries.filter((q) => /FROM profiles p JOIN profile_promos v/.test(q));
  check('a page of posts asks for the marks once, not once per post', lookups.length === 1, String(lookups.length));
  const none = await promo.verifiedHandles(env, []);
  queries.length = 0;
  await promo.verifiedHandles(env, []);
  check('no posts, no query', none.size === 0 && queries.length === 0);
  const dup = await promo.verifiedHandles(env, ['anna', 'anna', 'ben', 'nobody']);
  check('verifiedHandles: repeated and unknown handles are fine, only checked ones come back', [...dup].join() === 'anna', [...dup].join());
}
{
  const { db, env } = world();
  db.exec('DROP TABLE profile_promos');   // a database that was not migrated yet
  const all = await get(feed, env, '/api/feed');
  const opened = await get(one, env, `/api/feed/post?id=${(all.body.posts.find((p) => p.handle === 'anna') ?? {}).id}`);
  check('no profile_promos table yet: the feed still answers, nobody is checked', all.status === 200 && all.body.posts.length === 3 && all.body.posts.every((p) => p.verified === false), `${all.status} ${JSON.stringify(marks(all.body.posts ?? []))}`);
  check('and so does a post opened from a link', opened.status === 200 && opened.body.post.verified === false, `${opened.status}`);
}

console.log('\nThe page');
{
  const fj = read('public/assets/feed.js'), fh = read('public/feed.html');
  const mark = /var VERIFIED = '<svg class="vf"/.exec(fj), card = fj.indexOf('function postEl(');
  check('one check mark for the whole feed (the same svg the author\'s header and the search use), defined before the card that uses it', mark !== null && mark.index < card && (fj.match(/var VERIFIED =/g) ?? []).length === 1 && /insertAdjacentHTML\('beforeend', VERIFIED\)/.test(fj) && /a && a\.verified \? VERIFIED/.test(fj));
  check('the mark shows only for a checked author', /var checked = function \(p\) \{ return p\.verified \? VERIFIED : ''; \};/.test(fj));
  check('the card puts the mark right after the name, inside the link to the author', /class="who2" href="' \+ esc\(profile\) \+ '"><b>' \+ esc\(p\.name \|\| \('@' \+ p\.handle\)\) \+ '<\/b>' \+ checked\(p\) \+ ' <small>/.test(fj));
  check('the open post puts it after the name too, in the row that keeps it from being cut off', /<span class="nm"><b>' \+ esc\(p\.name \|\| \('@' \+ p\.handle\)\) \+ '<\/b>' \+ checked\(p\) \+ '<\/span><small>@/.test(fj));
  check('the stylesheet: a long name gives way (ellipsis) and the mark stays, in the card and in the open post; the name cannot push out of the pane',
    /\.ph2 \.who2 b\{[^}]*min-width:0;overflow:hidden;text-overflow:ellipsis\}/.test(fh) && /\.who2 \.vf\{/.test(fh) && /\.dauth \.who2 \.nm\{display:flex;/.test(fh) && /\.dauth \.who2 \.nm b\{[^}]*text-overflow:ellipsis\}/.test(fh) && /\.dauth>div\{min-width:0\}/.test(fh));
  check('the handle goes first when the line is short, as before (it only takes what the name leaves)', /\.ph2 \.who2 small\{flex:1 1 0;min-width:0;/.test(fh));
}

console.log(failed.length ? `\n${passed} passed, ${failed.length} failed:\n - ${failed.join('\n - ')}` : `\n${passed} passed, 0 failed`);
process.exit(failed.length ? 1 : 0);
