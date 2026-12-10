#!/usr/bin/env node
/** The arithmetic behind "what works": same-age comparison, the person's own time zone, the usual result of each network, trust in small groups, and the registry of networks.   npm run test:unit */
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as core from '${root}/functions/api/lib/perfcore.ts';`,
  `export * as pro from '${root}/functions/api/lib/mcppro.ts';`,
  `export * as metrics from '${root}/functions/api/lib/metrics.ts';`,
  `export * as query from '${root}/functions/api/lib/analyticsquery.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { core, pro, metrics, query } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const DAY = 86400;
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0) / 1000;

console.log('\nThe small tools');
check('median of an odd and an even list', core.median([5, 1, 3]) === 3 && core.median([1, 2, 3, 4]) === 2.5 && core.median([]) === 0);
check('one viral post does not move the usual result (median 2, not mean 22)', core.median([1, 2, 2, 3, 100]) === 2);
check('lift: as usual, up and down; a usual of 0 does not divide by zero', core.liftOf(4, 4) === 0 && core.liftOf(9, 4) === 1 && core.liftOf(0, 4) === -0.8 && Number.isFinite(core.liftOf(5, 0)));
check('percent is written for people', core.percent(0.34) === '+34%' && core.percent(-0.12) === '-12%' && core.percent(0) === 'as usual');
check('trust grows with the number of posts', core.confidenceFor(2) === 'low' && core.confidenceFor(5) === 'medium' && core.confidenceFor(11) === 'medium' && core.confidenceFor(12) === 'high');
check('a network needs 3 measured posts to have a usual result', core.baselines([{ t: 'a', s: 1 }, { t: 'a', s: 3 }], (r) => r.t, (r) => r.s).size === 0 && core.baselines([1, 2, 3].map((s) => ({ t: 'a', s })), (r) => r.t, (r) => r.s).get('a') === 2);
check('a wrong time zone falls back to UTC', core.safeZone('Not/AZone') === 'UTC' && core.safeZone('Europe/Kyiv') === 'Europe/Kyiv' && core.safeZone(undefined) === 'UTC');
{
  const sat2330 = Date.UTC(2026, 11, 12, 23, 30) / 1000;     // Saturday 23:30 UTC
  const u = core.zoned(sat2330, 'UTC'), k = core.zoned(sat2330, 'Europe/Kyiv');
  check('the same moment is Saturday evening in UTC and already Sunday 01:30 in Kyiv', u.name === 'Sat' && u.hour === 23 && k.name === 'Sun' && k.hour === 1 && k.weekday === 6, JSON.stringify([u, k]));
}

console.log('\nThe registry of networks');
check('every network the cron reads is in the registry, Telegram is not', metrics.METRIC_PLATFORMS.join() === 'bluesky,mastodon,devto' && !metrics.METRIC_PLATFORMS.includes('telegram'));
check('each source can read: one post or a batch', metrics.METRIC_SOURCES.every((s) => typeof s.one === 'function' || typeof s.many === 'function'));
check('the dashboard offers the same networks (one list, not two)', query.SUPPORTED_RESULTS === metrics.METRIC_PLATFORMS);

