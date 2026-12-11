#!/usr/bin/env node
/** Analytics → Deep dive (functions/api/lib/analyticsdeep.ts): the pure parts and the endpoint on a real schema.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as deep from '${root}/functions/api/lib/analyticsdeep.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { deep } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0; const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

console.log('\nPure parts');
check('hashtags are found and lower-cased', deep.hashtagsOf('Ship it #BuildInPublic and #indiedev!').join() === '#buildinpublic,#indiedev');
check('words skip links, hashtags, short and stop words', deep.wordsOf('This scheduler https://x.com/a #tag works with Bluesky').join() === 'scheduler,works,bluesky');
const lift = deep.termLift([{ content: '#aa', score: 10 }, { content: '#aa', score: 10 }, { content: '#bb', score: 0 }, { content: '#bb', score: 0 }], deep.hashtagsOf, 2, 5);
check('lift: a term above the usual post is positive, below is negative', lift[0].term === '#aa' && lift[0].lift === 100 && lift[1].lift === -100, JSON.stringify(lift));
check('lift: rare terms are left out', deep.termLift([{ content: '#xx', score: 5 }], deep.hashtagsOf, 2, 5).length === 0);
const lc = deep.lengthCurve([{ content: 'a'.repeat(10), score: 2 }, { content: 'a'.repeat(120), score: 8 }, { content: 'a'.repeat(900), score: 1 }]);
check('length curve covers from the first to the last used step', lc.length === 11 && lc[0].avg === 2 && lc[2].avg === 8 && lc[10].to === null);
const mo = deep.momentum([
  { post_id: 'a', stage: 1, score: 2 }, { post_id: 'a', stage: 2, score: 8 }, { post_id: 'a', stage: 4, score: 10 },
  { post_id: 'b', stage: 1, score: 0 }, { post_id: 'b', stage: 2, score: 4 }, { post_id: 'b', stage: 4, score: 10 },
  { post_id: 'c', stage: 1, score: 1 }, { post_id: 'c', stage: 2, score: 1 },   // no 30-day number: left out
]);
check('momentum: median share at each age, only posts with a final number', mo.posts === 2 && mo.at[0].share === 10 && mo.at[1].share === 60, JSON.stringify(mo));
const cx = deep.crossPosts([
  { id: '1', group_id: 'g', type: 'bluesky', score: 6 }, { id: '2', group_id: 'g', type: 'mastodon', score: 2 },
  { id: '3', group_id: 'h', type: 'bluesky', score: 1 }, { id: '4', group_id: 'h', type: 'mastodon', score: 3 },
  { id: '5', group_id: 'k', type: 'bluesky', score: 9 },   // one network only: not a cross-post
]);
check('cross-posts: wins and shares per network', cx.groups === 2 && cx.nets.every((n) => n.wins === 1 && n.played === 2), JSON.stringify(cx));
const today = new Date().toISOString().slice(0, 10), yday = new Date(Date.now() - 86400000).toISOString().slice(0, 10), old = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
const rec = deep.records([{ id: 'p', score: 4, content: 'x' }, { id: 'q', score: 9, content: 'y' }], [{ day: old, score: 3, posts: 1 }, { day: yday, score: 9, posts: 2 }, { day: today, score: 1, posts: 1 }]);
check('records: best post, best day, streak', rec.bestPost.id === 'q' && rec.bestDay.day === yday && rec.streak.current === 2 && rec.streak.best === 2 && rec.activeDays === 3, JSON.stringify(rec));
const rec2 = deep.records([], [{ day: yday, score: 0, posts: 1 }]);
check('records: no post today yet does not break the streak', rec2.streak.current === 1 && rec2.bestDay === null);

console.log('\nOn the real schema');
{
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({ args: [], bind(...a) { const c = mk(sql); c.args = a; return c; }, async first() { return db.prepare(sql).get(...this.args) ?? null; }, async run() { db.prepare(sql).run(...this.args); return { success: true }; }, async all() { return { results: db.prepare(sql).all(...this.args) }; } });
  const env = { DB: { prepare: mk } };
  db.exec(`INSERT INTO users (id, email) VALUES ('u', 'u@x.io'); INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('cb', 'u', 'bluesky', 'me', '{}'), ('cm', 'u', 'mastodon', 'me', '{}')`);
  const now = Math.floor(Date.now() / 1000);
  let i = 0;
  for (const [ch, g, text, sc, ago] of [['cb', 'g1', 'Shipping the inbox #buildinpublic', 12, 40], ['cm', 'g1', 'Shipping the inbox #buildinpublic', 4, 40], ['cb', 'g2', 'Small fix today', 1, 35], ['cm', 'g3', 'Another note #buildinpublic', 6, 2]]) {
    const id = 'p' + (++i), sent = now - ago * 86400;
    db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u', ?, ?, ?, 'sent', ?)`).run(id, g, ch, text, sent, sent);
    db.prepare('INSERT INTO post_metrics (post_id, stage, taken_at, likes, replies, reposts) VALUES (?, 2, ?, ?, 0, 0)').run(id, sent + 86400, sc);
    if (ago > 30) db.prepare('INSERT INTO post_metrics (post_id, stage, taken_at, likes, replies, reposts) VALUES (?, 4, ?, ?, 1, 0)').run(id, sent + 30 * 86400, sc);
  }
  const f = { userId: 'u', since: now - 90 * 86400, channels: ['cb', 'cm'], q: '' };
  const free = await deep.deepDive(env, f, false, 'Europe/Kyiv');
  check('free: records and calendar only', free.records.posts === 4 && free.calendar.length === 3 && free.momentum === undefined);
  const pro = await deep.deepDive(env, f, true, 'Europe/Kyiv');
  check('pro: the cross-post is won by Bluesky', pro.cross.groups === 1 && pro.cross.nets[0].type === 'bluesky' && pro.cross.nets[0].wins === 1, JSON.stringify(pro.cross));
  check('pro: hashtag lift is counted', pro.hashtags.length === 1 && pro.hashtags[0].term === '#buildinpublic', JSON.stringify(pro.hashtags));
  check('pro: engagement per channel, no followers = no rate', pro.engagement.length === 2 && pro.engagement.every((e) => e.rate === null));
  check('pro: momentum from the snapshots', pro.momentum.posts === 3, JSON.stringify(pro.momentum));
  check('pro: links read (none yet)', Array.isArray(pro.links) && pro.links.length === 0);
}
{
  const js = readFileSync('public/assets/analytics.js', 'utf8'), html = readFileSync('public/analytics.html', 'utf8');
  check('the tab is in the page and the script', html.includes('id="tab-deep"') && js.includes("['deep', 'Deep dive']") && js.includes('deep: renderDeep'));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
