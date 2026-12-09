#!/usr/bin/env node
/**
 * A photo or a video in the feed: what the API sends (GET /api/feed, GET /api/feed/post: `media` with the size when the library knows it, `imageUrl`
 * as before), which media a post may show (Vane's own library only), the CSP for videos, and the pieces of the page that keep the feed's shape.
 * Real code and the real schema.sql (in-memory SQLite).   npm run test:unit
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
  `export * as feed from '${root}/functions/api/feed/index.ts';`,
  `export * as one from '${root}/functions/api/feed/post.ts';`,
  `export * as api from '${root}/functions/api/lib/feedapi.ts';`,
  `export * as pp from '${root}/functions/api/lib/profileposts.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { feed, one, api, pp } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');

const SITE = 'https://vaneapp.dev';
const key = (n, ext) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000.${ext}`;
const url = (n, ext, host = 'vaneapp.dev') => `https://${host}/api/media/${key(n, ext)}`;
const pid = (n) => `7${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;

function world({ withAssets = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!withAssets) db.exec('DROP TABLE media_assets');
  const mk = (sql) => ({ args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; } });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', DB: { prepare: mk, batch: (l) => Promise.all(l.map((s) => s.all())) } };
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('u1', 'anna@example.com');
  db.prepare('INSERT INTO profiles (user_id, handle, name, enabled) VALUES (?, ?, ?, 1)').run('u1', 'anna', 'Anna');
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('cv-u1', 'u1', 'vane', 'Vane', 'x', 1)`).run();
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES ('ct-u1', 'u1', 'telegram', 'T', 'x', 1)`).run();
  return { db, env };
}
function post(w, n, media) {
  w.db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at, media_keys) VALUES (?, ?, 'u1', 'cv-u1', ?, ?, 'sent', ?, ?)`)
    .run(pid(n), `g${n}`, `post ${n}`, 1000 + n, 1000 + n, JSON.stringify(media));
}
function asset(w, n, ext, kind, width, height) {
  w.db.prepare(`INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, width, height, name) VALUES (?, 'u1', ?, ?, ?, 10, ?, ?, 'f')`)
    .run(`a${n}`, key(n, ext), kind, kind === 'image' ? 'image/jpeg' : 'video/mp4', width ?? null, height ?? null);
}
const list = async (w) => (await (await feed.onRequestGet({ request: new Request(`${SITE}/api/feed?limit=30`), env: w.env })).json()).posts;
const byContent = (posts, n) => posts.find((p) => p.content === `post ${n}`);

console.log('which media a post may show');
{
  check('an own picture (jpg, png, webp) is a picture, an own mp4 or mov is a video', pp.isOwnImageUrl(url(1, 'jpg')) && pp.isOwnImageUrl(url(1, 'png')) && pp.isOwnImageUrl(url(1, 'webp'))
    && pp.isOwnVideoUrl(url(1, 'mp4')) && pp.isOwnVideoUrl(url(1, 'mov')) && !pp.isOwnImageUrl(url(1, 'mp4')) && !pp.isOwnVideoUrl(url(1, 'jpg')));
  check('an address on another site is neither (a post must not make a visitor\'s browser load a third-party address)', !pp.isOwnImageUrl(url(1, 'jpg', 'evil.example')) && !pp.isOwnVideoUrl(url(1, 'mp4', 'evil.example')));
  check('a plain http address and a path outside /api/media are neither', !pp.isOwnVideoUrl(`http://vaneapp.dev/api/media/${key(1, 'mp4')}`) && !pp.isOwnVideoUrl('https://vaneapp.dev/x/' + key(1, 'mp4')) && !pp.isOwnVideoUrl(42) && !pp.isOwnVideoUrl(null));
}

console.log('\nGET /api/feed');
{
  const w = world();
  post(w, 1, [url(1, 'jpg')]); asset(w, 1, 'jpg', 'image', 1600, 900);
  post(w, 2, [url(2, 'mp4')]);
  post(w, 3, [url(3, 'jpg'), url(33, 'mp4')]); asset(w, 3, 'jpg', 'image', 600, 2000);
  post(w, 4, [url(4, 'mp4'), url(44, 'jpg')]);
  post(w, 5, [url(5, 'jpg', 'evil.example')]);
  post(w, 6, []);
  post(w, 7, [url(7, 'png')]);                                  // an own picture without a row in the library (an old upload)
  post(w, 8, [url(8, 'jpg')]); asset(w, 8, 'jpg', 'image', 0, 0);   // a row with no usable size
  post(w, 9, ['not a url']);
  w.db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at, media_keys) VALUES (?, 'g10', 'u1', 'cv-u1', 'post 10', 1010, 'sent', 1010, 'this is not json')`).run(pid(10));
  const posts = await list(w);
  const m = (n) => byContent(posts, n);
  check('a picture: imageUrl as before, and media with its size from the library', m(1).imageUrl === url(1, 'jpg') && JSON.stringify(m(1).media) === JSON.stringify({ type: 'image', url: url(1, 'jpg'), width: 1600, height: 900 }), JSON.stringify(m(1)));
  check('a video: media of type video, no imageUrl', m(2).imageUrl === null && m(2).media.type === 'video' && m(2).media.url === url(2, 'mp4') && m(2).media.width === null && m(2).media.height === null, JSON.stringify(m(2)));
  check('only the first item counts: picture first = a picture; video first = a video', m(3).media.type === 'image' && m(3).media.width === 600 && m(3).media.height === 2000 && m(4).media.type === 'video' && m(4).imageUrl === null);
  check('another site\'s picture, nothing, a plain string and broken JSON show no media', m(5).media === null && m(5).imageUrl === null && m(6).media === null && m(9).media === null && m(10).media === null);
  check('an own picture the library has no row for, or no usable size for, has no size (the page measures the file)', m(7).media.type === 'image' && m(7).media.width === null && m(8).media.width === null && m(8).media.height === null);
  check('a post sent to several places is one post with its media', posts.length === 10);
  const one1 = await (await one.onRequestGet({ request: new Request(`${SITE}/api/feed/post?id=${pid(3)}`), env: w.env })).json();
  check('GET /api/feed/post has the same media block', one1.ok && one1.post.media.type === 'image' && one1.post.media.height === 2000 && one1.post.imageUrl === url(3, 'jpg'));
  const one2 = await (await one.onRequestGet({ request: new Request(`${SITE}/api/feed/post?id=${pid(2)}`), env: w.env })).json();
  check('and for a video', one2.post.media.type === 'video' && one2.post.imageUrl === null);
  const sizes = await api.mediaSizes(w.env, []);
  check('no posts, no query', JSON.stringify(sizes) === '{}');
}

console.log('\nwithout the library table (an old database)');
{
  const w = world({ withAssets: false });
  post(w, 1, [url(1, 'jpg')]); post(w, 2, [url(2, 'mp4')]);
  const posts = await list(w);
  check('the feed still answers: the picture without a size, the video as a video', posts.length === 2 && byContent(posts, 1).media.width === null && byContent(posts, 2).media.type === 'video');
}

console.log('\nthe CSP and the page');
{
  const headers = read('public/_headers');
  const media = (headers.match(/media-src ([^;]*);/) || [])[1] || '';
  check('a video of a post comes from vaneapp.dev, which "*.vaneapp.dev" does not cover: media-src lists it', /(^| )https:\/\/vaneapp\.dev( |$)/.test(media) && /https:\/\/\*\.vaneapp\.dev/.test(media), media);
  const js = read('public/assets/feed.js'), html = read('public/feed.html');
  check('the card and the open post use the same frame', (js.match(/mediaHtml\(mediaOf\(p\)\)/g) || []).length === 2 && (js.match(/wireMedia\(/g) || []).length >= 3 && !/wirePicture|\bpicture\(/.test(js));
  check('a picture\'s shape is kept between 4:5 and 1.91:1, a video\'s down to 9:16', /photoMin: 0\.8, videoMin: 0\.5625, max: 1\.91/.test(js));
  check('the frame has its shape before the file arrives (aspect-ratio from --ar, a capped height, no jump)', /\.picw\{[^}]*aspect-ratio:var\(--ar,4\/3\)[^}]*max-height:min\(540px,72vh\)/.test(html) && /\.dpost \.picw\{[^}]*max-height:min\(620px,76vh\)/.test(html));
  check('the picture is shown whole on a blurred copy and is never blown up; a video is shown whole', /\.pic\{object-fit:scale-down/.test(html) && /\.picw \.bd\{[^}]*blur\(/.test(html) && /\.pic,\.vid\{[^}]*object-fit:contain/.test(html));
  check('a click on a video (its controls) does not open the post, and its keys are not the feed\'s keys', /closest\('a, button, textarea, input, video'\)/.test(js) && /tag === 'VIDEO'/.test(js));
  check('one video plays at a time and one that scrolled away stops; nothing autoplays', /playing\.pause\(\)/.test(js) && /IntersectionObserver\(function \(entries\)[\s\S]{0,200}\.pause\(\)/.test(js) && !/autoplay/.test(js));
  check('a video that cannot play shows a note with a link, a picture that cannot load is dropped', /can\\u2019t be played in this browser/.test(js) && /el\.addEventListener\('error', function \(\) \{ f\.remove\(\); \}\)/.test(js));
  check('reduced motion shows the media at once (no fade, no shimmer)', /\.post\.pre\{opacity:1\}\.pic,\.vid\{opacity:1;transform:none\}/.test(html));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