console.log('\nanalyze(): same age, own time zone, the usual result');
const row = (o) => ({ id: Math.random().toString(36).slice(2), type: 'bluesky', sent_at: NOW - 3 * DAY, len: 120, has_media: 0, snippet: 'post', views: 100, likes: 1, replies: 0, reposts: 0, ...o });
{
  // Friday 23:30 UTC = Saturday 01:30 in Kyiv
  const fri = Date.UTC(2026, 11, 4, 23, 30) / 1000;
  const rows = [row({ sent_at: fri }), row({ sent_at: fri - 7 * DAY }), row({ sent_at: fri - 14 * DAY })];
  const utc = pro.analyze(rows, { tz: 'UTC', now: NOW }), kyiv = pro.analyze(rows, { tz: 'Europe/Kyiv', now: NOW });
  check('in UTC these are Friday posts at 21-24', utc.byWeekday[0].label === 'Fri' && utc.bySlot[0].label === '21-24', JSON.stringify([utc.byWeekday, utc.bySlot]));
  check('for a person in Kyiv they are Saturday posts at 00-03', kyiv.byWeekday[0].label === 'Sat' && kyiv.bySlot[0].label === '00-03' && kyiv.timeZone === 'Europe/Kyiv', JSON.stringify([kyiv.byWeekday, kyiv.bySlot]));
}
{
  // two networks with different scales: Bluesky usually 2, Mastodon usually 20
  const rows = [];
  for (const l of [1, 2, 2, 3]) rows.push(row({ type: 'bluesky', likes: l }));
  for (const l of [18, 20, 20, 22]) rows.push(row({ type: 'mastodon', likes: l }));
  rows.push(row({ type: 'bluesky', likes: 6, snippet: 'strong on Bluesky' }));      // 3x its usual
  rows.push(row({ type: 'mastodon', likes: 22, snippet: 'ordinary on Mastodon' })); // just above its usual
  const a = pro.analyze(rows, { tz: 'UTC', now: NOW });
  check('each network has its own usual result (median)', a.byPlatform.find((p) => p.platform === 'bluesky').usual === 2 && a.byPlatform.find((p) => p.platform === 'mastodon').usual === 20);
  check('the best post is the one that beat ITS network, not the one with the most likes', a.top[0].snippet === 'strong on Bluesky', a.top.map((r) => r.snippet).join('|'));
}
{
  // a post made a day ago has no snapshot yet; Telegram never has one
  const rows = [row({ views: null, likes: null, replies: null, reposts: null, sent_at: NOW - 3 * 3600 }), row({ type: 'telegram', views: null, likes: null, replies: null, reposts: null }), row()];
  const a = pro.analyze(rows, { tz: 'UTC', now: NOW });
  check('a young post is waiting, a Telegram post is not', a.waiting === 1 && a.measured === 1);
  const text = pro.renderAnalysis(a, 30);
  check('the text says Telegram gives no results and the young post is not counted yet', /telegram: 1 posts?\. This network does not share results/.test(text) && /still to come/.test(text), text);
  check('nothing is invented for a network that gives nothing', !/telegram: 1 posts, 0 measured/.test(text));
  const empty = pro.renderAnalysis(pro.analyze([row({ views: null, likes: null, replies: null, reposts: null, sent_at: NOW - 3600 })], { now: NOW }), 30);
  check('only waiting posts: the assistant is told results are being collected', /still waiting for the one-day snapshot/.test(empty) && /Do not invent numbers/.test(empty));
}
{
  const rows = [];
  for (let i = 0; i < 10; i++) rows.push(row({ likes: 2, has_media: 0, sent_at: NOW - (i + 1) * DAY }));
  rows.push(row({ likes: 9, has_media: 1 }), row({ likes: 8, has_media: 1 }));
  const a = pro.analyze(rows, { tz: 'UTC', now: NOW });
  const media = a.byMedia.find((b) => b.label === 'with media'), text = a.byMedia.find((b) => b.label === 'text only');
  check('a group of 2 posts is marked low trust, a group of 10 is moderate', media.confidence === 'low' && text.confidence === 'medium');
  check('the lift of "with media" is against the usual result of its network', media.lift > 2 && text.lift <= 0.01, JSON.stringify([media.lift, text.lift]));
  const out = pro.renderAnalysis(a, 30);
  check('the text carries the lift and the trust label', /with media: .*\(2 posts\), \+\d+% against the usual result of its network \[too few posts to trust\]/.test(out) && /text only: .*\(10 posts\).*\[moderate confidence\]/.test(out), out);
  check('the text names the time zone', /Day of the week \(UTC\)/.test(out));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
