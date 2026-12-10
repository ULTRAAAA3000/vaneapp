#!/usr/bin/env node
/**
 * Analytics v3: the Activity tab (every network, own data only), the comparison with the previous period, the Formats analysis, the growth of one post
 * and the new CSV kinds, on the REAL code and the REAL schema.sql (in-memory SQLite). Free must get the basics, Pro the rest, and nobody another
 * user's rows.   npm run test:unit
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
  `export * as act from '${root}/functions/api/lib/analyticsactivity.ts';`,
  `export * as query from '${root}/functions/api/lib/analyticsquery.ts';`,
  `export * as overview from '${root}/functions/api/analytics/overview.ts';`,
  `export * as insights from '${root}/functions/api/analytics/insights.ts';`,
  `export * as activity from '${root}/functions/api/analytics/activity.ts';`,
  `export * as postRoute from '${root}/functions/api/analytics/post.ts';`,
  `export * as exportRoute from '${root}/functions/api/analytics/export.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as data from '${root}/functions/api/lib/analyticsdata.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { act, query, overview, insights, activity, postRoute, exportRoute, session, data } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const TG = '11111111-1111-4111-8111-111111111111';
const LI = '22222222-2222-4222-8222-222222222222';
const BS = '33333333-3333-4333-8333-333333333333';
const FOREIGN = '44444444-4444-4444-8444-444444444444';
const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;
const ago = (days, extra = 0) => NOW - Math.round(days * DAY) - extra;

let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function make({ pro = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => {
    const args = [];
    const st = {
      bind(...a) { const c = mk(sql); c.args = a; return c; },
      async first() { return db.prepare(sql).get(...this.args) ?? null; },
      async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
      async all() { return { results: db.prepare(sql).all(...this.args) }; },
      args,
    };
    return st;
  };
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk, async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; } } };
  db.exec(`INSERT INTO users (id, email, timezone) VALUES ('u1', 'a@example.com', 'UTC'), ('u2', 'b@example.com', 'UTC')`);
  db.exec(`INSERT INTO subscriptions (user_id, plan) VALUES ('u1', 'free')`);
  if (pro) db.exec(`INSERT INTO analytics_subscriptions (user_id, status, current_period_end) VALUES ('u1', 'active', NULL)`);
  db.exec(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES
    ('${TG}', 'u1', 'telegram', 'News', 'x'), ('${LI}', 'u1', 'linkedin', 'Company', 'x'), ('${BS}', 'u1', 'bluesky', 'me.bsky.social', 'x'), ('${FOREIGN}', 'u2', 'telegram', 'Other', 'x')`);
  return { db, env };
}

/** A post row. status 'sent' gets sent_at (default: right on time); 'failed' keeps no sent_at. */
function put(db, o) {
  const r = { id: uuid(), user: 'u1', ch: TG, content: 'hello', media: '[]', at: ago(1), status: 'sent', delay: 0, error: null, ext: 'ext', ...o };
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status, external_id, error, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(r.id, r.id, r.user, r.ch, r.content, r.media, r.at, r.status, r.status === 'sent' ? r.ext : null, r.error, r.status === 'sent' ? r.at + r.delay : null);
  return r.id;
}
const metrics = (db, id, stage, likes, replies, reposts, views = null) =>
  db.prepare(`INSERT INTO post_metrics (post_id, stage, taken_at, views, likes, replies, reposts) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, stage, NOW, views, likes, replies, reposts);

async function call(env, handler, { path, user = 'u1' }) {
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), user);
  const req = new Request(`https://vaneapp.dev${path}`, { method: 'GET', headers: { cookie: `vane_session=${t}`, 'cf-connecting-ip': '203.0.113.9' } });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { /* CSV */ }
  return { status: res.status, data, text, headers: res.headers };
}

console.log('\nFailure reasons');
{
  check('links, ids and long numbers are folded away', act.reasonOf('Failed at https://api.x.com/v2/1234567890?a=1 for 8c1f3b2a-1111-4222-8333-444455556666 code 1234567') === 'Failed at <link> for <id> code #');
  check('equal causes get one text', act.reasonOf('Rate limit 429, retry in 3600 s') === act.reasonOf('Rate limit 429, retry in 7200 s'));
  check('an empty or missing reason has a readable text', act.reasonOf(null) === 'No reason was recorded' && act.reasonOf('   ') === 'No reason was recorded');
  check('a long text is cut to 110 characters', act.reasonOf('x'.repeat(500)).length === 110);
}

