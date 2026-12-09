#!/usr/bin/env node
/**
 * The admin's Feed tab (/admin → Feed, documentation/ADMIN_FEED.md): every post that people can see in the feed right now, with the numbers that
 * are really there, searchable, and a way to take a post down.
 *  - it lists exactly the posts the public feed shows (hidden authors, profiles that are not live, posts not sent, posts on other channels stay out);
 *  - the likes, comments, reposts and open reports are counted from the tables (nothing is stored or adjusted), and the totals say the same;
 *  - search (text, @handle, name, #tag, with % and _ taken literally), the filters, the pages, newest first;
 *  - read only; a post is taken down with the existing moderation, and then it is gone from the list;
 *  - an older database (no comments, reposts, check marks, reports or hashtags table yet) still answers; without the likes table it says what to run;
 *  - the page: the tab, the markup of a post escaped, the delete buttons that ask for a reason.
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
// two bundles: one with the admin sign-in replaced by "signed in" (to test what the tab does), one with the real sign-in (to test that it is closed)
writeFileSync(join(dir, 'stub-admin.ts'), `export const requireAdmin = async () => ({ ok: true }); export const audit = async (env, req, action, target, detail) => { (globalThis.__audit ||= []).push({ action, target, detail }); };`);
const entry = `export * as feed from '${root}/functions/api/admin/feed.ts';\nexport * as rep from '${root}/functions/api/admin/post-reports.ts';\nexport * as lib from '${root}/functions/api/lib/adminfeed.ts';\nexport * as pp from '${root}/functions/api/lib/profileposts.ts';`;
writeFileSync(join(dir, 'entry.ts'), entry);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'signedin.mjs'), logLevel: 'silent',
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /\/lib\/admin$/ }, () => ({ path: join(dir, 'stub-admin.ts') })); } }] });
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'real.mjs'), logLevel: 'silent' });
const { feed, rep, lib, pp } = await import(pathToFileURL(join(dir, 'signedin.mjs')).href);
const real = await import(pathToFileURL(join(dir, 'real.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

const now = Math.floor(Date.now() / 1000);
function world({ bulk = 0 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const env = { ENCRYPTION_KEY: 'k'.repeat(40),
    DB: { prepare: (sql) => { const mk = (args) => ({ bind: (...a) => mk(a), async first() { return db.prepare(sql).get(...args) ?? null; },
      async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; }, async all() { return { results: db.prepare(sql).all(...args) }; } }); return mk([]); },
      batch: async (st) => { const out = []; for (const s of st) out.push(await s.run()); return out; } } };
  const users = {};
  const addUser = (handle, name, o = {}) => {
    const u = randomUUID(); users[handle] = u;
    db.exec(`INSERT INTO users (id, email) VALUES ('${u}', '${handle}@example.com')`);
    db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, ?)').run(u, handle, name, o.enabled === 0 ? 0 : 1);
    if (o.real !== false) db.exec(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('ct${handle}', '${u}', 'telegram', 'T', 'x', 1)`);
    db.exec(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('cv${handle}', '${u}', 'vane', '@${handle}', 'x', 1)`);
    return u;
  };
  const addPost = (handle, content, ago, o = {}) => {
    const id = randomUUID(); const t = now - ago;
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, randomUUID(), users[handle], o.channel ?? `cv${handle}`, content, o.media ?? '[]', t, o.status ?? 'sent', t);
    (o.tags ?? []).forEach((tag) => db.prepare('INSERT INTO post_hashtags (post_id, tag, at) VALUES (?, ?, ?)').run(id, tag, t));
    return id;
  };
  const react = (postId, kind, n) => { for (let i = 0; i < n; i++) {
    const u = randomUUID(); db.exec(`INSERT INTO users (id, email) VALUES ('${u}', '${u}@x.com')`);
    if (kind === 'likes') db.prepare('INSERT INTO profile_post_likes (post_id, user_id) VALUES (?, ?)').run(postId, u);
    if (kind === 'reposts') db.prepare('INSERT INTO profile_post_reposts (post_id, user_id) VALUES (?, ?)').run(postId, u);
    if (kind === 'comments') db.prepare('INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?, ?, ?, ?)').run(randomUUID(), postId, u, 'nice'); } };
  const report = (postId, authorHandle, status = 'open', reporterHandle = 'anna') => db.prepare(`INSERT INTO post_reports (id, post_id, author_id, reporter_id, reason, details, content, status) VALUES (?, ?, ?, ?, 'spam', '', 'x', ?)`).run(randomUUID(), postId, users[authorHandle], users[reporterHandle], status);

  addUser('anna', 'Anna Verified'); addUser('ben', 'Ben Plain'); addUser('cara', 'Cara'); addUser('dan', 'Dan');
  addUser('hidden', 'Hidden One'); addUser('off', 'Switched Off', { enabled: 0 }); addUser('noreal', 'No Real Channel', { real: false });
  db.exec(`INSERT INTO profile_promos (user_id, verified) VALUES ('${users.anna}', 1)`);
  db.exec(`INSERT INTO profile_promos (user_id, hidden) VALUES ('${users.hidden}', 1)`);
  const ids = {};
  ids.anna = addPost('anna', 'Shipped the new scheduler today #vane #Launch', 600, { tags: ['vane', 'launch'] });
  react(ids.anna, 'likes', 4); react(ids.anna, 'comments', 2); react(ids.anna, 'reposts', 1);
  ids.ben = addPost('ben', 'A quiet post nobody has seen', 1200, { tags: ['quiet'] });
  ids.cara = addPost('cara', 'Check https://example.com/page please', 1800); react(ids.cara, 'likes', 1);
  report(ids.cara, 'cara'); report(ids.cara, 'cara', 'dismissed', 'ben');
  ids.dan = addPost('dan', 'Special chars: 100% sure, a_b, <b>bold</b>', 2400, { tags: ['vane'] });
  // posts people must NOT see in the feed, so the admin does not list them either
  ids.hidden = addPost('hidden', 'by a hidden author', 100);
  ids.off = addPost('off', 'profile switched off', 100);
  ids.noreal = addPost('noreal', 'author without a real channel', 100);
  ids.scheduled = addPost('ben', 'not sent yet', 100, { status: 'scheduled' });
  ids.telegram = addPost('ben', 'sent to telegram only', 100, { channel: 'ctben' });
  if (bulk) { addUser('bulk', 'Bulk'); for (let i = 1; i <= bulk; i++) addPost('bulk', `filler ${i}`, 3000 + i * 10); }
  return { db, env, users, ids, addUser, addPost, react, report };
}
const adminGet = async (env, qs = '') => { const r = await feed.onRequestGet({ request: new Request(`https://vaneapp.dev/api/admin/feed${qs}`), env, params: {}, waitUntil() {} }); return { status: r.status, body: await r.json() }; };
const handles = (d) => d.posts.map((p) => p.handle);

console.log('\nIt lists what people see');
{
  const { env, ids } = world();
  const d = (await adminGet(env)).body;
  const pub = await pp.latestPosts(env, { limit: 30 });
  check('the same posts as the public feed, nothing more and nothing less', d.ok && [...d.posts.map((p) => p.id)].sort().join() === [...pub.posts.map((p) => p.id)].sort().join() && d.total === pub.posts.length, `${d.total} vs ${pub.posts.length}`);
  check('hidden authors, switched-off profiles, authors without a real channel, unsent posts and posts on other channels are not there',
    !d.posts.some((p) => [ids.hidden, ids.off, ids.noreal, ids.scheduled, ids.telegram].includes(p.id)) && d.total === 4, handles(d).join());
  check('newest first', d.posts.map((p) => p.sentAt).every((t, i, a) => !i || a[i - 1] >= t));
  check('the check mark shows for a checked author only', d.posts.find((p) => p.handle === 'anna').verified === true && d.posts.filter((p) => p.handle !== 'anna').every((p) => p.verified === false));
  check('each post says who wrote it and carries the author id (for the moderation buttons)', d.posts.every((p) => p.authorId && p.handle && typeof p.name === 'string'));
}

console.log('\nThe numbers are the real ones');
{
  const { env, ids, db, react, report } = world();
  const d = (await adminGet(env)).body;
  const anna = d.posts.find((p) => p.id === ids.anna), cara = d.posts.find((p) => p.id === ids.cara), ben = d.posts.find((p) => p.id === ids.ben);
  check('likes, comments and reposts are counted from the tables', anna.likes === 4 && anna.comments === 2 && anna.reposts === 1 && ben.likes + ben.comments + ben.reposts === 0 && cara.likes === 1);
  check('only reports that wait for a decision count (a dismissed one does not)', cara.openReports === 1 && anna.openReports === 0, String(cara.openReports));
  check('the tags of a post come with it, in one spelling', JSON.stringify(anna.tags) === JSON.stringify(['launch', 'vane']) && JSON.stringify(ben.tags) === JSON.stringify(['quiet']) && cara.tags.length === 0, JSON.stringify(anna.tags));
  check('the totals say the same: posts, authors, reactions, quiet, reported', JSON.stringify(d.totals) === JSON.stringify({ posts: 4, authors: 4, quiet: 2, reported: 1, likes: 5, comments: 2, reposts: 1 }), JSON.stringify(d.totals));
  // the view never changes a number: more reactions show up, exactly as many as were made
  react(ids.ben, 'likes', 3); report(ids.ben, 'ben', 'open', 'dan');
  const again = (await adminGet(env)).body;
  check('three more likes show as three more likes (nothing is stored, adjusted or hidden)', again.posts.find((p) => p.id === ids.ben).likes === 3 && again.totals.likes === 8 && again.totals.quiet === 1 && again.totals.reported === 2, JSON.stringify(again.totals));
  const before = ['posts', 'profile_post_likes', 'profile_post_comments', 'profile_post_reposts', 'post_reports', 'profile_promos', 'post_hashtags'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
  await adminGet(env); await adminGet(env, '?q=anna&filter=quiet&page=2');
  const after = ['posts', 'profile_post_likes', 'profile_post_comments', 'profile_post_reposts', 'post_reports', 'profile_promos', 'post_hashtags'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
  check('looking changes nothing (read only)', before.join() === after.join());
}

console.log('\nSearch, filters, pages');
{
  const { env, ids } = world({ bulk: 30 });
  const q = async (qs) => (await adminGet(env, qs)).body;
  check('text', handles(await q('?q=scheduler')).join() === 'anna');
  check('an @handle, with or without the @, and a name', handles(await q('?q=%40ben')).join() === 'ben' && handles(await q('?q=ben')).includes('ben') && handles(await q('?q=Anna%20Verified')).join() === 'anna');
  check('#tag is that exact tag, whatever the case', handles(await q('?q=%23vane')).sort().join() === 'anna,dan' && handles(await q('?q=%23LAUNCH')).join() === 'anna' && (await q('?q=%23vane')).total === 2);
  check('a tag that nobody used, or a lone #, finds nothing', (await q('?q=%23nothing')).total === 0 && (await q('?q=%23')).total === 0);
  check('% and _ are letters, not wildcards', handles(await q('?q=%25')).join() === 'dan' && handles(await q('?q=a_b')).join() === 'dan' && handles(await q('?q=_')).join() === 'dan');
  check('spaces around the words do not matter, and a very long query is cut instead of failing', handles(await q('?q=%20%20scheduler%20%20')).join() === 'anna' && (await q(`?q=${'x'.repeat(5000)}`)).total === 0);
  check('the filter "reported" shows posts with an open report', handles(await q('?filter=reported')).join() === 'cara');
  const quiet = await q('?filter=quiet');
  check('the filter "No reactions yet" leaves out any post somebody reacted to', !quiet.posts.some((p) => p.id === ids.anna || p.id === ids.cara) && quiet.total === 32 && quiet.posts.every((p) => p.likes + p.comments + p.reposts === 0), String(quiet.total));
  check('an unknown filter is "all"', (await q('?filter=bogus')).total === 34);
  check('search and filter together', (await q('?q=ben&filter=quiet')).total === 1 && (await q('?q=ben&filter=reported')).total === 0);
  const p1 = await q(''), p2 = await q('?page=2'), p3 = await q('?page=3');
  check('25 to a page, the rest on the next, then nothing', p1.posts.length === 25 && p2.posts.length === 9 && p3.posts.length === 0 && p1.pageSize === 25 && p1.total === 34 && p2.total === 34 && p2.page === 2, `${p1.posts.length}/${p2.posts.length}/${p3.posts.length}`);
  check('no post on two pages', new Set([...p1.posts, ...p2.posts].map((p) => p.id)).size === 34);
  check('the totals are for the whole feed, whatever the search says', (await q('?q=scheduler')).totals.posts === 34);
  check('a nonsense page number is page 1', (await q('?page=abc')).page === 1 && (await q('?page=-4')).page === 1 && (await q('?page=0')).page === 1);
}

console.log('\nTaking a post down');
{
  const { env, ids, db } = world();
  const put = async (body) => { const r = await rep.onRequestPut({ request: new Request('https://vaneapp.dev/api/admin/post-reports', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), env, params: {}, waitUntil() {} }); return { status: r.status, body: await r.json() }; };
  globalThis.__audit = [];
  const r = await put({ action: 'remove', postId: ids.ben, reason: 'spam' });
  const d = (await adminGet(env)).body;
  check('a post that nobody reported can be deleted from the list, with the reason', r.status === 200 && r.body.ok && !d.posts.some((p) => p.id === ids.ben) && d.totals.posts === 3 && globalThis.__audit.some((a) => a.action === 'post.remove' && a.target === ids.ben && a.detail.reason === 'spam'));
  check('the author is told (in Activity) why', db.prepare(`SELECT COUNT(*) AS n FROM moderation_notices WHERE user_id = (SELECT user_id FROM profiles WHERE handle = 'ben') AND kind = 'post_removed' AND reason = 'spam'`).get().n === 1);
  check('the other posts stay', ['anna', 'cara', 'dan'].every((h) => handles(d).includes(h)));
}

console.log('\nIt is closed, and old databases');
{
  const { env } = world();
  const res = await real.feed.onRequestGet({ request: new Request('https://vaneapp.dev/api/admin/feed'), env, params: {}, waitUntil() {} });
  const body = await res.json();
  check('without the admin sign-in nothing is listed', res.status !== 200 && !body.posts && body.ok !== true, String(res.status));
  check('only GET is allowed', (await real.feed.onRequest({ request: new Request('https://vaneapp.dev/api/admin/feed', { method: 'POST' }), env })).status === 405);
}
{
  const { db, env } = world();
  ['profile_post_comments', 'profile_post_reposts', 'profile_promos', 'post_reports', 'post_hashtags'].forEach((t) => db.exec(`DROP TABLE ${t}`));
  const r = await adminGet(env);
  const d = r.body;
  check('no comments, reposts, check marks, reports or hashtags table yet: it still answers, with zeros', r.status === 200 && d.total === 5 && d.posts.every((p) => p.comments === 0 && p.reposts === 0 && p.openReports === 0 && p.verified === false && p.tags.length === 0) && d.posts.find((p) => p.handle === 'anna').likes === 4, `${r.status} ${d.total}`);
  check('(without the check-mark table nobody is hidden, as in the public feed)', d.posts.some((p) => p.handle === 'hidden'));
  check('a tag search finds nothing, the other searches and filters keep working', (await adminGet(env, '?q=%23vane')).body.total === 0 && (await adminGet(env, '?q=scheduler')).body.total === 1 && (await adminGet(env, '?filter=reported')).body.total === 0 && (await adminGet(env, '?filter=quiet')).body.total === 3);
}
{
  const { db, env } = world();
  db.exec('PRAGMA foreign_keys = OFF'); db.exec('DROP TABLE profile_post_likes');
  const r = await adminGet(env);
  check('no profile posts set up at all: 503, and it says what to run', r.status === 503 && /npm run db:migrate:profile-posts/.test(r.body.error ?? ''), `${r.status} ${r.body.error}`);
  check('the library says null in that case', (await lib.adminFeed(env, {})) === null);
}

console.log('\nThe page');
{
  const aj = read('public/assets/admin.js');
  check('a Feed tab, next to Profiles', /\['profiles', 'Profiles'\], \['feed', 'Feed'\]/.test(aj) && /VIEWS\.feed = function/.test(aj));
  check('it asks the endpoint with the search, the filter and the page', /\/api\/admin\/feed\?q=' \+ encodeURIComponent\(S\.feedQ\) \+ '&filter=' \+ S\.feedFilter \+ '&page=' \+ S\.feedPage/.test(aj));
  check('what an author wrote is escaped, never put in as HTML', /esc\(p\.content\)/.test(aj) && !/\+ p\.content \+/.test(aj) && /esc\(p\.handle\)|who\(\{ handle: p\.handle, name: p\.name \}\)/.test(aj));
  check('deleting asks for the reason and goes through the existing moderation buttons', /btn\('postrep-remove', 'Delete post', 'btn-danger'\)/.test(aj) && /btn\('postrep-removeblock', 'Delete and block author'/.test(aj) && /askReason\(/.test(aj));
  check('search waits a moment before asking, and goes back to page 1', /S\.feedQ = e\.target\.value\.trim\(\); S\.feedPage = 1; loadFeed\(seq\)/.test(aj) && /a === 'ffilter'\) \{ S\.feedFilter = el\.dataset\.f; S\.feedPage = 1/.test(aj));
  check('the numbers are labelled as what they are: real ones', /from real accounts/.test(aj));
}

console.log(failed.length ? `\n${passed} passed, ${failed.length} failed:\n - ${failed.join('\n - ')}` : `\n${passed} passed, 0 failed`);
process.exit(failed.length ? 1 : 0);
