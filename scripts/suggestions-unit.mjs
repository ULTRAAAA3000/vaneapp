#!/usr/bin/env node
/** Ideas for Analytics Pro: strong posts shared again or brought back (as DRAFTS), the plan for next week, the style card.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as sug from '${root}/functions/api/lib/suggestions.ts';`,
  `export * as route from '${root}/functions/api/analytics/suggestions.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { sug, route, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
let seq = 0;
const CH = { bs: { id: 'c-bs', type: 'bluesky', name: '@me' }, ma: { id: 'c-ma', type: 'mastodon', name: '@me@x' }, tg: { id: 'c-tg', type: 'telegram', name: 'My channel' }, dev: { id: 'c-dev', type: 'devto', name: 'dev.to' } };
/** one measured delivery */
const row = (o) => { const n = ++seq; const content = o.content ?? `post number ${n}`; return { id: `p${n}`, group_id: `g${n}`, channel_id: 'c-bs', type: 'bluesky', sent_at: NOW - 5 * DAY, len: content.length, has_media: 0, snippet: content.slice(0, 120), content: content.slice(0, 600), views: 50, likes: 2, replies: 0, reposts: 0, ...o }; };
/** a Bluesky history: 5 ordinary posts (2 likes) and whatever the test adds */
const history = () => Array.from({ length: 5 }, (_, i) => row({ sent_at: NOW - (10 + i) * DAY }));
const input = (o = {}) => ({ rows: [], channels: [CH.bs, CH.ma, CH.tg], now: NOW, tz: 'UTC', already: () => false, recently: () => false, fullText: () => null, lastSent: new Map(), slots: { slots: [NOW + DAY, NOW + 2 * DAY], personal: true }, ...o });

console.log('\nShare it again');
{
  const strong = row({ id: 'S', group_id: 'GS', likes: 12, sent_at: NOW - 6 * DAY, content: 'A strong post about shipping fast.' });
  const s = sug.buildSuggestions(input({ rows: [...history(), strong] }));
  const idea = s.ideas.find((x) => x.postId === 'S');
  check('a strong post that went only to Bluesky is offered to Mastodon and Telegram', idea?.kind === 'repackage' && idea.channels.map((c) => c.id).sort().join() === 'c-ma,c-tg', JSON.stringify(s.ideas.map((x) => [x.kind, x.postId])));
  check('it says how strong it was and carries the text unchanged when it fits', idea.lift > 1 && idea.text === 'A strong post about shipping fast.' && idea.trimmed === false);
  const long = 'x'.repeat(700);
  const s2 = sug.buildSuggestions(input({ rows: [...history(), row({ id: 'L', group_id: 'GL', likes: 12, content: long })], fullText: (id) => (id === 'L' ? long : null) }));
  const l = s2.ideas.find((x) => x.postId === 'L');
  check('a long text is shortened to the tightest target (Mastodon, 500) and marked as shortened', l.trimmed === true && l.text.length <= 500 && l.text.endsWith('…'), String(l.text.length));
  const s3 = sug.buildSuggestions(input({ rows: [...history(), strong], already: (c, ch) => ch === 'c-ma' }));
  check('a channel that already has this exact text is left out', s3.ideas[0].channels.map((c) => c.id).join() === 'c-tg');
  const everywhere = [...history(), row({ id: 'E1', group_id: 'GE', channel_id: 'c-bs', likes: 12 }), row({ id: 'E2', group_id: 'GE', channel_id: 'c-ma', type: 'mastodon', likes: 12 }), row({ id: 'E3', group_id: 'GE', channel_id: 'c-tg', type: 'telegram', likes: 12 })];
  check('a post that already went to every network is not offered again', sug.buildSuggestions(input({ rows: everywhere })).ideas.every((x) => x.postId !== 'E1' && x.postId !== 'E2'));
  const s4 = sug.buildSuggestions(input({ rows: [...history(), row({ id: 'T', likes: 12, content: 'webhook only?' })], channels: [CH.bs, CH.dev] }));
  check('networks that do not take a plain text post (Dev.to) are never a target', s4.ideas.length === 0);
  const s5 = sug.buildSuggestions(input({ rows: [...history(), row({ id: 'W', likes: 2, content: 'just ok' }), row({ id: 'X', likes: 3, views: 1, content: 'barely' })] }));
  check('ordinary posts are not "strong" (a usual of 2 and 3 reactions is not +50% enough)', s5.ideas.length === 0, JSON.stringify(s5.ideas.map((x) => x.postId)));
  const two = [...history(), row({ id: 'D1', group_id: 'GD', channel_id: 'c-bs', likes: 12 }), row({ id: 'D2', group_id: 'GD', channel_id: 'c-tg', type: 'telegram', likes: 15 })];
  const s6 = sug.buildSuggestions(input({ rows: two }));
  check('two deliveries of one post make one idea', s6.ideas.filter((x) => x.postId === 'D1' || x.postId === 'D2').length <= 1);
}

