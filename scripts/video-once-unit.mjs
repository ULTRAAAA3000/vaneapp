#!/usr/bin/env node
/**
 * Videos attached in the editor: sent once (never in the Library, removed after sending), published to Bluesky, Mastodon and Discord; and posts made
 * outside Vane counted in Analytics. The REAL code and schema.sql, a fake network.   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-')), root = process.cwd();
writeFileSync(join(dir, 'e.ts'), Object.entries({
  temp: 'functions/api/lib/tempmedia', outside: 'functions/api/lib/outside', query: 'functions/api/lib/analyticsquery', frames: 'functions/api/lib/videoframes', bsky: 'functions/api/channels/bluesky',
  masto: 'functions/api/channels/mastodon', discord: 'functions/api/channels/discord', create: 'functions/api/posts/create', upload: 'functions/api/media/upload', session: 'functions/api/lib/session', crypto: 'functions/api/lib/crypto', post: 'functions/api/analytics/post', media: 'functions/api/lib/media', once: 'functions/api/media/once', ticket: 'functions/api/lib/uploadticket', edit: 'functions/api/lib/postedit', slack: 'functions/api/channels/slack', devto: 'functions/api/channels/devto',
}).map(([k, v]) => `export * as ${k} from '${root}/${v}.ts';`).join('\n'));
await build({ entryPoints: [join(dir, 'e.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'a.mjs'), logLevel: 'silent' });
const { temp, outside, query, frames, bsky, masto, discord, create, upload, session, crypto: vc, post, media, once, ticket, edit, slack, devto } = await import(pathToFileURL(join(dir, 'a.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0; const failed = [];
const check = (n, c, x = '') => { if (c) { passed++; console.log(`  ✓ ${n}`); } else { failed.push(n); console.log(`  ✗ ${n} ${x}`); } };
const NOW = Math.floor(Date.now() / 1000), KEY = 'k'.repeat(40);
globalThis.setTimeout = ((real) => (fn, ms, ...a) => real(fn, Math.min(ms, 1), ...a))(globalThis.setTimeout);   // the waits between questions

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BS = id(1), MA = id(2), DI = id(3), SL = id(4);
async function make(skipMigration = false) {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON'); db.exec(readFileSync('schema.sql', 'utf8'));
  if (skipMigration) db.exec('DROP TABLE temp_media; DROP TABLE outside_posts; DROP TABLE outside_sync;');
  const mk = (sql) => ({ args: [], bind(...a) { const c = mk(sql); c.args = a; return c; }, async first() { return db.prepare(sql).get(...this.args) ?? null; }, async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; }, async all() { return { results: db.prepare(sql).all(...this.args) }; } });
  const files = new Map();
  const env = { ENCRYPTION_KEY: KEY, MODERATION: 'off', DB: { prepare: mk, async batch(s) { const o = []; for (const x of s) o.push(await x.run()); return o; } }, MEDIA: { async put(k, b) { files.set(k, b); }, async head(k) { return files.has(k) ? { size: 1 } : null; }, async delete(k) { for (const x of [].concat(k)) files.delete(x); } } };
  db.exec(`INSERT INTO users (id, email, timezone) VALUES ('u1', 'a@example.com', 'UTC')`);
  const ch = db.prepare('INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, ?, ?, ?, ?)');
  ch.run(BS, 'u1', 'bluesky', 'me', await vc.encryptToken(JSON.stringify({ identifier: 'me.bsky.social', did: 'did:plc:me', appPassword: 'x' }), KEY));
  ch.run(MA, 'u1', 'mastodon', '@me', await vc.encryptToken(JSON.stringify({ instance: 'mastodon.social', accountId: '77', acct: 'me', accessToken: 't' }), KEY));
  ch.run(DI, 'u1', 'discord', 'd', 'x'); ch.run(SL, 'u1', 'slack', 's', 'x');
  return { db, env, files };
}
const J = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...h } });
function net(routes) { const calls = []; globalThis.fetch = async (u, i = {}) => { const url = String(u); calls.push({ url, init: i }); for (const [k, f] of routes) if (url.includes(k)) return f(url, i, calls.filter((c) => c.url.includes(k)).length); throw new Error('unexpected ' + url); }; return calls; }

// a small but well-formed MP4: ftyp, moov(mvhd 4 s, a sound track, a vertical phone video stored lying down), mdat
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], asc = (s) => [...s].map((c) => c.charCodeAt(0));
const box = (t, ...c) => { const b = c.flat(); return [...u32(b.length + 8), ...asc(t), ...b]; };
const tkhd = (m, w, h) => box('tkhd', u32(7), u32(0), u32(0), u32(1), u32(0), u32(4000), u32(0), u32(0), u32(0), u32(0), m.flatMap((x) => u32(x >>> 0)), u32(w * 65536), u32(h * 65536));
const FLAT = [65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000], TURN = [0, 65536, 0, -65536, 0, 0, 0, 0, 0x40000000];
const mvhd = box('mvhd', u32(0), u32(0), u32(0), u32(1000), u32(4000), new Array(80).fill(0));
const mp4 = (m) => new Uint8Array([...box('ftyp', asc('isom'), u32(512), asc('isomiso2avc1mp41')), ...box('moov', mvhd, box('trak', tkhd(FLAT, 0, 0)), box('trak', tkhd(m, 1920, 1080))), ...box('mdat', new Array(64).fill(1))]);
const VIDEO = mp4(TURN), KEYV = `${id(9)}.mp4`, URLV = `https://vaneapp.dev/api/media/${KEYV}`;
const file = () => new Response(VIDEO, { headers: { 'content-type': 'video/mp4' } });

console.log('\nThe size of a video');
check('a phone video is read as it is shown', JSON.stringify(frames.videoSize(VIDEO)) === '{"width":1080,"height":1920}');
check('an ordinary one too', JSON.stringify(frames.videoSize(mp4(FLAT))) === '{"width":1920,"height":1080}');
check('rubbish is null', frames.videoSize(new Uint8Array(50)) === null);

console.log('\nBluesky');
const S = { did: 'did:plc:me', handle: 'me', jwt: 'J', pds: 'pds.example.com' };
{
  let rec;
  const calls = net([['/api/media/', file], ['getServiceAuth', () => J({ token: 'SVC' })], ['uploadVideo', () => J({ jobId: 'j1', state: 'JOB_STATE_CREATED' })],
    ['getJobStatus', (_u, _i, n) => J({ jobStatus: n < 3 ? { jobId: 'j1', state: 'JOB_STATE_ENCODING' } : { jobId: 'j1', state: 'JOB_STATE_COMPLETED', blob: { ref: 'B' } } })], ['createRecord', (_u, i) => { rec = JSON.parse(i.body).record; return J({ uri: 'at://x' }); }]]);
  const r = await bsky.sendBlueskyPost(S, 'hi', URLV);
  const auth = new URL(calls.find((c) => c.url.includes('getServiceAuth')).url), up = calls.find((c) => c.url.includes('uploadVideo'));
  check('a video is posted as a video', r.ok && rec.embed.$type === 'app.bsky.embed.video' && rec.embed.video.ref === 'B', JSON.stringify(r));
  check('with the shape of the picture', rec.embed.aspectRatio.width === 1080 && rec.embed.aspectRatio.height === 1920);
  check('the permission is for the server of the account', auth.searchParams.get('aud') === 'did:web:pds.example.com' && auth.searchParams.get('lxm') === 'com.atproto.repo.uploadBlob');
  check('the file goes to the video service with that permission', up.url.startsWith('https://video.bsky.app/') && up.init.headers.Authorization === 'Bearer SVC' && up.init.body.byteLength === VIDEO.length);
}
{
  net([['/api/media/', file], ['getServiceAuth', () => J({ token: 'S' })], ['uploadVideo', () => J({ jobId: 'old', error: 'already_exists' }, 409)], ['getJobStatus', () => J({ jobStatus: { state: 'JOB_STATE_FAILED', error: 'already_exists', blob: { ref: 'OLD' } } })], ['createRecord', () => J({ uri: 'at://y' })]]);
  check('a second try takes the video it already has', (await bsky.sendBlueskyPost(S, 'hi', URLV)).ok);
  net([['/api/media/', file], ['getServiceAuth', () => J({ token: 'S' })], ['uploadVideo', () => J({ jobId: 'j' })], ['getJobStatus', () => J({ jobStatus: { state: 'JOB_STATE_ENCODING' } })]]);
  const budget = { leftMs: 6000 }, slow = await bsky.sendBlueskyPost(S, 'hi', URLV, budget);
  check('still processing: tried again later, within the allowance', !slow.ok && slow.retryable && budget.leftMs === 0);
  net([['/api/media/', file], ['getServiceAuth', () => J({ token: 'S' })], ['uploadVideo', () => J({ error: 'unconfirmed_email', message: 'unconfirmed_email' }, 401)]]);
  const em = await bsky.sendBlueskyPost(S, 'hi', URLV);
  check('an unconfirmed email is explained', !em.ok && !em.retryable && /confirm the email/i.test(em.error), JSON.stringify(em));
}

console.log('\nMastodon and Discord');
{
  let form, body;
  net([['/api/media/', file], ['/api/v2/media', (_u, i) => { form = i.body; return J({ id: '5' }, 202); }], ['/api/v1/media/5', (_u, _i, n) => J({ id: '5' }, n < 9 ? 206 : 200)], ['/api/v1/statuses', (_u, i) => { body = JSON.parse(i.body); return J({ url: 'https://mastodon.social/@me/1' }); }]]);
  const r = await masto.sendMastodonPost({ instance: 'mastodon.social', accountId: '77', acct: 'me', accessToken: 't' }, 'hi', URLV, 'k');
  check('Mastodon: waits for the video, then posts', r.ok && body.media_ids[0] === '5' && form.get('file').type === 'video/mp4' && form.get('file').name === 'video.mp4', JSON.stringify(r));
}
{
  let form;
  const C = { webhookUrl: `https://discord.com/api/webhooks/${'1'.repeat(18)}/${'a'.repeat(60)}`, webhookId: '1', guildId: null, channelId: null };
  net([['/api/media/', file], ['discord.com', (_u, i) => { form = i.body; return J({ id: '123456' }); }]]);
  const r = await discord.sendDiscordPost(C, 'hi', URLV);
  check('Discord: the video goes as a file, pings stay off', r.ok && form.get('files[0]').size === VIDEO.length && JSON.parse(form.get('payload_json')).allowed_mentions.parse.length === 0);
  net([['/api/media/', file], ['discord.com', () => J({ message: 'Request entity too large' }, 413)]]);
  const big = await discord.sendDiscordPost(C, 'hi', URLV);
  check('Discord: too large is said in plain words', !big.ok && !big.retryable && /10 MB/.test(big.error));
}

console.log('\nWhat may be scheduled');
{
  const { env, files } = await make(); files.set(KEYV, 1); files.set(KEYV.replace('mp4', 'mov'), 1);
  const at = new Date(Date.now() + 3600e3).toISOString(), v = async (ch, u = URLV) => create.validateCreatePost(env, 'u1', { content: 'hi', mediaUrl: u, channelIds: ch, scheduledAt: at });
  const okAll = await v([BS, MA, DI]);
  check('a video to Bluesky, Mastodon and Discord', okAll.ok, okAll.ok ? '' : await okAll.response.text());
  check('Slack still refuses it', !(await v([SL])).ok);
  check('Bluesky refuses a MOV, Mastodon takes it', !(await v([BS], URLV.replace('mp4', 'mov'))).ok && (await v([MA], URLV.replace('mp4', 'mov'))).ok);
}

console.log('\nSent once: the upload');
const send = async (env, once) => {
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), 'u1'), fd = new FormData();
  fd.append('file', new Blob([VIDEO], { type: 'video/mp4' }), 'clip.mp4'); if (once) fd.append('once', '1');
  for (let i = 0; i < 3; i++) fd.append('frame', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])], { type: 'image/jpeg' }), 'f.jpg');
  const res = await upload.onRequestPost({ request: new Request('https://vaneapp.dev/api/media/upload', { method: 'POST', body: fd, headers: { cookie: `vane_session=${t}` } }), env, params: {} });
  return { status: res.status, d: await res.json() };
};
const n = (db, t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
{
  const { db, env, files } = await make();
  env.AI = { run: async () => ({ response: 'NO' }) };
  const a = await send(env, true);
  check('the video is stored but is not in the Library', a.status === 201 && a.d.temporary === true && files.has(a.d.key) && n(db, 'media_assets') === 0 && n(db, 'temp_media') === 1, JSON.stringify(a));
  const b = await send(env, false);
  check('an upload in the Library tab still goes to the Library', b.status === 201 && !b.d.temporary && n(db, 'media_assets') === 1);
  db.exec(`UPDATE temp_media SET size_bytes = ${temp.TEMP_MAX_BYTES}`);
  check('300 MB waiting is the most', (await send(env, true)).status === 409);
  const old = await make(true); old.env.AI = env.AI;
  const c = await send(old.env, true);
  check('before the migration it goes to the Library as before', c.status === 201 && n(old.db, 'media_assets') === 1);
  check('and nothing else breaks', (await temp.purgeTempMedia(old.env, NOW)) === 0 && (await outside.collectOutsidePosts(old.env, NOW)) === 0 && (await query.queryTotals(old.env, { userId: 'u1', since: 0, channels: [BS], q: '' })).posts === 0);
}

console.log('\nSent once: the clean-up');
{
  const { db, env, files } = await make();
  const add = (k, age) => { files.set(k, 1); db.prepare(`INSERT INTO temp_media VALUES (?, 'u1', 10, ?)`).run(k, NOW - age); };
  const p = (i, k, status, upd) => db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status, updated_at) VALUES (?, ?, 'u1', ?, 'x', ?, ?, ?, ?)`).run(id(i), id(i), BS, JSON.stringify([`https://vaneapp.dev/api/media/${k}`]), NOW, status, NOW - upd);
  const k = (i) => `${id(i)}.mp4`;
  add(k(20), 90000); p(120, k(20), 'sent', 7200); p(121, k(20), 'scheduled', 7200);
  add(k(21), 90000); p(122, k(21), 'sent', 7200); p(123, k(21), 'failed', 4000);
  add(k(22), 90000); p(124, k(22), 'sent', 600);
  add(k(23), 90000); add(k(24), 7200);
  add(k(25), 90000); db.prepare(`INSERT INTO post_drafts (id, user_id, content, media, updated_at) VALUES ('d', 'u1', '', ?, 1)`).run(JSON.stringify({ url: `https://vaneapp.dev/api/media/${k(25)}`, kind: 'video' }));
  await temp.purgeTempMedia(env, NOW);
  check('waiting for another channel: stays', files.has(k(20)));
  check('all posts finished: the file and its row are gone', !files.has(k(21)) && !db.prepare('SELECT 1 FROM temp_media WHERE r2_key = ?').get(k(21)));
  check('sent ten minutes ago: stays a little longer', files.has(k(22)));
  check('never used: removed after a day, not before', !files.has(k(23)) && files.has(k(24)));
  check('in a draft: stays for the week', files.has(k(25)));
  await temp.purgeTempMedia(env, NOW + 8 * 86400);
  check('and then goes too', !files.has(k(25)) && files.has(k(20)));
}

console.log('\nAnalytics: posts made outside Vane');
{
  const { db, env } = await make();
  const iso = (age) => new Date((NOW - age) * 1000).toISOString();
  const uri = (r) => `at://did:plc:me/app.bsky.feed.post/${r}`;
  const bp = (r, age, x = {}) => ({ post: { uri: uri(r), author: { did: 'did:plc:me' }, record: { text: 'post ' + r, createdAt: iso(age), ...x.record }, embed: x.embed, likeCount: x.likes ?? 1, replyCount: 0, repostCount: 1, quoteCount: 1 }, ...x.item });
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at, external_id) VALUES (?, ?, 'u1', ?, 'ours', ?, 'sent', ?, ?)`).run(id(200), id(200), BS, NOW - 90000, NOW - 90000, uri('ours'));
  db.prepare('INSERT INTO post_metrics (post_id, stage, taken_at, likes, replies, reposts) VALUES (?, 2, ?, 4, 0, 0)').run(id(200), NOW);
  let likes = 7;
  const calls = net([['getAuthorFeed', () => J({ feed: [bp('video', 90000, { likes, embed: { $type: 'app.bsky.embed.video#view' } }), bp('ours', 90000), bp('new', 60), bp('rep', 9000, { item: { reason: {} } }), bp('ans', 9000, { record: { reply: {} } })] })],
    ['mastodon.social/api/v1/accounts/77/statuses', () => J([{ url: 'https://mastodon.social/@me/9', uri: 'https://mastodon.social/users/me/statuses/9', content: '<p>Hi &amp; bye<br>two</p>', created_at: iso(5000), media_attachments: [{ type: 'video' }], favourites_count: 2, replies_count: 1, reblogs_count: 0 }])]]);
  await outside.collectOutsidePosts(env, NOW);
  const F = { userId: 'u1', since: NOW - 30 * 86400, channels: [BS, MA], q: '' };
  const { total, items } = await query.queryPosts(env, F, 'reactions', 10, 0);
  const vid = items.find((x) => x.content === 'post video');
  check('the video posted in the Bluesky app is there with its numbers', vid && vid.likes === 7 && vid.reposts === 2 && vid.media === 'video' && vid.outside === 1 && vid.stage === 2, JSON.stringify(items));
  check('what Vane sent is not counted twice; reposts, answers and brand-new posts are left out', total === 3 && items.filter((x) => x.channel_id === BS).length === 2);
  check('Mastodon too, as plain text', items.some((x) => x.content === 'Hi & bye\ntwo' && x.media === 'video' && x.replies === 1));
  check('the totals include it', (await query.queryTotals(env, F)).likes === 13);
  const fm = await query.queryFormats(env, F);
  check('Formats compares it at the same age as the rest', fm.n === 2 && fm.groups.find((g) => g.key === 'media').rows.some((r) => r.label === 'With media' && r.n === 1), JSON.stringify(fm));
  const before = calls.length; await outside.collectOutsidePosts(env, NOW + 600);
  check('a channel is read once an hour', calls.length === before);
  likes = 30; await outside.collectOutsidePosts(env, NOW + 8 * 86400);
  const again = db.prepare(`SELECT * FROM outside_posts WHERE content = 'post video'`).all();
  check('read again: the same row, new numbers, the day-old snapshot kept', again.length === 1 && again[0].likes === 30 && again[0].day_likes === 7 && again[0].stage === 3);
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), 'u1'); db.exec(`INSERT INTO analytics_subscriptions (user_id, status, current_period_end) VALUES ('u1', 'active', NULL)`);
  const g = await (await post.onRequestGet({ request: new Request(`https://vaneapp.dev/api/analytics/post?id=${again[0].id}`, { headers: { cookie: `vane_session=${t}` } }), env, params: {} })).json();
  check('Growth opens for it', g.ok && g.stages.length === 2 && g.stages[1].likes === 30, JSON.stringify(g));
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT COUNT(*) ${await query.fromLatest(env)} WHERE p.user_id = 'u1' AND p.status = 'sent' AND p.sent_at >= 5 AND p.channel_id IN ('a')`).all().map((x) => x.detail).join(' | ');
  check('no table of posts is read from end to end', !/SCAN (posts|outside_posts)/.test(plan), plan);
}

console.log('\nDescriptions (alt text)');
{
  const { db, env, files } = await make(); files.set(KEYV, 1);
  const v = await create.validateCreatePost(env, 'u1', { content: 'hi', mediaUrl: URLV, mediaAlt: '  A cup, "hot"\u0000 ', channelIds: [BS], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
  const g = await create.insertPostGroup(env, 'u1', v.v), row = () => db.prepare('SELECT media_keys FROM posts').get().media_keys;
  check('it is kept next to the file', media.altOf(row()) === 'A cup, "hot"' && JSON.parse(row())[0] === URLV, row());
  check('a post without one looks as before', media.mediaKeysOf(URLV, '') === JSON.stringify([URLV]) && media.altOf(JSON.stringify([URLV])) === '' && media.altOf('[]') === '');
  check('more than 1000 characters is refused', !(await create.validateCreatePost(env, 'u1', { content: 'hi', mediaUrl: URLV, mediaAlt: 'x'.repeat(1001), channelIds: [BS], scheduledAt: NOW + 3600 })).ok);
  await edit.editScheduledGroup(env, 'u1', g.groupId, { content: 'new text' }, false);
  check('changing the text keeps it', media.altOf(row()) === 'A cup, "hot"');
  await edit.editScheduledGroup(env, 'u1', g.groupId, { mediaAlt: 'Tea' }, false);
  check('it can be changed on its own', media.altOf(row()) === 'Tea' && JSON.parse(row())[0] === URLV);
  await edit.editScheduledGroup(env, 'u1', g.groupId, { mediaUrl: null }, false);
  check('and goes with the file', row() === '[]');

  let rec, form;
  net([['/api/media/', file], ['getServiceAuth', () => J({ token: 'S' })], ['uploadVideo', () => J({ jobId: 'j', blob: { ref: 'B' } })], ['createRecord', (_u, i) => { rec = JSON.parse(i.body).record; return J({ uri: 'at://z' }); }]]);
  await bsky.sendBlueskyPost(S, 'hi', URLV, undefined, 'A cup');
  check('Bluesky video has it', rec.embed.$type === 'app.bsky.embed.video' && rec.embed.alt === 'A cup');
  net([['/api/media/', () => new Response(new Uint8Array(9), { headers: { 'content-type': 'image/png' } })], ['uploadBlob', () => J({ blob: 1 })], ['createRecord', (_u, i) => { rec = JSON.parse(i.body).record; return J({ uri: 'at://z' }); }]]);
  await bsky.sendBlueskyPost(S, 'hi', URLV.replace('mp4', 'png'), undefined, 'A cup');
  check('Bluesky picture too', rec.embed.images[0].alt === 'A cup');
  net([['/api/media/', file], ['/api/v2/media', (_u, i) => { form = i.body; return J({ id: '5' }); }], ['/api/v1/statuses', () => J({ url: 'https://m/1' })]]);
  await masto.sendMastodonPost({ instance: 'mastodon.social', accountId: '77', acct: 'me', accessToken: 't' }, 'hi', URLV, 'k', undefined, 'A cup');
  check('Mastodon has it', form.get('description') === 'A cup');
  check('Slack and Dev.to have it', JSON.stringify(slack.slackPayload('t', 'https://x.com/a.png', 'A cup')).includes('"alt_text":"A cup"') && devto.articleFromPost('T\nb', 'https://x.com/a.png', 'A [cup]').body.startsWith('![A cup](https://x.com/a.png)'));
}

console.log('\nThe one-time link of the connector');
{
  const { db, env, files } = await make(); env.AI = { run: async () => ({ response: 'NO' }) };
  const tk = await ticket.makeTicket(env, 'u1', NOW), t = await ticket.readTicket(env, tk);
  const put = async (token, withFrames = true) => {
    const fd = new FormData(); fd.append('file', new Blob([VIDEO]), 'c.mp4');
    if (withFrames) for (let i = 0; i < 8; i++) fd.append('frame', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])]), 'f.jpg');
    const r = await once.onRequestPost({ request: new Request('https://vaneapp.dev/api/media/once?t=' + token, { method: 'POST', body: fd }), env, params: {} }); return { status: r.status, d: await r.json() };
  };
  check('nothing is there before the upload', t.userId === 'u1' && (await ticket.ticketFile(env, t)) === null);
  check('a changed link is refused', (await put(tk.slice(0, -3) + 'AAA')).status === 403 && (await put('x.y')).status === 403);
  check('an expired one too', (await put(await ticket.makeTicket(env, 'u1', NOW - 1801))).status === 403);
  check('a video without frames is refused and the link still works', (await put(tk, false)).d.code === 'frames_required');
  const a = await put(tk);
  check('the video arrives with no sign-in, outside the Library', a.status === 201 && a.d.temporary && a.d.key === t.fileId + '.mp4' && files.has(a.d.key) && n(db, 'media_assets') === 0, JSON.stringify(a));
  check('the ticket now gives the file', (await ticket.ticketFile(env, t)) === a.d.key);
  check('the link works once', (await put(tk)).status === 409);
  check('another key cannot read it', (await ticket.readTicket({ ENCRYPTION_KEY: 'z'.repeat(40) }, tk)) === null);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED: ' + failed.join('; ')); process.exit(1); }