console.log('\nStreaks');
{
  const iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  const d = (n) => ({ day: iso(NOW - n * DAY), sent: 1 });
  const s1 = act.streaks([d(0), d(1), d(2), d(5)], NOW);
  check('three days in a row ending today', s1.current === 3 && s1.longest === 3 && s1.activeDays === 4, JSON.stringify(s1));
  const s2 = act.streaks([d(1), d(2)], NOW);
  check('today still empty: the run that ended yesterday still counts', s2.current === 2, JSON.stringify(s2));
  const s3 = act.streaks([d(3), d(4), d(5), d(6), d(0)], NOW);
  check('an older longer run is the longest, the current one is only today', s3.current === 1 && s3.longest === 4, JSON.stringify(s3));
  check('days with only failures do not count', act.streaks([{ day: iso(NOW), sent: 0 }], NOW).current === 0);
  check('no data', act.streaks([], NOW).current === 0 && act.streaks([], NOW).longest === 0);
}

console.log('\nTraits of a post');
{
  const t = query.formatTraits('Why do we ship on Friday? #dev #ship #fun https://x.dev/a', '["k1"]');
  check('media, question, link and 3 hashtags are seen', t.media === 'With media' && t.question === 'Asks a question' && t.link === 'With a link' && t.hashtags === '3 or more hashtags', JSON.stringify(t));
  const u = query.formatTraits('plain', '[]');
  check('a plain post', u.media === 'Text only' && u.question === 'No question' && u.link === 'No link' && u.hashtags === 'No hashtags' && u.length.startsWith('Short'));
  check('a broken media value counts as no media', query.formatTraits('a', 'not json').media === 'Text only');
  check('length buckets', query.formatTraits('a'.repeat(79), '[]').length.startsWith('Short') && query.formatTraits('a'.repeat(80), '[]').length.startsWith('Medium') && query.formatTraits('a'.repeat(200), '[]').length.startsWith('Long'));
  check('a # inside a word is not a hashtag', query.formatTraits('issue#12 and c#', '[]').hashtags === 'No hashtags');
  check('hashtags in other alphabets count', query.formatTraits('привіт #новини #київ', '[]').hashtags === '1–2 hashtags');
}

console.log('\nActivity: counts on the real tables');
{
  const { db, env } = make();
  put(db, { ch: TG, at: ago(1) }); put(db, { ch: TG, at: ago(2), media: '["a"]', content: 'x'.repeat(100) });
  put(db, { ch: LI, at: ago(2) });
  put(db, { ch: LI, at: ago(3), status: 'failed', error: 'LinkedIn said 401 for https://api.linkedin.com/x' });
  put(db, { ch: LI, at: ago(4), status: 'failed', error: 'LinkedIn said 401 for https://api.linkedin.com/y' });
  put(db, { ch: TG, at: ago(5), status: 'failed', error: null });
  put(db, { ch: TG, at: NOW + 3600, status: 'scheduled' });
  put(db, { ch: TG, at: ago(1), status: 'cancelled' });
  put(db, { ch: FOREIGN, user: 'u2', at: ago(1) });
  const f = { userId: 'u1', since: ago(30), until: NOW + 1, channels: [TG, LI] };
  const t = await act.activityTotals(env, f);
  check('sent, failed and media are counted; cancelled and scheduled are not', t.sent === 3 && t.failed === 3 && t.media === 1, JSON.stringify(t));
  check('the average length of sent posts', t.avgLen === Math.round((5 + 100 + 5) / 3), String(t.avgLen));
  check('even if a foreign channel id slips into the list, the user filter keeps its posts out', (await act.activityTotals(env, { ...f, channels: [TG, FOREIGN] })).sent === 2);
  check('only the chosen channels are counted', (await act.activityTotals(env, { ...f, channels: [LI] })).sent === 1);
  check('no channel chosen → nothing, not everything', (await act.activityTotals(env, { ...f, channels: [] })).sent === 0);
  check('upcoming = waiting posts on the chosen channels', (await act.activityUpcoming(env, 'u1', [TG, LI])) === 1 && (await act.activityUpcoming(env, 'u1', [LI])) === 0 && (await act.activityUpcoming(env, 'u1', [])) === 0);
  const daily = await act.activityDaily(env, f);
  check('daily rows carry sent and failed per day', daily.reduce((a, r) => a + r.sent, 0) === 3 && daily.reduce((a, r) => a + r.failed, 0) === 3);
  const byCh = await act.activityByChannel(env, f);
  check('per channel, busiest first', byCh[0].channel_id === TG || byCh[0].sent >= byCh[1].sent, JSON.stringify(byCh));
  const fails = await act.activityFailures(env, f);
  check('equal failures are grouped, the most frequent first', fails[0].count === 2 && fails[0].reason.includes('<link>') && fails.length === 2, JSON.stringify(fails));
  check('a failure with no recorded reason has its own line', fails.some((x) => x.reason === 'No reason was recorded' && x.count === 1));
  const old = await act.activityTotals(env, { ...f, since: ago(60), until: ago(30) });
  check('an earlier window sees nothing of this one', old.sent === 0 && old.failed === 0);
}