console.log('\nBring it back');
{
  const old = row({ id: 'O', group_id: 'GO', channel_id: 'c-bs', likes: 12, sent_at: NOW - 60 * DAY, content: 'An old strong post.' });
  const s = sug.buildSuggestions(input({ rows: [...history(), old], channels: [CH.bs] }));
  const idea = s.ideas.find((x) => x.postId === 'O');
  check('a strong post from 60 days ago that nobody repeated comes back to the channels it went to', idea?.kind === 'evergreen' && idea.channels.map((c) => c.id).join() === 'c-bs');
  check('a post repeated lately is not offered', sug.buildSuggestions(input({ rows: [...history(), old], channels: [CH.bs], recently: () => true })).ideas.length === 0);
  const young = row({ id: 'Y', group_id: 'GY', channel_id: 'c-bs', likes: 12, sent_at: NOW - 10 * DAY });
  check('a young post is not "evergreen"', sug.buildSuggestions(input({ rows: [...history(), young], channels: [CH.bs] })).ideas.length === 0);
}

console.log('\nThe plan, quiet networks and the style card');
{
  const s = sug.buildSuggestions(input({ rows: history(), lastSent: new Map([['c-bs', NOW - DAY], ['c-ma', NOW - 12 * DAY]]) }));
  check('a network silent for 12 days and one never used are named, the active one is not', s.plan.gaps.map((g) => `${g.channel.id}:${g.days}`).join() === 'c-tg:null,c-ma:12', JSON.stringify(s.plan.gaps));
  check('the slots and their source are passed through', s.plan.slots.length === 2 && s.plan.personal === true && s.plan.timeZone === 'UTC');
  check('too little data: no hints, no style card, nothing invented', s.plan.hints.length === 0 && s.styleCard === '');
  // a clear media effect
  const rows = Array.from({ length: 30 }, (_, i) => row({ sent_at: NOW - (3 + (i % 7)) * DAY - ((i * 7) % 24) * 3600, has_media: i % 2 ? 1 : 0, likes: i % 2 ? 8 + (i % 3) : 1 + (i % 3), len: i % 2 ? 180 : 90 }));
  const f = sug.buildSuggestions(input({ rows }));
  check('a clear finding becomes a hint with its size and trust', f.plan.hints.some((h) => /with media: \+\d+% against your usual \(15 posts, high trust\)/.test(h)), JSON.stringify(f.plan.hints));
  check('and a short style card that says it is not a rule and stays within 600 characters', /not rules/.test(f.styleCard) && /works better/.test(f.styleCard) && f.styleCard.length <= 600, f.styleCard);
}

