#!/usr/bin/env node
/** Cowork review fixes: media only from the owner's Library, PayPal renewals of a left plan, Suite credit, client view, link and invite limits, module gate for teams.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as wsApi from '${root}/functions/api/cowork/workspace.ts';`,
  `export * as invApi from '${root}/functions/api/cowork/invites.ts';`,
  `export * as itemApi from '${root}/functions/api/cowork/items.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as memApi from '${root}/functions/api/cowork/members.ts';`,
  `export * as linkApi from '${root}/functions/api/cowork/links.ts';`,
  `export * as clientApi from '${root}/functions/api/cowork/client.ts';`,
  `export * as admMod from '${root}/functions/api/admin/modules.ts';`,
  `export * as admUsers from '${root}/functions/api/admin/users.ts';`,
  `export * as modsApi from '${root}/functions/api/modules.ts';`,
  `export * as bc from '${root}/functions/api/lib/billingcheck.ts';`,
  `export * as admCw from '${root}/functions/api/admin/cowork.ts';`,
  `export * as plansApi from '${root}/functions/api/plans.ts';`,
  `export * as note from '${root}/functions/api/lib/workspacenotify.ts';`,
  `export * as billing from '${root}/functions/api/lib/billing.ts';`,
  `export * as access from '${root}/functions/api/lib/coworkaccess.ts';`,
  `export * as exc from '${root}/functions/api/lib/moduleexceptions.ts';`,
  `export * as mail from '${root}/functions/api/lib/mail.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, comApi, memApi, linkApi, clientApi, admMod, admUsers, admCw, modsApi, bc, plansApi, note, billing, access, exc, mail, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const ADMIN_TOKEN = 'A'.repeat(43);
const sha256 = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');
const CH = '11111111-1111-4111-8111-111111111111';
const now = () => Math.floor(Date.now() / 1000);

async function world(extraEnv = {}) {
  settings.invalidateSettings();
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD_HASH: 'pbkdf2-sha256$1$aa$bb', DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } }, ...extraEnv };
  db.prepare('INSERT INTO admin_sessions (id, expires_at) VALUES (?, ?)').run(await sha256(ADMIN_TOKEN), now() + 3600);
  const cookie = {};
  for (let i = 1; i <= 4; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`u${i}`, `user${i}@example.com`);
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@one', 'x')").run(CH);
  const call = async (fn, who, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, waitUntil() {}, data: {} });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  const admin = async (fn, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: `vane_admin=${ADMIN_TOKEN}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, waitUntil() {}, data: {} });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  const giveCowork = (u, end = now() + 20 * 86400) => db.prepare("INSERT OR REPLACE INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'cowork', 'active', ?, 'manual')").run(u, end);
  return { db, env, cookie, call, admin, giveCowork };
}
const invite = async (w, owner, who, role = 'editor') => {
  const r = await w.call(invApi.onRequestPost, owner, '/api/cowork/invites', 'POST', { email: `user${who.slice(1)}@example.com`, role });
  return r.body ? w.call(invApi.onRequestPost, who, '/api/cowork/invites', 'POST', { accept: r.body.link.split('/').pop() }) : r;
};


const OWNKEY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg';
const setup = async (extraEnv) => {
  const w = await world(extraEnv);
  w.giveCowork('u1');
  await w.call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  await invite(w, 'u1', 'u2', 'editor');
  w.db.prepare("INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, name) VALUES ('m1', 'u1', ?, 'image', 'image/jpeg', 10, 'pic.jpg')").run(OWNKEY);
  return w;
};
const propose = (w, extra = {}) => w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { content: 'Hello', channelIds: [CH], scheduledAt: now() + 86400, ...extra });

console.log('\n1. A file can only come from the owner’s Library');
{
  const w = await setup();
  const ext = await propose(w, { mediaUrl: 'https://evil.example.net/x.jpg' });
  check('an address from the internet is refused', ext.status === 400 && ext.body.code === 'media_not_allowed');
  const other = await propose(w, { mediaUrl: `https://vaneapp.dev/api/media/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg` });
  check('a Vane file that is not in the owner’s Library is refused', other.status === 400);
  w.db.prepare("INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, name) VALUES ('m2', 'u3', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg', 'image', 'image/jpeg', 10, 'x.jpg')").run();
  check('nor is another account’s file', (await propose(w, { mediaUrl: 'https://vaneapp.dev/api/media/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg' })).status === 400);
  check('a look-alike host is refused', (await propose(w, { mediaUrl: `https://vaneapp.dev.evil.net/api/media/${OWNKEY}` })).status === 400);
  const ok = await propose(w, { mediaUrl: `https://vaneapp.dev/api/media/${OWNKEY}` });
  check('a file of the owner’s Library works', ok.status === 201);
  const patch = await w.call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id: ok.body.id, content: 'x', channelIds: [CH], mediaUrl: 'https://evil.example.net/y.jpg' });
  check('and so does editing: no swap to an outside address', patch.status === 400);
  const view = await w.call(itemApi.onRequestGet, 'u1', `/api/cowork/items?id=${ok.body.id}`);
  check('the owner gets the attachment in the post to review', view.body.item.mediaUrl === `https://vaneapp.dev/api/media/${OWNKEY}`);
  check('the page shows it to the owner before approval', readFileSync('public/assets/workspace-posts.js', 'utf8').includes('Attached file') && readFileSync('public/assets/workspace-posts.js', 'utf8').includes('No file attached.'));
  // an old proposal made before the rule, with an outside address
  const old = crypto.randomUUID();
  w.db.prepare("INSERT INTO workspace_items (id, workspace_id, author_id, content, channel_ids, media_url, status) VALUES (?, (SELECT id FROM workspaces), 'u2', 'Old', ?, 'https://evil.example.net/z.jpg', 'draft')").run(old, JSON.stringify([CH]));
  check('an old proposal with an outside file cannot be sent to review', (await w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: old, action: 'submit' })).status === 400);
  w.db.prepare("UPDATE workspace_items SET status = 'review' WHERE id = ?").run(old);
  const link = await w.call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [old] });
  const token = link.body.link.split('#')[1];
  const cl = (b) => clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, ...b }) }), env: w.env, waitUntil() {}, data: {} }).then((r) => r.json());
  check('the client is not shown an outside file either', (await cl({ action: 'view' })).posts[0].mediaUrl === null);
}

console.log('\n4–5. What the client sees');
{
  const w = await setup();
  const it = await propose(w);
  await w.call(comApi.onRequestPost, 'u2', '/api/cowork/comments', 'POST', { itemId: it.body.id, body: 'INTERNAL: push them' });
  await w.call(comApi.onRequestPost, 'u1', '/api/cowork/comments', 'POST', { itemId: it.body.id, body: 'INTERNAL owner note' });
  await w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: it.body.id, action: 'submit' });
  const link = await w.call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [it.body.id], label: 'Acme' });
  const token = link.body.link.split('#')[1];
  const cl = (b) => clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, ...b }) }), env: w.env, waitUntil() {}, data: {} }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
  let v = await cl({ action: 'view' });
  check('the team’s own comments are not shown to the client', v.posts[0].comments.length === 0 && !JSON.stringify(v).includes('INTERNAL'));
  await cl({ action: 'comment', itemId: it.body.id, comment: 'Please make the logo bigger' });
  v = await cl({ action: 'view' });
  check('the client sees its own comment', v.posts[0].comments.length === 1 && v.posts[0].comments[0].body === 'Please make the logo bigger' && v.posts[0].comments[0].from === 'Acme');
  await w.call(itemApi.onRequestPost, 'u1', '/api/cowork/items', 'POST', { id: it.body.id, action: 'withdraw' });
  await w.call(itemApi.onRequestPatch, 'u2', '/api/cowork/items', 'PATCH', { id: it.body.id, content: 'SECRET new draft', channelIds: [CH] });
  v = await cl({ action: 'view' });
  check('a post taken back to a draft shows no text through the old link', v.posts[0].status === 'draft' && v.posts[0].content === '' && !JSON.stringify(v).includes('SECRET'));
  const c = await cl({ action: 'comment', itemId: it.body.id, comment: 'hello?' });
  check('and nothing can be said on a draft', c.status === 409);
  await w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: it.body.id, action: 'submit' });
  v = await cl({ action: 'view' });
  check('sent to review again, the new version appears for the client to approve', v.posts[0].status === 'review' && v.posts[0].content === 'SECRET new draft');
  const html = readFileSync('public/assets/approve.js', 'utf8');
  check('the client page has a calm text for a reworked post', html.includes('being reworked by the team'));
}

console.log('\n6. A link cannot be used to flood the owner');
{
  const w = await setup();
  const it = await propose(w);
  await w.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: it.body.id, action: 'submit' });
  const link = await w.call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [it.body.id] });
  const token = link.body.link.split('#')[1];
  const cl = (b) => clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.9' }, body: JSON.stringify({ token, ...b }) }), env: w.env, waitUntil() {}, data: {} }).then((r) => r.status);
  let okN = 0, last = 0;
  for (let i = 0; i < 40; i++) { last = await cl({ action: 'comment', itemId: it.body.id, comment: 'c' + i }); if (last === 200) okN++; }
  check('20 answers an hour, then 429', okN === 20 && last === 429, `ok=${okN} last=${last}`);
  check('looking at the posts is not counted', (await cl({ action: 'view' })) === 200);
  const w2 = await setup();
  const it2 = await propose(w2);
  await w2.call(itemApi.onRequestPost, 'u2', '/api/cowork/items', 'POST', { id: it2.body.id, action: 'submit' });
  const link2 = await w2.call(linkApi.onRequestPost, 'u1', '/api/cowork/links', 'POST', { itemIds: [it2.body.id] });
  const t2 = link2.body.link.split('#')[1];
  for (let i = 0; i < 30; i++) w2.db.prepare("INSERT INTO workspace_comments (id, item_id, author_id, body, client_label) VALUES (?, ?, 'u1', 'x', 'Client')").run(crypto.randomUUID(), it2.body.id);
  const r = await clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t2, action: 'comment', itemId: it2.body.id, comment: 'one more' }) }), env: w2.env, waitUntil() {}, data: {} });
  check('at most 30 client comments under one post', r.status === 409);
  const ap = await clientApi.onRequestPost({ request: new Request('https://vaneapp.dev/api/cowork/client', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t2, action: 'approve', itemId: it2.body.id }) }), env: w2.env, waitUntil() {}, data: {} });
  check('but the client can still approve', ap.status === 200);
}

console.log('\n7. Invitations are limited');
{
  const w = await setup({ RESEND_API_KEY: 're_test', EMAIL_FROM: 'Vane <noreply@vaneapp.dev>' });
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (String(u).includes('resend')) sent.push(JSON.parse(i.body)); return new Response('{}', { status: 200 }); };
  let made = 0, last = 0;
  for (let i = 0; i < 30; i++) {
    const r = await w.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: `stranger${i}@example.com`, role: 'viewer' });
    last = r.status;
    if (r.status === 201) { made++; await w.call(invApi.onRequestDelete, 'u1', `/api/cowork/invites?id=${r.body.id}`, 'DELETE'); }
  }
  globalThis.fetch = real;
  check('20 invitations a day in all (one was used to bring in the editor), even when each is revoked', made === 19 && last === 429, `made=${made} last=${last}`);
  check('and no more e-mails went out than invitations were allowed', sent.length === 19);
  const w2 = await setup();
  for (let i = 0; i < 3; i++) await w2.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: `dup@example.com`, role: 'viewer' });
  const r = await w2.call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: 'u2@example.com', role: 'viewer' });
  check('refused invitations (already invited, no seat) do not use the allowance', r.status !== 429);
}

console.log('\n8. Closing the module does not lock a team out');
{
  const w = await setup();
  const off = ['cowork'];
  check('the module is closed for a stranger', (await exc.modulesOffFor(w.env, 'u4', off)).includes('cowork'));
  check('...and for nobody signed in', (await exc.modulesOffFor(w.env, null, off)).includes('cowork'));
  check('a member of a workspace keeps it', !(await exc.modulesOffFor(w.env, 'u2', off)).includes('cowork'));
  check('the owner keeps it', !(await exc.modulesOffFor(w.env, 'u1', off)).includes('cowork'));
  w.db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES ('u3', 'cowork', 'active', ?, 'manual')").run(now() + 86400);
  check('someone who bought the plan but has no workspace yet keeps it', !(await exc.modulesOffFor(w.env, 'u3', off)).includes('cowork'));
  check('other modules stay off for them', (await exc.modulesOffFor(w.env, 'u2', ['cowork', 'feeds'])).join() === 'feeds');
  const asked = async (who) => (await (await modsApi.onRequestGet({ request: new Request('https://vaneapp.dev/api/modules', { headers: who ? { cookie: w.cookie[who] } : {} }), env: w.env, waitUntil() {}, data: {} })).json()).off;
  check('/api/modules: closed for a stranger, open for the member', (await asked('u4')).includes('cowork') && !(await asked('u2')).includes('cowork') && (await asked(null)).includes('cowork'));
  w.db.prepare("DELETE FROM workspace_members WHERE user_id = 'u2'").run();
  check('after leaving the team it is closed again', (await exc.modulesOffFor(w.env, 'u2', off)).includes('cowork'));
}

console.log('\n2. A renewal of a plan the buyer left');
const paypalWorld = async () => {
  const calls = [];
  const w = await world({ PAYPAL_CLIENT_ID: 'client-id-123456', PAYPAL_CLIENT_SECRET: 'secret-123456', PAYPAL_ENV: 'sandbox' });
  const real = globalThis.fetch;
  globalThis.fetch = async (u, i) => {
    const url = String(u);
    calls.push({ url, method: i && i.method });
    if (url.includes('/oauth2/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 300 }), { status: 200 });
    return new Response('{}', { status: 200 });
  };
  const done = () => { globalThis.fetch = real; };
  const sub = (plan, end) => w.db.prepare("INSERT OR REPLACE INTO subscriptions (user_id, plan, status, current_period_end, provider, provider_ref) VALUES ('u1', ?, 'active', ?, 'paypal', 'o-pp')").run(plan, end);
  w.db.prepare("INSERT INTO orders (id, user_id, plan_id, plan_name, interval, amount_cents, currency, provider, provider_ref, tx_ref, status, billing, expires_at, paid_at) VALUES ('o-pp', 'u1', 'pro', 'Pro', 'month', 1499, 'USD', 'paypal', 'I-SUB1', 'tx1', 'paid', '{}', ?, ?)").run(now(), now() - 10 * 86400);
  return { w, calls, done, sub };
};
{
  const { w, calls, done, sub } = await paypalWorld();
  sub('pro', now() + 20 * 86400);
  w.db.prepare("INSERT INTO orders (id, user_id, plan_id, plan_name, interval, amount_cents, provider, status, billing, expires_at) VALUES ('o-cw', 'u1', 'cowork', 'Cowork', 'month', 3599, 'monobank', 'pending', '{}', ?)").run(now() + 3600);
  await billing.fulfillOrder(w.env, 'o-cw');
  check('buying Cowork cancels the PayPal subscription of the old plan', calls.some((c) => c.url.includes('/v1/billing/subscriptions/I-SUB1/cancel') && c.method === 'POST'));
  check('and says so in the order', /PayPal subscription of pro cancelled/.test(w.db.prepare("SELECT note FROM orders WHERE id = 'o-cw'").get().note || ''));
  const before = w.db.prepare("SELECT plan, current_period_end e FROM subscriptions WHERE user_id = 'u1'").get();
  calls.length = 0;
  const r = await bc.settlePaypalPayment(w.env, 'I-SUB1', { id: 'tx2', cents: 1499, currency: 'USD' });
  const after = w.db.prepare("SELECT plan, current_period_end e FROM subscriptions WHERE user_id = 'u1'").get();
  done();
  check('a renewal that still arrives does not bring Pro back', after.plan === 'cowork' && after.e === before.e, JSON.stringify({ before, after }));
  const rec = w.db.prepare("SELECT status, note FROM orders WHERE tx_ref = 'tx2'").get();
  check('it is recorded for the admin with what to do', rec && rec.status === 'paid' && /not applied/.test(rec.note) && /Refund/.test(rec.note), JSON.stringify(rec));
  check('and a repeat of the same event changes nothing', (await (async () => { globalThis.fetch = async () => new Response('{}', { status: 200 }); return bc.settlePaypalPayment(w.env, 'I-SUB1', { id: 'tx2', cents: 1499, currency: 'USD' }); })()) === 'already');
}
{
  const { w, done, sub } = await paypalWorld();
  sub('pro', now() + 2 * 86400);
  const r = await bc.settlePaypalPayment(w.env, 'I-SUB1', { id: 'tx9', cents: 1499, currency: 'USD' });
  const s = w.db.prepare("SELECT plan, current_period_end e FROM subscriptions WHERE user_id = 'u1'").get();
  done();
  check('an ordinary renewal of the plan the buyer is on still extends it', r === 'paid' && s.plan === 'pro' && s.e > now() + 25 * 86400, JSON.stringify({ r, s }));
}

console.log('\n3. Moving from the Suite bundle');
{
  const w = await world();
  w.db.prepare("INSERT INTO orders (id, user_id, plan_id, plan_name, interval, amount_cents, provider, status, billing, expires_at, paid_at) VALUES ('o-suite', 'u1', 'suite', 'Suite', 'month', 3999, 'monobank', 'paid', '{}', ?, ?)").run(now(), now() - 5 * 86400);
  w.db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES ('u1', 'suite', 'active', ?, 'monobank')").run(now() + 25 * 86400);
  const o = { id: 'o-new', user_id: 'u1', plan_id: 'cowork', plan_name: 'Cowork', interval: 'month', amount_cents: 3599, currency: 'USD', provider: 'monobank', status: 'paid', billing: '{}', note: null, created_at: now(), expires_at: now() + 3600, paid_at: now() };
  check('the Suite price is not credited again (its other products keep running)', (await billing.upgradeCredit(w.env, o, now())) === null);
  check('the terms say so', readFileSync('public/terms.html', 'utf8').includes('bundle'));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