console.log('\nActivity: punctuality and habits');
{
  const { db, env } = make();
  for (let i = 0; i < 18; i++) put(db, { at: ago(1, i * 60), delay: 5 });
  put(db, { at: ago(2), delay: 600 }); put(db, { at: ago(3), delay: 900 });
  const f = { userId: 'u1', since: ago(30), until: NOW + 1, channels: [TG] };
  const p = await act.activityPunctuality(env, f);
  check('90% went out within two minutes', p.n === 20 && p.onTimePct === 90, JSON.stringify(p));
  check('the slowest 5% is reported', p.p95Sec >= 600, JSON.stringify(p));
  check('an empty window has no invented numbers', (await act.activityPunctuality(env, { ...f, channels: [LI] })).onTimePct === null);
  // 2026-10-14 is a Wednesday: 10:30 UTC is slot 3 (09–12), 23:30 UTC is slot 7 (21–24)
  const wed = Math.floor(Date.parse('2026-10-14T10:30:00Z') / 1000);
  const late = Math.floor(Date.parse('2026-10-14T23:30:00Z') / 1000);
  const h = make();
  put(h.db, { at: wed }); put(h.db, { at: wed + 60 }); put(h.db, { at: late });
  const wide = { userId: 'u1', since: 0, until: NOW + 1, channels: [TG] };
  const utc = await act.activityHabits(h.env, wide, 'UTC');
  check('Wednesday 10:30 UTC lands in Wed, slot 09–12; the late one in Wed 21–24', utc[2][3] === 2 && utc[2][7] === 1, JSON.stringify(utc[2]));
  const tokyo = await act.activityHabits(h.env, wide, 'Asia/Tokyo');
  check('in Tokyo the same posts are 19:30 Wed (slot 18–21) and 08:30 Thu (slot 06–09)', tokyo[2][6] === 2 && tokyo[3][2] === 1, JSON.stringify([tokyo[2], tokyo[3]]));
  check('an unknown time zone falls back to UTC instead of failing', (await act.activityHabits(h.env, wide, 'Mars/Base'))[2][3] === 2);
}

console.log('\nPrevious period and Formats');
{
  const { db, env } = make();
  const a = put(db, { ch: BS, at: ago(2), content: 'Why? #a #b #c', media: '["m"]' }); metrics(db, a, 2, 10, 2, 0);
  const b = put(db, { ch: BS, at: ago(3), content: 'plain text' }); metrics(db, b, 2, 2, 0, 0);
  const c = put(db, { ch: BS, at: ago(4), content: 'another plain one' }); metrics(db, c, 2, 4, 0, 0);
  const old = put(db, { ch: BS, at: ago(40), content: 'old post' }); metrics(db, old, 1, 7, 1, 1, 50);
  const f = { userId: 'u1', since: ago(30), channels: [BS], q: '' };
  const now = await query.queryTotals(env, f);
  const prev = await query.queryTotals(env, { ...f, since: ago(60), until: ago(30) });
  check('this period', now.posts === 3 && now.likes === 16, JSON.stringify(now));
  check('the previous period of the same length', prev.posts === 1 && prev.likes === 7 && prev.views === 50, JSON.stringify(prev));
  check('without `until` nothing changes for the old callers', (await query.queryTotals(env, { ...f, since: ago(60) })).posts === 4);
  const fm = await query.queryFormats(env, f);
  const g = (k) => fm.groups.find((x) => x.key === k);
  check('only posts that already have numbers are compared', fm.n === 3);
  check('media: with media averages 12, text only 3, best first', g('media').rows[0].label === 'With media' && g('media').rows[0].avg === 12 && g('media').rows[1].avg === 3, JSON.stringify(g('media')));
  check('hashtags: 3 or more → 12', g('hashtags').rows.find((r) => r.label === '3 or more hashtags').avg === 12);
  check('a trait nobody used does not show up as an empty row', !g('link') || !g('link').rows.some((r) => r.label === 'With a link'));
}

