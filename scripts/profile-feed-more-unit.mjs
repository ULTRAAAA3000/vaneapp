#!/usr/bin/env node
/**
 * "Show more" under the posts on /profile. It used to stay on screen after the last page (the class that sets its display beat the hidden
 * attribute), and pressing it with nothing left asked for the FIRST page again and added the same posts a second time.
 *  - the server side of the button, walked the way the button walks it, on the real handler and schema.sql (in-memory SQLite):
 *    every post once, and `next` is null on the last page, also when the number of posts is an exact multiple of the page size;
 *  - the page: one [hidden] rule that wins over any display, no request without a cursor, a post already on the screen is not added again.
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
writeFileSync(join(dir, 'entry.ts'), `export * as feed from '${root}/functions/api/feed/index.ts';\nexport * as pp from '${root}/functions/api/lib/profileposts.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { feed, pp } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

function world(n, { sameSecond = 1 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  const mk = (sql) => ({ args: [], bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; }, async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; } });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk } };
  db.exec(`INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')`);
  db.exec(`INSERT INTO profiles (user_id, handle, name, enabled) VALUES ('u1', 'anna', 'Anna', 1)`);
  db.exec(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('ct', 'u1', 'telegram', 'T', 'x', 1), ('cv', 'u1', 'vane', 'Vane', 'x', 1)`);
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < n; i++) {
    const at = now - Math.floor(i / sameSecond) * 60;   // several posts in one second, like a batch
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u1', 'cv', ?, ?, 'sent', ?)`).run(randomUUID(), randomUUID(), `post ${i}`, at, at);
  }
  return env;
}
/** What the button does: the first page, then `&before=<next>` for as long as there is a `next`. */
async function walk(env, query = 'handle=anna&tab=posts') {
  let next = null; const got = []; let pages = 0; const nexts = [];
  do {
    const res = await feed.onRequestGet({ request: new Request(`https://vaneapp.dev/api/feed?${query}${next ? `&before=${encodeURIComponent(next)}` : ''}`), env, params: {}, waitUntil() {} });
    const d = await res.json();
    got.push(...d.posts.map((p) => p.content)); next = d.next; nexts.push(next); pages++;
  } while (next && pages < 10);
  return { got, pages, nexts };
}

console.log('\nThe server side of the button');
for (const [n, pages] of [[0, 1], [1, 1], [19, 1], [20, 1], [21, 2], [40, 2], [41, 3], [45, 3]]) {
  const r = await walk(world(n));
  check(`${n} posts: ${pages} page(s), each post once, and the last page has no next`, r.pages === pages && r.got.length === n && new Set(r.got).size === n && r.nexts[r.nexts.length - 1] === null, `${r.pages} pages, ${r.got.length} posts, ${new Set(r.got).size} unique`);
}
{
  const r = await walk(world(45, { sameSecond: 3 }));
  check('three posts in the same second do not slip through a page boundary', r.got.length === 45 && new Set(r.got).size === 45, `${r.got.length}/${new Set(r.got).size}`);
  const r2 = await walk(world(30, { sameSecond: 30 }));
  check('even all of them in the same second', r2.got.length === 30 && new Set(r2.got).size === 30, `${r2.got.length}/${new Set(r2.got).size}`);
  const ex = await walk(world(20));
  check('an exact page of 20 offers no "Show more" (next is null), so there is nothing to press', ex.nexts[0] === null);
  const first = await feed.onRequestGet({ request: new Request('https://vaneapp.dev/api/feed?handle=anna&tab=posts&before=garbage'), env: world(25), params: {}, waitUntil() {} });
  check('a cursor that is not one starts from the top rather than failing', first.status === 200 && (await first.json()).posts.length === 20);
}

console.log('\nThe page');
{
  const html = read('public/profile.html'), js = read('public/assets/profile.js');
  check('one rule makes every hidden element hidden, whatever display its class sets', /\n    \[hidden\] \{ display: none !important; \}/.test(html));
  check('the button is the one that used to stay: a class with display, and it is hidden by the attribute', /\.pf-more \{ display: block;/.test(html) && /id="feedMore"[^>]*hidden/.test(html) && /\$\('feedMore'\)\.hidden = !F\.next/.test(js));
  check('with no cursor, "Show more" asks for nothing (it used to fetch the first page again)', /if \(!reset && !F\.next\) \{ \$\('feedMore'\)\.hidden = true; return; \}/.test(js) && js.indexOf("if (!reset && !F.next)") < js.indexOf("F.busy = true"));
  check('a post that is already on the screen is not added again', /have\[a\.getAttribute\('data-id'\)\] = 1/.test(js) && /filter\(function \(p\) \{ return !have\[p\.id\]; \}\)/.test(js));
  check('the cursor of the next page is still sent', /'&before=' \+ encodeURIComponent\(F\.next\)/.test(js));
  const toggled = [...new Set([...js.matchAll(/\$\('(\w+)'\)\.hidden/g)].map((m) => m[1]))];
  check('every element the script shows or hides exists on the page', toggled.every((id) => html.includes(`id="${id}"`)), toggled.filter((id) => !html.includes(`id="${id}"`)).join());
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
