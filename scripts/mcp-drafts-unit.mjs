#!/usr/bin/env node
/**
 * The connector's tools for drafts, editing a scheduled post, one post's details, snippets and the media library, end to end:
 * JSON-RPC requests to the real MCP handler (functions/api/v1/mcp.ts) with real API keys, on an in-memory SQLite copy of schema.sql.
 * No network.  npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const out = join(dir, 'mcp.mjs');
await build({
  stdin: { contents: "export { onRequestPost } from './functions/api/v1/mcp.ts'; export { generateApiKey } from './functions/api/lib/apikeys.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
});
const m = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

const NOW = Math.floor(Date.now() / 1000);
const db = new DatabaseSync(':memory:');
db.exec(readFileSync('schema.sql', 'utf8'));
db.exec(`UPDATE plans SET is_active = 1, coming_soon = 0 WHERE id = 'suite'`);
db.exec(`INSERT INTO users (id, email, timezone) VALUES ('live', 'l@example.com', 'UTC'), ('free', 'f@example.com', 'UTC'), ('other', 'o@example.com', 'UTC')`);
db.exec(`INSERT INTO subscriptions (user_id, plan, status, current_period_end) VALUES ('live', 'suite', 'active', ${NOW + 86400 * 20})`);
const wrap = (sql) => { const make = (args) => ({
  bind: (...a) => make(a),
  async first() { return db.prepare(sql).get(...args) ?? null; },
  async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...args) }; },
  _exec() { return db.prepare(sql).run(...args); },
}); return make([]); };
// like D1, batch answers one result per statement (with meta.changes)
const env = { MODERATION_OFF: '1', ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: wrap, async batch(list) { db.exec('BEGIN'); try { const res = []; for (const s of list) { const r = s._exec(); res.push({ success: true, meta: { changes: Number(r.changes) } }); } db.exec('COMMIT'); return res; } catch (e) { db.exec('ROLLBACK'); throw e; } } } };

const keys = {};
for (const [user, mode] of [['live', 'live'], ['free', 'test'], ['other', 'test']]) {
  const k = await m.generateApiKey('post', mode);
  db.prepare(`INSERT INTO api_keys (id, user_id, name, scope, mode, key_hash, hint) VALUES (?, ?, 'k', 'post', ?, ?, ?)`).run(`key-${user}`, user, mode, k.hash, k.hint);
  keys[user] = k.secret;
}
const ch = {};
for (const u of ['live', 'free', 'other']) {
  ch[u] = { tg: crypto.randomUUID(), bs: crypto.randomUUID() };
  db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, ?, 'telegram', 'My Telegram', '{}'), (?, ?, 'bluesky', 'My Bluesky', '{}')`).run(ch[u].tg, u, ch[u].bs, u);
}

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const quiet = console.error; console.error = () => {};
let rpcId = 0;
async function rpc(user, method, params) {
  const req = new Request('https://vaneapp.dev/api/v1/mcp', { method: 'POST', headers: { authorization: `Bearer ${keys[user]}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const res = await m.onRequestPost({ request: req, env, waitUntil: () => {} });
  return res.json();
}
const call = async (user, name, args = {}) => (await rpc(user, 'tools/call', { name, arguments: args })).result;
const txt = (r) => (r?.content ?? []).map((c) => c.text).join('\n');
const idOf = (r) => /id=([0-9a-f-]{36})/.exec(txt(r))?.[1];
const groupOf = (r) => /Group id: ([0-9a-f-]{36})/.exec(txt(r))?.[1];
const rowsOf = (group) => db.prepare(`SELECT * FROM posts WHERE group_id = ? ORDER BY channel_id`).all(group);
const iso = (secondsAhead) => new Date((NOW + secondsAhead) * 1000).toISOString();

console.log('\nDrafts');
{
  const saved = await call('free', 'vane_save_draft', { text: 'First idea about the launch', channels: ['telegram'] });
  check('a draft is saved (private notes also work with a test key)', !saved.isError && /Draft saved/.test(txt(saved)) && /not been published/.test(txt(saved)), txt(saved));
  const id = idOf(saved);
  check('it is in the dashboard table, for this person only', db.prepare(`SELECT COUNT(*) AS n FROM post_drafts WHERE id = ? AND user_id = 'free'`).get(id).n === 1);
  const listed = await call('free', 'vane_list_drafts');
  check('vane_list_drafts shows its id, full text and channel name', new RegExp(id).test(txt(listed)) && /First idea about the launch/.test(txt(listed)) && /My Telegram \(telegram\)/.test(txt(listed)) && /1 of 5/.test(txt(listed)), txt(listed));
  check('another account sees none of it', /No drafts are saved/.test(txt(await call('other', 'vane_list_drafts'))));

  const edited = await call('free', 'vane_save_draft', { id, text: 'First idea, rewritten' });
  const row = db.prepare(`SELECT content, channel_ids FROM post_drafts WHERE id = ?`).get(id);
  check('giving the id changes the draft: new text, the saved channels stay', !edited.isError && /Draft changed/.test(txt(edited)) && row.content === 'First idea, rewritten' && JSON.parse(row.channel_ids).join() === ch.free.tg, txt(edited));
  const withPic = await call('free', 'vane_save_draft', { id, media_url: 'https://cdn.example.com/photo.jpg' });
  check('a picture can be added, and the text stays', !withPic.isError && JSON.parse(db.prepare(`SELECT media FROM post_drafts WHERE id = ?`).get(id).media).url === 'https://cdn.example.com/photo.jpg' && db.prepare(`SELECT content FROM post_drafts WHERE id = ?`).get(id).content === 'First idea, rewritten');
  const noPic = await call('free', 'vane_save_draft', { id, media_url: '' });
  check('an empty media_url removes it again', !noPic.isError && db.prepare(`SELECT media FROM post_drafts WHERE id = ?`).get(id).media === null);

  const badName = await call('free', 'vane_save_draft', { text: 'x', media_url: 'https://cdn.example.com/%E0%A4%A.jpg' });
  check('a picture URL with a broken % escape does not crash the tool', !badName.isError, txt(badName));
  db.exec(`DELETE FROM post_drafts WHERE user_id = 'free' AND content = 'x'`);
  check('a draft with nothing in it is refused', (await call('free', 'vane_save_draft', { text: '   ' })).isError === true);
  const http = await call('free', 'vane_save_draft', { text: 'x', media_url: 'http://insecure.example.com/a.jpg' });
  check('a picture that is not https is refused with the reason', http.isError && /https/.test(txt(http)), txt(http));
  const unknown = await call('free', 'vane_save_draft', { text: 'x', channels: ['mastodon'] });
  check('an unknown channel names what is connected', unknown.isError && /No such channel: mastodon/.test(txt(unknown)) && /My Bluesky/.test(txt(unknown)), txt(unknown));
  const ghost = await call('free', 'vane_save_draft', { id: crypto.randomUUID(), text: 'x' });
  check('an id that does not exist is not turned into a new draft', ghost.isError && /No draft has that id/.test(txt(ghost)) && db.prepare(`SELECT COUNT(*) AS n FROM post_drafts WHERE user_id = 'free'`).get().n === 1);
  const foreign = await call('other', 'vane_save_draft', { id, text: 'taking over' });
  check('someone else’s draft cannot be changed', foreign.isError && db.prepare(`SELECT content FROM post_drafts WHERE id = ?`).get(id).content === 'First idea, rewritten');

  for (let i = 2; i <= 5; i++) await call('free', 'vane_save_draft', { text: `Idea ${i}` });
  const sixth = await call('free', 'vane_save_draft', { text: 'one too many' });
  check('a sixth draft is refused and tells what to do; none is silently dropped', sixth.isError && /most Vane keeps/.test(txt(sixth)) && /vane_delete_draft/.test(txt(sixth)) && db.prepare(`SELECT COUNT(*) AS n FROM post_drafts WHERE user_id = 'free'`).get().n === 5, txt(sixth));
  check('…but an existing draft can still be changed when the list is full', !(await call('free', 'vane_save_draft', { id, text: 'still editable' })).isError);

  const del = await call('free', 'vane_delete_draft', { id });
  check('a draft is deleted', !del.isError && db.prepare(`SELECT COUNT(*) AS n FROM post_drafts WHERE id = ?`).get(id).n === 0);
  check('deleting it twice says so, and does not fail silently', (await call('free', 'vane_delete_draft', { id })).isError === true);
  check('a malformed id is refused', (await call('free', 'vane_delete_draft', { id: 'nope' })).isError === true);
  db.exec(`DELETE FROM post_drafts WHERE user_id = 'free'`);
}

console.log('\nScheduling a draft');
{
  const saved = await call('live', 'vane_save_draft', { text: 'Draft to publish', channels: ['telegram', 'bluesky'] });
  const id = idOf(saved);
  const at = iso(3 * 3600);
  const r = await call('live', 'vane_schedule_draft', { id, scheduled_at: at });
  const group = groupOf(r);
  check('a live key schedules it on the saved channels', !r.isError && !!group && /Scheduled for/.test(txt(r)) && rowsOf(group).length === 2 && rowsOf(group).every((p) => p.content === 'Draft to publish' && p.status === 'scheduled'), txt(r));
  check('…and the draft is gone from the drafts', db.prepare(`SELECT COUNT(*) AS n FROM post_drafts WHERE id = ?`).get(id).n === 0 && /removed from the drafts/.test(txt(r)));
  const again = await call('live', 'vane_schedule_draft', { id, scheduled_at: at });
  check('scheduling it again does not post twice: the draft is not there any more, and the answer says where to look', again.isError && /vane_list_posts/.test(txt(again)));

  const nochan = await call('live', 'vane_save_draft', { text: 'No channels here' });
  const noRoute = await call('live', 'vane_schedule_draft', { id: idOf(nochan) });
  check('a draft without channels asks for channels, and nothing is scheduled', noRoute.isError && /no channels/.test(txt(noRoute)));
  const given = await call('live', 'vane_schedule_draft', { id: idOf(nochan), channels: ['bluesky'], scheduled_at: iso(5 * 3600) });
  check('channels can be given when the draft has none', !given.isError && rowsOf(groupOf(given)).length === 1);

  const t = await call('free', 'vane_save_draft', { text: 'Draft on a test key', channels: ['telegram'] });
  const before = db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE user_id = 'free'`).get().n;
  const tr = await call('free', 'vane_schedule_draft', { id: idOf(t), scheduled_at: iso(3600) });
  check('a test key only checks: nothing scheduled, the draft is kept, and the answer says so', !tr.isError && /TEST MODE/.test(txt(tr)) && /draft was kept/.test(txt(tr)) && db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE user_id = 'free'`).get().n === before && db.prepare(`SELECT COUNT(*) AS n FROM post_drafts WHERE id = ?`).get(idOf(t)).n === 1, txt(tr));
  const past = await call('live', 'vane_save_draft', { text: 'Too late', channels: ['telegram'] });
  const pr = await call('live', 'vane_schedule_draft', { id: idOf(past), scheduled_at: '2020-01-01T09:00:00Z' });
  check('a time in the past is refused and the draft stays', pr.isError && db.prepare(`SELECT COUNT(*) AS n FROM post_drafts WHERE id = ?`).get(idOf(past)).n === 1, txt(pr));
  check('someone else’s draft cannot be scheduled', (await call('other', 'vane_schedule_draft', { id: idOf(past) })).isError === true);
  db.exec(`DELETE FROM post_drafts`);
}

console.log('\nEditing a scheduled post');
{
  const made = await call('live', 'vane_create_post', { text: 'Original text', channels: ['telegram', 'bluesky'], scheduled_at: iso(6 * 3600) });
  const group = groupOf(made);
  const t0 = rowsOf(group)[0].scheduled_at;

  const onlyText = await call('live', 'vane_update_post', { group_id: group, text: 'Better text' });
  check('only the text: every channel row has it, the time did not move', !onlyText.isError && /Changed the post on/.test(txt(onlyText)) && rowsOf(group).every((p) => p.content === 'Better text' && p.scheduled_at === t0), txt(onlyText));
  const newAt = iso(9 * 3600);
  const onlyTime = await call('live', 'vane_update_post', { group_id: group, scheduled_at: newAt });
  check('only the time: moved on every row, the text stays', !onlyTime.isError && rowsOf(group).every((p) => p.content === 'Better text' && p.scheduled_at === Math.floor(Date.parse(newAt) / 1000)), txt(onlyTime));
  const pic = await call('live', 'vane_update_post', { group_id: group, media_url: 'https://cdn.example.com/p.jpg' });
  check('a picture is attached, and removed with an empty string', !pic.isError && rowsOf(group).every((p) => p.media_keys === '["https://cdn.example.com/p.jpg"]') && (await call('live', 'vane_update_post', { group_id: group, media_url: '' })) && rowsOf(group).every((p) => p.media_keys === '[]'));

  const long = await call('live', 'vane_update_post', { group_id: group, text: 'x'.repeat(301) });
  check('text too long for Bluesky is refused with the network and the numbers, and nothing changes', long.isError && /bluesky/.test(txt(long)) && /301\/300/.test(txt(long)) && rowsOf(group).every((p) => p.content === 'Better text'), txt(long));
  const past = await call('live', 'vane_update_post', { group_id: group, scheduled_at: '2020-01-01T09:00:00Z' });
  check('a time in the past is refused', past.isError && /future/.test(txt(past)) && rowsOf(group).every((p) => p.scheduled_at === Math.floor(Date.parse(newAt) / 1000)), txt(past));
  const naive = await call('live', 'vane_update_post', { group_id: group, scheduled_at: '2030-01-01T09:00' });
  check('a time without a timezone is refused with an example', naive.isError && /timezone/.test(txt(naive)), txt(naive));
  const nothing = await call('live', 'vane_update_post', { group_id: group });
  check('nothing to change is said plainly', nothing.isError && /Nothing to change/.test(txt(nothing)));
  const blank = await call('live', 'vane_update_post', { group_id: group, text: '   ' });
  check('empty text is refused (leave it out to keep it)', blank.isError && /cannot be empty/.test(txt(blank)));
  const none = await call('live', 'vane_update_post', { group_id: crypto.randomUUID(), text: 'x' });
  check('an unknown group id says so and points to the list', none.isError && /No post has that group id/.test(txt(none)));
  const foreign = await call('other', 'vane_update_post', { group_id: group, text: 'hijack' });
  check('another account cannot touch the post', foreign.isError && /No post has that group id/.test(txt(foreign)) && rowsOf(group).every((p) => p.content === 'Better text'));

  // one channel already sent: the other can still be changed, and the answer says what was left
  const sentRow = rowsOf(group)[0];
  db.prepare(`UPDATE posts SET status = 'sent', sent_at = ? WHERE id = ?`).run(NOW, sentRow.id);
  const partial = await call('live', 'vane_update_post', { group_id: group, text: 'After one was sent' });
  check('a channel that was already sent is left alone, the other changes, and the answer says so', !partial.isError && /1 channel of this post could not be changed/.test(txt(partial)) && db.prepare(`SELECT content FROM posts WHERE id = ?`).get(sentRow.id).content === 'Better text' && rowsOf(group).filter((p) => p.status === 'scheduled').every((p) => p.content === 'After one was sent'), txt(partial));
  db.prepare(`UPDATE posts SET status = 'processing' WHERE group_id = ? AND status = 'scheduled'`).run(group);
  const busy = await call('live', 'vane_update_post', { group_id: group, text: 'too late' });
  check('a post that is being sent can no longer be changed', busy.isError && /can no longer be edited/.test(txt(busy)), txt(busy));

  // a post that is due this very second
  const due = crypto.randomUUID(); const dueRow = crypto.randomUUID();
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status) VALUES (?, ?, 'live', ?, 'Due', '[]', ?, 'scheduled')`).run(dueRow, due, ch.live.tg, NOW - 30);
  const dueText = await call('live', 'vane_update_post', { group_id: due, text: 'edit while due' });
  check('a post that is due now explains that only a new time can still change it', dueText.isError && /due right now/.test(txt(dueText)), txt(dueText));
  const rescue = await call('live', 'vane_update_post', { group_id: due, scheduled_at: iso(7200) });
  check('…and a new time in the future does move it', !rescue.isError && db.prepare(`SELECT scheduled_at FROM posts WHERE id = ?`).get(dueRow).scheduled_at > NOW + 3600);

  // a channel that was disconnected since
  const gone = await call('live', 'vane_create_post', { text: 'Soon gone', channels: ['telegram'], scheduled_at: iso(8 * 3600) });
  db.prepare(`UPDATE channels SET is_active = 0 WHERE id = ?`).run(ch.live.tg);
  const lost = await call('live', 'vane_update_post', { group_id: groupOf(gone), text: 'new' });
  check('a channel that is no longer connected is explained, with the way out', lost.isError && /vane_cancel_post/.test(txt(lost)), txt(lost));
  db.prepare(`UPDATE channels SET is_active = 1 WHERE id = ?`).run(ch.live.tg);

  // a test key only checks
  const gid = crypto.randomUUID();
  db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, media_keys, scheduled_at, status) VALUES (?, ?, 'free', ?, 'Mine', '[]', ?, 'scheduled')`).run(crypto.randomUUID(), gid, ch.free.tg, NOW + 7200);
  const test = await call('free', 'vane_update_post', { group_id: gid, text: 'Changed on a test key' });
  check('a test key checks everything and changes nothing, and says so', !test.isError && /TEST MODE/.test(txt(test)) && rowsOf(gid)[0].content === 'Mine', txt(test));
  const testBad = await call('free', 'vane_update_post', { group_id: gid, text: 'x'.repeat(5000) });
  check('…and a test key is refused for the same reasons as a live one', testBad.isError && /too long/.test(txt(testBad)), txt(testBad));
}

console.log('\nOne post');
{
  const made = await call('live', 'vane_create_post', { text: 'Show me this one', channels: ['telegram', 'bluesky'], scheduled_at: iso(10 * 3600) });
  const group = groupOf(made);
  const rows = rowsOf(group);
  db.prepare(`UPDATE posts SET status = 'failed', error = 'Telegram said: chat not found' WHERE id = ?`).run(rows[0].id);
  const r = await call('live', 'vane_get_post', { group_id: group });
  check('every channel with its status, the error of the one that failed, and the full text', !r.isError && /Show me this one/.test(txt(r)) && /failed/.test(txt(r)) && /chat not found/.test(txt(r)) && /scheduled/.test(txt(r)) && /My Telegram/.test(txt(r)) && /My Bluesky/.test(txt(r)), txt(r));
  check('an unknown or foreign group id says so', (await call('live', 'vane_get_post', { group_id: crypto.randomUUID() })).isError === true && (await call('other', 'vane_get_post', { group_id: group })).isError === true);
  check('a malformed group id is refused', (await call('live', 'vane_get_post', { group_id: 'x' })).isError === true);
}

console.log('\nA video and its description');
{
  const stored = new Set();
  env.MEDIA = { async head(k) { return stored.has(k) ? { size: 1 } : null; }, async put() {}, async delete() {} };
  check('a test key gets no upload link', (await call('free', 'vane_upload_media')).isError === true);
  const link = txt(await call('live', 'vane_upload_media'));
  const ticket = /^ticket=(\S+)$/m.exec(link)?.[1] ?? '';
  check('a live key gets a one-time link, for a program and for a person', link.includes(`upload_url=https://vaneapp.dev/api/media/once?t=${ticket}`) && link.includes(`page_url=https://vaneapp.dev/send-video#t=${ticket}`) && ticket.length > 60, link);
  check('nothing uploaded yet is said so', /Nothing has been uploaded/.test(txt(await call('live', 'vane_upload_media', { ticket }))));
  check('the ticket is no use to another account', (await call('other', 'vane_upload_media', { ticket })).isError === true);
  const file = JSON.parse(Buffer.from(ticket.split('.')[0], 'base64url').toString())[0] + '.mp4';
  stored.add(file);
  const url = /media_url=(\S+)/.exec(txt(await call('live', 'vane_upload_media', { ticket })))?.[1];
  check('once it is there the tool gives its media_url', url === `https://vaneapp.dev/api/media/${file}`);
  check('a description needs something to describe', (await call('live', 'vane_create_post', { text: 'hi', channels: ['bluesky'], media_alt: 'x' })).isError === true);
  const made = await call('live', 'vane_create_post', { text: 'Our video', channels: ['bluesky'], scheduled_at: iso(9000), media_url: url, media_alt: 'A barista pours milk' });
  const g = groupOf(made), keysOf = () => rowsOf(g)[0].media_keys;
  check('the video is scheduled to Bluesky with its description', !made.isError && JSON.parse(keysOf())[0] === url && JSON.parse(keysOf())[1].alt === 'A barista pours milk', txt(made));
  check('vane_get_post shows both', /Video: https/.test(txt(await call('live', 'vane_get_post', { group_id: g }))) && /A barista pours milk/.test(txt(await call('live', 'vane_get_post', { group_id: g }))));
  const ch2 = await call('live', 'vane_update_post', { group_id: g, media_alt: 'A heart in the foam' });
  check('vane_update_post changes only the description', !ch2.isError && JSON.parse(keysOf())[1].alt === 'A heart in the foam' && JSON.parse(keysOf())[0] === url && rowsOf(g)[0].content === 'Our video', txt(ch2));
  const d = await call('live', 'vane_save_draft', { text: 'From a draft', channels: ['bluesky'], media_url: url, media_alt: 'Kept' });
  const sent = await call('live', 'vane_schedule_draft', { id: idOf(d), scheduled_at: iso(9900) });
  check('a draft keeps the description until it is scheduled', !sent.isError && JSON.parse(rowsOf(groupOf(sent))[0].media_keys)[1].alt === 'Kept', txt(d) + txt(sent));
  delete env.MEDIA;
}

console.log('\nSnippets and the media library');
{
  check('no snippets: a plain answer', /No snippets are saved/.test(txt(await call('free', 'vane_list_snippets'))));
  db.prepare(`INSERT INTO post_snippets (id, user_id, title, body) VALUES (?, 'free', 'Signature', 'Sent with Vane. #social'), (?, 'free', 'Launch', 'We launched today!'), (?, 'other', 'Secret', 'not yours')`).run(crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID());
  const all = await call('free', 'vane_list_snippets');
  check('the snippets of this account are listed with title and text, and only those', /Signature/.test(txt(all)) && /We launched today/.test(txt(all)) && !/Secret|not yours/.test(txt(all)), txt(all));
  const q = await call('free', 'vane_list_snippets', { q: 'launch' });
  check('a search word narrows them (title or text)', /Launch/.test(txt(q)) && !/Signature/.test(txt(q)));
  check('no match: a plain answer', /No snippet matches/.test(txt(await call('free', 'vane_list_snippets', { q: 'zzz' }))));

  check('an empty library: a plain answer', /library is empty/.test(txt(await call('free', 'vane_list_media'))));
  db.prepare(`INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, width, height, name) VALUES (?, 'free', 'u/free/a.jpg', 'image', 'image/jpeg', 2097152, 1200, 800, 'launch-banner.jpg'), (?, 'free', 'u/free/b.mp4', 'video', 'video/mp4', 900, NULL, NULL, 'teaser.mp4'), (?, 'other', 'u/other/c.jpg', 'image', 'image/jpeg', 10, 1, 1, 'private.jpg')`).run(crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID());
  const media = await call('free', 'vane_list_media');
  check('the files of this account, with the URL to use as media_url, and no one else’s', /launch-banner\.jpg/.test(txt(media)) && /teaser\.mp4/.test(txt(media)) && /url=https:\/\/vaneapp\.dev\/api\/media\/u\/free\/a\.jpg/.test(txt(media)) && !/private\.jpg/.test(txt(media)) && /2\.0 MB/.test(txt(media)), txt(media));
  const images = await call('free', 'vane_list_media', { kind: 'image' });
  check('kind narrows it', /launch-banner/.test(txt(images)) && !/teaser/.test(txt(images)));
  check('q narrows it by name', /teaser/.test(txt(await call('free', 'vane_list_media', { q: 'teas' }))) && !/launch-banner/.test(txt(await call('free', 'vane_list_media', { q: 'teas' }))));
  check('an unknown kind is refused', (await call('free', 'vane_list_media', { kind: 'audio' })).isError === true);
}

console.log('\nSlash commands');
{
  const list = (await rpc('free', 'prompts/list')).result.prompts.map((p) => p.name);
  check('/drafts and /reschedule are offered to everyone', list.includes('drafts') && list.includes('reschedule'));
  const g = await rpc('free', 'prompts/get', { name: 'reschedule', arguments: { post: 'the launch one', change: 'move it to 11:00 tomorrow' } });
  check('/reschedule hands Claude the post and the change, as quoted content', /the launch one/.test(g.result.messages[0].content.text) && /vane_update_post/.test(g.result.messages[0].content.text));
  check('/reschedule without its arguments is refused', !!(await rpc('free', 'prompts/get', { name: 'reschedule', arguments: { post: 'x' } })).error);
  check('/drafts points at vane_list_drafts', /vane_list_drafts/.test((await rpc('free', 'prompts/get', { name: 'drafts' })).result.messages[0].content.text));
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