console.log('\nRoute: GET /api/analytics/activity');
{
  const { db, env } = make();
  put(db, { ch: LI, at: ago(1) }); put(db, { ch: LI, at: ago(2) }); put(db, { ch: TG, at: ago(2) });
  put(db, { ch: LI, at: ago(3), status: 'failed', error: 'expired token' });
  put(db, { ch: FOREIGN, user: 'u2', at: ago(1) });
  const r = await call(env, activity.onRequestGet, { path: '/api/analytics/activity?days=365' });
  check('Free: 200, and the period is capped at 30 days', r.status === 200 && r.data.ok && r.data.pro === false && r.data.days === 30, JSON.stringify(r.data).slice(0, 200));
  check('a network that gives no numbers back (LinkedIn) still has its activity', r.data.byNetwork.find((n) => n.type === 'linkedin')?.sent === 2);
  check('all of the user’s channels are selected by default, never another user’s', r.data.selected.length === 3 && !r.data.selected.includes(FOREIGN));
  check('another user’s post is not counted', r.data.totals.sent === 3 && r.data.totals.failed === 1);
  check('Free gets the comparison, the streak and the upcoming count', r.data.prev && r.data.streak && typeof r.data.upcoming === 'number');
  check('Free does not get the Pro parts', r.data.habits === undefined && r.data.failures === undefined && r.data.punctuality === undefined && r.data.byChannel === undefined);
  const one = await call(env, activity.onRequestGet, { path: `/api/analytics/activity?channels=${TG}` });
  check('one channel can be picked', one.data.selected.length === 1 && one.data.totals.sent === 1);
  const stolen = await call(env, activity.onRequestGet, { path: `/api/analytics/activity?channels=${FOREIGN}` });
  check('asking for someone else’s channel falls back to your own, and leaks nothing', !stolen.data.selected.includes(FOREIGN) && stolen.data.totals.sent === 3);
  check('days below 7 are ignored', (await call(env, activity.onRequestGet, { path: '/api/analytics/activity?days=1' })).data.days === 30);
}
{
  const { db, env } = make({ pro: true });
  put(db, { ch: LI, at: ago(100) }); put(db, { ch: TG, at: ago(2) }); put(db, { ch: TG, at: ago(3), status: 'failed', error: 'boom 4242' });
  const r = await call(env, activity.onRequestGet, { path: '/api/analytics/activity?days=365' });
  check('Pro: 365 days are allowed', r.data.pro === true && r.data.days === 365 && r.data.totals.sent === 2);
  check('Pro: habits are a 7 × 8 grid', r.data.habits.length === 7 && r.data.habits.every((row) => row.length === 8) && r.data.habits.flat().reduce((a, b) => a + b, 0) === 2);
  check('Pro: failure reasons, punctuality and the per-channel table', r.data.failures[0].reason === 'boom #' && r.data.punctuality.n === 2 && r.data.byChannel.length === 2);
  check('Pro: the time zone of the user is reported', r.data.timeZone === 'UTC');
}

console.log('\nRoute: GET /api/analytics/overview (previous period)');
{
  const { db, env } = make();
  const a = put(db, { ch: BS, at: ago(2) }); metrics(db, a, 1, 5, 0, 0);
  const b = put(db, { ch: BS, at: ago(40) }); metrics(db, b, 1, 3, 0, 0);
  const r = await call(env, overview.onRequestGet, { path: `/api/analytics/overview?days=30&channels=${BS}` });
  check('Free gets totals and the previous period', r.status === 200 && r.data.totals.likes === 5 && r.data.prev.likes === 3 && r.data.prev.posts === 1, JSON.stringify(r.data.prev));
}

console.log('\nRoute: GET /api/analytics/insights (Formats)');
{
  const free = make();
  const denied = await call(free.env, insights.onRequestGet, { path: '/api/analytics/insights' });
  check('Free: 402 pro_required', denied.status === 402 && denied.data.code === 'pro_required');
  const { db, env } = make({ pro: true });
  const a = put(db, { ch: BS, at: ago(2), content: 'Why? https://x.dev' }); metrics(db, a, 2, 4, 1, 0);
  const r = await call(env, insights.onRequestGet, { path: `/api/analytics/insights?days=90&channels=${BS}` });
  check('Pro: findings come along (too few posts: not enough, with how many are needed)', r.status === 200 && r.data.findings && r.data.findings.enough === false && r.data.findings.need === 8 && r.data.findings.measured === 1, JSON.stringify(r.data.findings));
  check('Pro: formats come with compare and best times', r.status === 200 && r.data.formats.n === 1 && r.data.formats.groups.length > 0 && Array.isArray(r.data.compare));
}

