#!/usr/bin/env node
/** The insight engine: clear differences are found, noise and thin data are not dressed up as findings, the result is repeatable.   npm run test:unit */
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as ins from '${root}/functions/api/lib/insights.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ins } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const DAY = 86400;
const BASE = Date.UTC(2026, 10, 2, 0, 0, 0) / 1000;            // a Monday 00:00 UTC
let seq = 0;
/** one measured post; days/hours/likes are given by the test */
const post = (o) => ({ id: `p${++seq}`, type: 'bluesky', sent_at: BASE, len: 150, has_media: 0, snippet: `post ${seq}`, content: `post ${seq}`, views: 50, likes: 2, replies: 0, reposts: 0, ...o });
const mulberry = (seed) => () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

console.log('\nThin data');
{
  const rows = [1, 2, 3, 4, 5].map((i) => post({ sent_at: BASE + i * DAY, likes: i }));
  const f = ins.findInsights(rows, { tz: 'UTC' });
  check('5 posts: no findings, and it says how many are needed', f.enough === false && f.measured === 5 && f.need === 8 && f.insights.length === 0 && /8 posts/.test(f.note), JSON.stringify(f));
  const tg = [...rows, ...Array.from({ length: 10 }, (_, i) => post({ type: 'telegram', sent_at: BASE + i * DAY, views: null, likes: null, replies: null, reposts: null }))];
  check('Telegram posts (no results) do not count as measured', ins.findInsights(tg, { tz: 'UTC' }).measured === 5);
  const spread = [...['bluesky', 'mastodon', 'devto', 'x'].flatMap((type) => [1, 2].map((i) => post({ type, sent_at: BASE + i * DAY, likes: i })))];
  const sp = ins.findInsights(spread, { tz: 'UTC' });
  check('8 posts spread over networks with 2 each: told why they do not qualify', !sp.enough && sp.measured === 8 && /at least 3/.test(sp.note), JSON.stringify(sp));
  check('text for thin data is the note, nothing invented', ins.renderFindings(f) === f.note);
}

console.log('\nA clear difference');
{
  // 30 posts; media on every second one; media posts get about 9 likes, the others about 2. Days and hours do not follow media.
  const rows = Array.from({ length: 30 }, (_, i) => post({ sent_at: BASE + (i % 7) * DAY + ((i * 7) % 24) * 3600, has_media: i % 2 ? 1 : 0, likes: i % 2 ? 8 + (i % 3) : 1 + (i % 3) }));
  const f = ins.findInsights(rows, { tz: 'UTC' });
  const media = f.insights.find((x) => x.trait === 'media');
  check('media is found, with the right direction', f.enough && !!media && media.value === 'with media' && media.lift > 0 && media.restLift < 0, JSON.stringify(f.insights.map((x) => x.id)));
  check('15 against 15 posts is high trust', media?.n === 15 && media?.nRest === 15 && media?.confidence === 'high');
  check('the claim names both sides and their sizes', /Posts with media got \+\d+% against your usual, the other posts -\d+% \(15 against 15 posts\)/.test(media?.claim ?? ''), media?.claim);
  check('evidence: up to 3 posts of that group, best first', media.evidence.length === 3 && media.evidence.every((e) => rows.find((r) => r.id === e.id)?.has_media === 1) && media.evidence[0].reactions >= media.evidence[2].reactions);
  check('at most 3 findings, one per trait', f.insights.length <= 3 && new Set(f.insights.map((x) => x.trait)).size === f.insights.length);
  check('the note reports how many comparisons were made and tells it is something to test', f.checked > 5 && new RegExp(`${f.checked} comparisons`).test(f.note) && /test/.test(f.note));
  const text = ins.renderFindings(f);
  check('the text for Claude carries trust and a suggestion', /Trust: high/.test(text) && /Try more posts like these/.test(text));
  check('the same posts give the same findings (repeatable)', JSON.stringify(ins.findInsights(rows, { tz: 'UTC' })) === JSON.stringify(f));
}

console.log('\nTime and topic');
{
  // Tuesdays at 09:00 UTC (Kyiv 11:00) do much better than the rest
  const rows = [];
  for (let i = 0; i < 24; i++) rows.push(post({ sent_at: BASE + (i % 3 === 0 ? 1 : (2 + (i % 5))) * DAY + (i % 3 === 0 ? 9 : 14 + (i % 4)) * 3600 + i * 60, likes: i % 3 === 0 ? 10 : 2 }));
  const f = ins.findInsights(rows, { tz: 'UTC' });
  const day = f.insights.find((x) => x.trait === 'weekday');
  check('the good weekday is Tuesday', !!day && day.value === 'Tue' && day.kind === 'timing', JSON.stringify(f.insights.map((x) => x.id)));
  const kyiv = ins.findInsights(rows, { tz: 'Europe/Kyiv' });
  const slot = kyiv.insights.find((x) => x.trait === 'hour');
  check('the hour is read in the person\'s zone: 09:00 UTC is 11:00 in Kyiv, slot 09-12', kyiv.timeZone === 'Europe/Kyiv' && !!slot && slot.value === '09-12', JSON.stringify(kyiv.insights.map((x) => x.id)));
  const tagged = Array.from({ length: 24 }, (_, i) => post({ sent_at: BASE + (i % 7) * DAY + ((i * 5) % 24) * 3600, content: i % 3 === 0 ? `New tool today #tools #${i % 2 ? 'dev' : 'build'}` : `just a thought number ${i}`, likes: i % 3 === 0 ? 9 : 2 }));
  const t = ins.findInsights(tagged, { tz: 'UTC' }).insights.find((x) => x.trait === 'tag:tools');
  check('a hashtag that goes with better results is a topic', !!t && t.kind === 'topic' && t.title === 'Posts about #tools do better', JSON.stringify(t));
}

console.log('\nNoise is not a finding');
{
  // 30 datasets of 40 posts where nothing depends on anything
  let withFinding = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const r = mulberry(seed * 101);
    const rows = Array.from({ length: 40 }, () => post({
      sent_at: BASE + Math.floor(r() * 28) * DAY + Math.floor(r() * 24) * 3600, has_media: r() < 0.5 ? 1 : 0, len: 40 + Math.floor(r() * 300),
      content: `thought ${Math.floor(r() * 1e6)}${r() < 0.3 ? ' ?' : ''}${r() < 0.3 ? ' https://x.dev' : ''}${r() < 0.4 ? ' #a' : ''}`, likes: Math.floor(r() * 12),
    }));
    if (ins.findInsights(rows, { tz: 'UTC' }).insights.length) withFinding++;
  }
  check(`at most 3 of 30 pure-noise datasets produce a finding (got ${withFinding})`, withFinding <= 3, String(withFinding));
  const flat = Array.from({ length: 20 }, (_, i) => post({ sent_at: BASE + (i % 7) * DAY, likes: 3 }));
  const f = ins.findInsights(flat, { tz: 'UTC' });
  check('when nothing stands out it says so instead of inventing', f.enough && f.insights.length === 0 && /none shows a difference/.test(f.note));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