console.log('\nThe route');
{
  settings.invalidateSettings();
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({ args: [], bind(...a) { const c = mk(sql); c.args = a; return c; }, async first() { return db.prepare(sql).get(...this.args) ?? null; }, async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; }, async all() { return { results: db.prepare(sql).all(...this.args) }; } });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.all()); return o; } } };
  for (const u of ['pro', 'free']) db.prepare("INSERT INTO users (id, email, timezone) VALUES (?, ?, 'Europe/Kyiv')").run(u, `${u}@example.com`);
  db.prepare("INSERT INTO analytics_subscriptions (user_id, status, current_period_end, provider) VALUES ('pro', 'active', ?, 'manual')").run(NOW + 30 * DAY);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c-bs', 'pro', 'bluesky', '@me', 'x'), ('c-ma', 'pro', 'mastodon', '@me@x', 'x')").run();
  const cookie = {};
  for (const u of ['pro', 'free']) cookie[u] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), u)}`;
  const put = (id, likes, ageDays, content) => {
    db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status, external_id, sent_at) VALUES (?, ?, 'pro', 'c-bs', ?, '[]', ?, 'sent', 'e', ?)").run(id, `g-${id}`, content, NOW - ageDays * DAY, NOW - ageDays * DAY);
    db.prepare('INSERT INTO post_metrics (post_id, stage, taken_at, views, likes, replies, reposts) VALUES (?, 2, ?, 10, ?, 0, 0)').run(id, NOW - ageDays * DAY + DAY, likes);
  };
  for (let i = 0; i < 5; i++) put(`q${i}`, 2, 10 + i, `ordinary ${i}`);
  put('best', 12, 6, 'The one that worked.');
  const call = async (fn, who, method = 'GET', body) => {
    const res = await fn({ request: new Request('https://vaneapp.dev/api/analytics/suggestions', { method, headers: { cookie: cookie[who], 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, params: {}, waitUntil() {}, data: {} });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  check('without Analytics Pro: 402 pro_required (GET and POST)', (await call(route.onRequestGet, 'free')).status === 402 && (await call(route.onRequestPost, 'free', 'POST', { kind: 'repackage', postId: 'best' })).status === 402);
  const g = await call(route.onRequestGet, 'pro');
  check('GET returns the idea, the plan and the findings state', g.status === 200 && g.body.ideas.length === 1 && g.body.ideas[0].postId === 'best' && g.body.ideas[0].channels[0].id === 'c-ma' && Array.isArray(g.body.plan.slots), JSON.stringify(g.body).slice(0, 300));
  check('a bad request is 400', (await call(route.onRequestPost, 'pro', 'POST', { kind: 'nope', postId: 'best' })).status === 400);
  check('an idea that is not on offer is 404 (the browser cannot make one up)', (await call(route.onRequestPost, 'pro', 'POST', { kind: 'repackage', postId: 'q1' })).status === 404);
  const made = await call(route.onRequestPost, 'pro', 'POST', { kind: 'repackage', postId: 'best', text: 'SENT BY THE BROWSER' });
  const d = db.prepare("SELECT content, channel_ids FROM post_drafts WHERE user_id = 'pro'").all();
  check('POST saves a DRAFT with the server\'s text for the missing channel; the browser\'s text is ignored', made.status === 201 && d.length === 1 && d[0].content === 'The one that worked.' && JSON.parse(d[0].channel_ids).join() === 'c-ma', JSON.stringify([made, d]));
  check('nothing was scheduled or published', db.prepare("SELECT COUNT(*) n FROM posts WHERE status IN ('scheduled', 'processing') AND user_id = 'pro'").get().n === 0);
  const again = await call(route.onRequestPost, 'pro', 'POST', { kind: 'repackage', postId: 'best' });
  check('asking twice does not make a second draft', again.status === 200 && again.body.already === true && db.prepare("SELECT COUNT(*) n FROM post_drafts WHERE user_id = 'pro'").get().n === 1);
  for (let i = 0; i < 5; i++) db.prepare("INSERT INTO post_drafts (id, user_id, content, channel_ids, media, updated_at) VALUES (?, 'pro', ?, '[]', NULL, ?)").run(`d${i}`, `other ${i}`, Date.now() + i);
  db.prepare("DELETE FROM post_drafts WHERE content = 'The one that worked.'").run();
  const full = await call(route.onRequestPost, 'pro', 'POST', { kind: 'repackage', postId: 'best' });
  check('with 5 drafts it refuses (409 drafts_full) and deletes nothing', full.status === 409 && full.body.code === 'drafts_full' && db.prepare("SELECT COUNT(*) n FROM post_drafts WHERE user_id = 'pro'").get().n === 5 && db.prepare("SELECT COUNT(*) n FROM post_drafts WHERE content LIKE 'other %'").get().n === 5, JSON.stringify(full));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