console.log('\nRoute: GET /api/analytics/post (growth)');
{
  const free = make();
  const fid = put(free.db, { ch: BS });
  check('Free: 402', (await call(free.env, postRoute.onRequestGet, { path: `/api/analytics/post?id=${fid}` })).status === 402);
  const { db, env } = make({ pro: true });
  const id = put(db, { ch: BS, at: ago(10) });
  metrics(db, id, 2, 8, 1, 0); metrics(db, id, 1, 3, 0, 0); metrics(db, id, 3, 15, 2, 1);
  const other = put(db, { ch: FOREIGN, user: 'u2', at: ago(10) });
  metrics(db, other, 1, 99, 0, 0);
  const r = await call(env, postRoute.onRequestGet, { path: `/api/analytics/post?id=${id}` });
  check('Pro: the snapshots come in order of age', r.status === 200 && r.data.stages.map((s) => s.stage).join() === '1,2,3' && r.data.stages[2].likes === 15, JSON.stringify(r.data));
  check('another user’s post is a plain 404', (await call(env, postRoute.onRequestGet, { path: `/api/analytics/post?id=${other}` })).status === 404);
  check('a bad id is 400', (await call(env, postRoute.onRequestGet, { path: '/api/analytics/post?id=abc' })).status === 400);
  const scheduled = put(db, { ch: BS, status: 'scheduled', at: NOW + 999 });
  check('a post that is not sent yet is 404', (await call(env, postRoute.onRequestGet, { path: `/api/analytics/post?id=${scheduled}` })).status === 404);
}

console.log('\nRoute: GET /api/analytics/export (kinds)');
{
  const free = make();
  check('Free: 402', (await call(free.env, exportRoute.onRequestGet, { path: '/api/analytics/export?kind=activity' })).status === 402);
  const { db, env } = make({ pro: true });
  db.exec(`UPDATE channels SET name = '=SUM(A1)' WHERE id = '${LI}'`);
  put(db, { ch: LI, at: ago(2) }); put(db, { ch: LI, at: ago(2), status: 'failed', error: 'x' }); put(db, { ch: TG, at: ago(1) });
  const day = (n) => new Date((NOW - n * DAY) * 1000).toISOString().slice(0, 10);
  db.prepare(`INSERT INTO channel_followers (channel_id, day, followers) VALUES (?, ?, ?), (?, ?, ?)`).run(BS, day(3), 10, BS, day(1), 14);
  const a = await call(env, exportRoute.onRequestGet, { path: '/api/analytics/export?kind=activity&days=30' });
  check('activity CSV: header and one line per day and channel', a.status === 200 && a.text.startsWith('"day","network","channel","sent","failed"') && a.text.split('\r\n').length === 3, a.text);
  check('activity CSV: file name', a.headers.get('content-disposition').includes('vane-activity.csv'));
  check('activity CSV: a name that starts with = is defused', a.text.includes(`"'=SUM(A1)"`), a.text);
  const f = await call(env, exportRoute.onRequestGet, { path: `/api/analytics/export?kind=followers&days=30&channels=${BS}` });
  check('followers CSV: one line per day, in order', f.text.split('\r\n').length === 3 && f.text.includes('"14"') && f.headers.get('content-disposition').includes('vane-followers.csv'), f.text);
  const other = await call(env, exportRoute.onRequestGet, { path: `/api/analytics/export?kind=followers&channels=${FOREIGN}` });
  check('followers CSV: another user’s channel is not exported', !other.text.includes('Other'));
  const p = await call(env, exportRoute.onRequestGet, { path: '/api/analytics/export' });
  check('the default CSV is still the posts one', p.text.startsWith('"date","network","channel","text"') && p.headers.get('content-disposition').includes('vane-analytics.csv'));
}

console.log('\nThe Vane profile as a channel');
{
  const VN = '55555555-5555-4555-8555-555555555555';
  const { db, env } = make();
  db.exec(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('${VN}', 'u1', 'vane', '@me', '')`);
  const names = async () => (await query.listChannels(env, 'u1', '0000')).map((c) => c.type);
  check('a profile with no post is not listed', !(await names()).includes('vane'));
  const p1 = put(db, { ch: VN, at: ago(1), content: 'first on my page' });
  const list = await query.listChannels(env, 'u1', '0000');
  const v = list.find((c) => c.type === 'vane');
  check('with one post the profile joins the channels by itself, and gives numbers', !!v && v.results === true && v.posts === 1, JSON.stringify(v));
  {
    const x = make();
    x.db.exec(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('${VN}', 'u1', 'vane', '@me', '')`);
    put(x.db, { ch: VN, status: 'failed' }); put(x.db, { ch: VN, status: 'scheduled', at: NOW + 3600 }); put(x.db, { ch: VN, status: 'cancelled' });
    check('failed, scheduled and cancelled posts do not make the profile a channel', !(await query.listChannels(x.env, 'u1', '0000')).some((c) => c.type === 'vane'));
  }
  check('pickChannels(all) takes the profile along with the networks that give numbers', query.pickChannels('all', list).includes(VN));

  // reactions come from the profile tables; the author's own like and repost do not count
  db.exec(`INSERT INTO users (id, email, timezone) VALUES ('u3', 'c@example.com', 'UTC'), ('u4', 'd@example.com', 'UTC')`);
  db.prepare(`INSERT INTO profile_post_likes (post_id, user_id) VALUES (?, 'u2'), (?, 'u3'), (?, 'u1')`).run(p1, p1, p1);
  db.prepare(`INSERT INTO profile_post_reposts (post_id, user_id) VALUES (?, 'u2'), (?, 'u1')`).run(p1, p1);
  db.prepare(`INSERT INTO profile_post_comments (id, post_id, user_id, body) VALUES (?, ?, 'u4', 'nice'), (?, ?, 'u2', 'agree'), (?, ?, 'u1', 'thanks')`).run(uuid(), p1, uuid(), p1, uuid(), p1);
  const f = { userId: 'u1', since: ago(30), channels: [VN], q: '' };
  const t = await query.queryTotals(env, f);
  check('totals: 2 likes, 2 comments, 1 repost; the author’s own are left out', t.posts === 1 && t.likes === 2 && t.replies === 2 && t.reposts === 1, JSON.stringify(t));
  const posts = await query.queryPosts(env, f, 'reactions', 10, 0);
  check('the post row carries the same numbers and is not "waiting for numbers" (stage 0, not null)', posts.items[0].likes === 2 && posts.items[0].stage === 0, JSON.stringify(posts.items[0]));
  const daily = await query.queryDaily(env, f);
  check('daily numbers add up too', daily.reduce((a, r) => a + r.likes, 0) === 2 && daily.reduce((a, r) => a + r.reposts, 0) === 1);

  // a network post and a Vane post side by side: only the network one keeps its snapshot numbers
  const tgPost = put(db, { ch: TG, at: ago(1) }); metrics(db, tgPost, 2, 7, 1, 0, 100);
  const both = await query.queryTotals(env, { ...f, channels: [VN, TG] });
  check('mixed: network numbers from post_metrics, Vane numbers from the profile', both.posts === 2 && both.likes === 9 && both.views === 100, JSON.stringify(both));
  check('best-times style queries (which need hour/day snapshots) still leave the profile out', (await query.queryBestTimes(env, { ...f, channels: [VN] }, 'UTC')).top.length === 0);

  // the Overview figures say how much of each total is Vane's (it is part of the total, not added to it)
  check('totals carry the Vane share: 1 post, 2 likes, 2 comments, 1 repost out of the mixed 2 posts and 9 likes', both.vane_posts === 1 && both.vane_likes === 2 && both.vane_replies === 2 && both.vane_reposts === 1 && both.posts === 2, JSON.stringify(both));
  check('with no Vane channel chosen the share is zero', (await query.queryTotals(env, { ...f, channels: [TG] })).vane_posts === 0 && (await query.queryTotals(env, { ...f, channels: [TG] })).vane_likes === 0);
  const mixedDaily = await query.queryDaily(env, { ...f, channels: [VN, TG] });
  check('daily rows carry the Vane share too, never more than the day’s total', mixedDaily.reduce((a, r) => a + r.vane_likes, 0) === 2 && mixedDaily.every((r) => r.vane_likes <= r.likes && r.vane_posts <= r.posts), JSON.stringify(mixedDaily));
  const ov = await call(env, overview.onRequestGet, { path: '/api/analytics/overview?days=30&channels=' + VN + ',' + TG });
  check('the Overview endpoint returns it for the period and the one before', ov.data.totals.vane_likes === 2 && ov.data.prev.vane_likes === 0 && ov.data.daily.every((r) => typeof r.vane_posts === 'number'), JSON.stringify(ov.data.totals));
  // activity: Vane's share of what was published
  put(db, { ch: VN, at: ago(2) }); put(db, { ch: TG, at: ago(2) }); put(db, { ch: TG, at: ago(3), status: 'failed', error: 'x' });
  const af = { userId: 'u1', since: ago(30), until: NOW + 1, channels: [VN, TG] };
  const at = await act.activityTotals(env, af);
  check('activity totals: 4 sent (2 of them on Vane), 1 failed', at.sent === 4 && at.vane === 2 && at.failed === 1, JSON.stringify(at));
  const ad = await act.activityDaily(env, af);
  check('daily rows say how many of the sent posts were on Vane', ad.reduce((a, r) => a + r.vane, 0) === 2 && ad.every((r) => r.vane <= r.sent), JSON.stringify(ad));
  check('only the Vane channel chosen: everything sent is Vane', (await act.activityTotals(env, { ...af, channels: [VN] })).vane === 2);
  check('without the Vane channel the share is zero', (await act.activityTotals(env, { ...af, channels: [TG] })).vane === 0);
  const res = await call(env, activity.onRequestGet, { path: '/api/analytics/activity?days=30' });
  check('the Activity endpoint returns the Vane share (totals, previous period, each day)', res.data.totals.vane === 2 && res.data.prev.vane === 0 && res.data.daily.every((r) => typeof r.vane === 'number'), JSON.stringify(res.data.totals));
}

console.log('\nThe Vane profile in every tab');
{
  const VN = '55555555-5555-4555-8555-555555555555';
  const dayOf = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  const { db, env } = make({ pro: true });
  db.exec(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('${VN}', 'u1', 'vane', '@me', '')`);
  db.exec(`INSERT INTO users (id, email, timezone) VALUES ('u3', 'c@example.com', 'UTC'), ('u4', 'd@example.com', 'UTC')`);
  const like = (post, user, at) => db.prepare(`INSERT INTO profile_post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)`).run(post, user, at);
  const repost = (post, user, at) => db.prepare(`INSERT INTO profile_post_reposts (post_id, user_id, created_at) VALUES (?, ?, ?)`).run(post, user, at);
  const comment = (post, user, at) => db.prepare(`INSERT INTO profile_post_comments (id, post_id, user_id, body, created_at) VALUES (?, ?, ?, 'hi', ?)`).run(uuid(), post, user, at);

  // 4 posts old enough to count (3 of them in the same weekday and 3-hour slot) and one that is 10 minutes old
  const p10 = put(db, { ch: VN, at: ago(10) });
  const p7 = put(db, { ch: VN, at: ago(7) }), p14 = put(db, { ch: VN, at: ago(14) }), p21 = put(db, { ch: VN, at: ago(21) });
  const fresh = put(db, { ch: VN, at: NOW - 600 });
  like(p7, 'u2', ago(7) + 60); like(p7, 'u3', ago(7) + 90); like(p14, 'u2', ago(14) + 60); like(fresh, 'u2', NOW - 300);

  // followers: three people, one 10 days ago and two 3 days ago
  const follow = (who, at) => db.prepare(`INSERT INTO profile_follows (follower_id, followee_id, created_at) VALUES (?, 'u1', ?)`).run(who, at);
  follow('u2', ago(10)); follow('u3', ago(3)); follow('u4', ago(3));
  const list = await query.listChannels(env, 'u1', dayOf(ago(5)));
  const v = list.find((c) => c.type === 'vane');
  check('the profile counts followers: 3 now, 1 at the start of a 5-day window', !!v && v.followers === true && v.now === 3 && v.first === 1, JSON.stringify(v));
  const series = (await data.followerSeries(env, 'u1', dayOf(ago(12)))).filter((p) => p.channel_id === VN);
  const at = (d) => series.find((p) => p.day === dayOf(ago(d)))?.followers;
  check('its history is rebuilt day by day from the dates of the follows', series.length >= 12 && at(12) === 0 && at(10) === 1 && at(4) === 1 && at(3) === 3 && series[series.length - 1].followers === 3, JSON.stringify(series.map((p) => p.followers)));
  check('the history never goes down', series.every((p, i) => i === 0 || p.followers >= series[i - 1].followers));
  const csv = await data.followerRows(env, 'u1', dayOf(ago(12)), [VN]);
  check('the followers CSV has the profile, with its name', csv.length === series.length && csv.every((r) => r.type === 'vane' && r.name === '@me'));
  check('the weekly summary lists the profile like the other networks', (await data.followerSummary(env, 'u1', dayOf(ago(5)))).some((r) => r.type === 'vane' && r.now === 3 && r.first === 1));
  
  // best times and formats: the posts that are at least an hour old, counted by their live reactions
  const f = { userId: 'u1', since: ago(60), channels: [VN], q: '' };
  const bt = await query.queryBestTimes(env, f, 'UTC');
  const nTotal = bt.grid.reduce((a, row) => a + row.reduce((b, c) => b + c.n, 0), 0);
  check('Best times reads the profile: 4 posts counted, the one that is 10 minutes old is not', nTotal === 4, String(nTotal));
  check('the weekday slot with 3 posts is the best one, with their average reactions', bt.top.length === 1 && bt.top[0].n === 3 && bt.top[0].avg === 1, JSON.stringify(bt.top));
  const fm = await query.queryFormats(env, f);
  check('Formats reads the profile too (4 posts)', fm.n === 4 && fm.groups.length > 0, JSON.stringify(fm.n));

  // compare: the profile is a row of its own
  const cmp = await query.queryCompare(env, f);
  check('Compare has the profile: 5 posts and 4 reactions (a fresh post counts here, with its live number)', cmp.length === 1 && cmp[0].type === 'vane' && cmp[0].posts === 5 && cmp[0].reactions === 4, JSON.stringify(cmp));

  // growth of one post, read back from the dates of its reactions
  like(p10, 'u2', ago(10) + 600); like(p10, 'u3', ago(10) + 7200); comment(p10, 'u4', ago(10) + 3 * DAY); repost(p10, 'u2', ago(10) + 8 * DAY); like(p10, 'u1', ago(10) + 60);
  const gr = await call(env, postRoute.onRequestGet, { path: `/api/analytics/post?id=${p10}` });
  const st = gr.data.stages;
  check('growth: stages 1 to 3 have passed for a 10-day-old post, stage 4 (30 days) has not', gr.status === 200 && st.length === 3 && st.map((x) => x.stage).join() === '1,2,3', JSON.stringify(st));
  check('growth: reactions are counted up to each stage (the author’s own like is left out)', st[0].likes === 1 && st[1].likes === 2 && st[2].likes === 2 && st[2].replies === 1 && st[2].reposts === 0 && st[2].views === null, JSON.stringify(st));

  // the numbers about the profile itself, in the Overview
  db.prepare(`INSERT INTO profile_visits (profile_user_id, visitor_id, first_at, last_at, visits) VALUES ('u1', 'u2', ?, ?, 3), ('u1', 'u3', ?, ?, 1), ('u1', 'u4', ?, ?, 1)`).run(ago(2), ago(1), ago(40), ago(1), ago(50), ago(45));
  const st2 = await data.vaneProfileStats(env, 'u1', ago(30));
  check('profile stats: 3 followers (all new in 30 days), 2 visitors in the period (1 of them new)', st2.followers === 3 && st2.newFollowers === 3 && st2.visitors === 2 && st2.newVisitors === 1, JSON.stringify(st2));
  const ov = await call(env, overview.onRequestGet, { path: `/api/analytics/overview?days=30&channels=${VN}` });
  check('the Overview carries them when the profile is chosen', ov.data.vane && ov.data.vane.followers === 3 && ov.data.vane.visitors === 2, JSON.stringify(ov.data.vane));
  const ov2 = await call(env, overview.onRequestGet, { path: `/api/analytics/overview?days=30&channels=${TG}` });
  check('and not when it is not', ov2.data.vane === null);
  check('the followers chart of the Overview has the profile line only when the profile is chosen', ov.data.series.filter((p) => p.channel_id === VN).length >= 12 && ov2.data.series.filter((p) => p.channel_id === VN).length === 0);
  const ins = await call(env, insights.onRequestGet, { path: `/api/analytics/insights?days=60&channels=${VN}` });
  check('the Insights endpoint (Compare, Best times, Formats) answers for the profile', ins.data.compare.some((c) => c.type === 'vane') && ins.data.best.top.length === 1 && ins.data.formats.n === 4, JSON.stringify(ins.data.best.top));
  const fx = await call(env, exportRoute.onRequestGet, { path: `/api/analytics/export?kind=followers&days=14&channels=${VN}` });
  check('the followers CSV export has the profile', fx.status === 200 && fx.text.includes('"vane","\'@me"'), fx.text.slice(0, 120));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
