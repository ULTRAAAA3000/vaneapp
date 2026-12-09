#!/usr/bin/env node
/**
 * Promotion, stage 2 of the Authors hub: the invite link and its numbers, the application (the author's proof), the reports people send
 * about a profile, and what the admin does with both. On the REAL code and the REAL schema.sql (in-memory SQLite); only the admin
 * sign-in check is replaced by "allowed".
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'admin-stub.ts'), `export const requireAdmin = async () => ({ ok: true }); export const audit = async () => {};`);
writeFileSync(join(dir, 'entry.ts'), [
  `export * as apps from '${root}/functions/api/lib/applications.ts';`,
  `export * as promo from '${root}/functions/api/lib/profilepromo.ts';`,
  `export * as profiles from '${root}/functions/api/lib/profiles.ts';`,
  `export * as pub from '${root}/functions/api/lib/publicprofile.ts';`,
  `export * as userApi from '${root}/functions/api/profile/promo.ts';`,
  `export * as reportApi from '${root}/functions/api/report.ts';`,
  `export * as queue from '${root}/functions/api/admin/profile-requests.ts';`,
  `export * as adminProfiles from '${root}/functions/api/admin/profiles.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
const stubAdmin = { name: 'stub-admin', setup(b) { b.onResolve({ filter: /\/lib\/admin$/ }, () => ({ path: join(dir, 'admin-stub.ts') })); } };
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent', plugins: [stubAdmin] });
const { apps, promo, profiles, pub, userApi, reportApi, queue, adminProfiles, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';

function make({ withTables = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(read('schema.sql'));
  if (!withTables) db.exec('DROP TABLE promo_applications; DROP TABLE profile_reports');
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), MODERATION_OFF: '1', JWT_SECRET: 's'.repeat(40), DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
  db.exec(`INSERT INTO users (id, email, name) VALUES ('${U1}', 'anna@example.com', 'Anna'), ('${U2}', 'boris@example.com', 'Boris'), ('${U3}', 'carl@example.com', 'Carl')`);
  for (const [id, handle, name] of [[U1, 'anna', 'Anna'], [U2, 'boris', 'Boris']]) {
    db.prepare(`INSERT INTO profiles (user_id, handle, name, bio, enabled) VALUES (?, ?, ?, 'Writes things.', 1)`).run(id, handle, name);
    db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials, is_active) VALUES (?, ?, 'telegram', 'C', 'x', 1)`).run(`c-${id}`, id);
  }
  return { db, env };
}
const media = (db, user, key = 'shot.png') => db.prepare(`INSERT INTO media_assets (id, user_id, r2_key, kind, content_type, size_bytes, name) VALUES (?, ?, ?, 'image', 'image/png', 100, 'shot')`).run(`m-${Math.random()}`, user, key);

async function userCall(env, handler, { method = 'GET', body, user = U1 } = {}) {
  const t = await session.createSession(env, new Request('https://vaneapp.dev/'), user);
  const req = new Request('https://vaneapp.dev/api/profile/promo', {
    method,
    headers: { 'content-type': 'application/json', cookie: `vane_session=${t}`, origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}
const getPromo = (env, user = U1) => userCall(env, userApi.onRequestGet, { user });
const apply = (env, body, user = U1) => userCall(env, userApi.onRequestPost, { method: 'POST', body, user });

async function report(env, body, ip = '198.51.100.7') {
  const req = new Request('https://vaneapp.dev/api/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://vaneapp.dev', 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
  });
  const res = await reportApi.onRequestPost({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}
async function adminCall(handler, env, { method = 'GET', body, query = '' } = {}) {
  const req = new Request(`https://vaneapp.dev/api/admin/x${query}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler({ request: req, env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.json(); } catch { /* */ }
  return { status: res.status, data };
}

console.log('\nThe invite link');
{
  const code = apps.refCode(U1);
  check('the code is built from the account id, not from the handle', code === 'ref-11111111');
  check('it is a value the page tracker keeps (letters, digits, dash)', /^[A-Za-z0-9_.-]{1,50}$/.test(code));
  check('the link opens the landing page with the code as utm_source', apps.refUrl('https://vaneapp.dev', U1) === 'https://vaneapp.dev/?utm_source=ref-11111111');
  check('two accounts never share a code', apps.refCode(U1) !== apps.refCode(U2));

  const { db, env } = make();
  const view = (vid, utm, sid = vid) => db.prepare(`INSERT INTO web_views (id, sid, visitor_id, path, utm_source, started_at, last_at) VALUES (?, ?, ?, '/', ?, 1, 1)`).run(`v-${Math.random()}`, sid, vid, utm);
  view('browser-1', code); view('browser-1', code); view('browser-2', code); view('browser-3', 'ref-22222222'); view('browser-4', null);
  db.prepare(`INSERT INTO user_attribution (user_id, utm_source) VALUES (?, ?)`).run(U2, code);
  db.prepare(`INSERT INTO user_attribution (user_id, utm_source) VALUES (?, ?)`).run(U3, 'ref-22222222');
  const st = await apps.referralStats(env, U1);
  check('visits count different browsers, not page views', st.clicks === 2, JSON.stringify(st));
  check('sign-ups count accounts whose first visit came through the link', st.signups === 1);
  check('another author\'s link is counted for them only', (await apps.referralStats(env, U2)).clicks === 1);
}

console.log('\nChecking an application');
{
  const { db, env } = make();
  media(db, U1, 'mine.png'); media(db, U2, 'theirs.png');
  const ok = await apps.parseApplication(env, U1, { proofUrl: 'https://example.com/post/1', message: '  I posted it.  ' });
  check('a link to the post is enough; the note is trimmed', ok.ok && ok.value.proofUrl === 'https://example.com/post/1' && ok.value.message === 'I posted it.' && ok.value.screenshotKey === null);
  check('a screenshot is enough', (await apps.parseApplication(env, U1, { screenshotKey: 'mine.png' })).ok);
  check('both together', (await apps.parseApplication(env, U1, { proofUrl: 'https://example.com/p', screenshotKey: 'mine.png' })).ok);
  check('neither is refused', !(await apps.parseApplication(env, U1, { message: 'hi' })).ok && !(await apps.parseApplication(env, U1, {})).ok);
  check('a link that is not public https is refused', !(await apps.parseApplication(env, U1, { proofUrl: 'http://example.com/p' })).ok && !(await apps.parseApplication(env, U1, { proofUrl: 'https://localhost/p' })).ok && !(await apps.parseApplication(env, U1, { proofUrl: 'javascript:alert(1)' })).ok);
  check('somebody else\'s picture is refused', !(await apps.parseApplication(env, U1, { screenshotKey: 'theirs.png' })).ok);
  check('a picture that was never uploaded is refused', !(await apps.parseApplication(env, U1, { screenshotKey: 'nothing.png' })).ok);
  const long = await apps.parseApplication(env, U1, { proofUrl: 'https://example.com/p', message: 'x'.repeat(900) });
  check('the note is cut to 500 characters', long.ok && long.value.message.length === 500);
}

console.log('\nRoutes: GET/POST /api/profile/promo');
{
  const { db, env } = make();
  media(db, U1, 'mine.png');
  const unauth = await userApi.onRequestGet({ request: new Request('https://vaneapp.dev/api/profile/promo'), env, params: {}, waitUntil() {} });
  check('signed out: 401', unauth.status === 401);

  const noProfile = await getPromo(env, U3);
  check('no profile yet: nothing to show', noProfile.status === 200 && noProfile.data.hasProfile === false);
  const noProfilePost = await apply(env, { proofUrl: 'https://example.com/p' }, U3);
  check('and no application either', noProfilePost.status === 409 && noProfilePost.data.code === 'no_profile');

  const g0 = await getPromo(env);
  check('a new author: the link, no visits, no application, can apply', g0.status === 200 && g0.data.hasProfile && g0.data.referral.url === 'https://vaneapp.dev/?utm_source=ref-11111111' && g0.data.referral.clicks === 0 && g0.data.application === null && g0.data.canApply === true, JSON.stringify(g0.data));

  const bad = await apply(env, { message: 'nothing attached' });
  check('without proof: 400', bad.status === 400);
  const sent = await apply(env, { proofUrl: 'https://example.com/post/1', screenshotKey: 'mine.png', message: 'Posted on my blog.' });
  check('sent: 201, pending, cannot send another now', sent.status === 201 && sent.data.application.status === 'pending' && sent.data.canApply === false, JSON.stringify(sent.data));
  const again = await apply(env, { proofUrl: 'https://example.com/post/2' });
  check('a second one while the first waits: 409 pending', again.status === 409 && again.data.code === 'pending');
  const g1 = await getPromo(env);
  check('GET shows it as pending with the proof', g1.data.application.status === 'pending' && g1.data.application.proofUrl === 'https://example.com/post/1' && g1.data.application.screenshotKey === 'mine.png' && g1.data.canApply === false);
  check('another author does not see it', (await getPromo(env, U2)).data.application === null);

  const del = await userCall(env, userApi.onRequest, { method: 'DELETE' });
  check('any other method: 405', del.status === 405);
}

console.log('\nWhat the admin sees and decides');
{
  const { db, env } = make();
  await apply(env, { proofUrl: 'https://example.com/anna', message: 'Posted.' }, U1);
  await apply(env, { proofUrl: 'https://example.com/boris' }, U2);

  const g = await adminCall(queue.onRequestGet, env);
  check('the pending applications come oldest first, with the author and the proof', g.status === 200 && g.data.applications.pending.length === 2 && g.data.applications.pending[0].handle === 'anna' && g.data.applications.pending[0].email === 'anna@example.com' && g.data.applications.pending[0].proofUrl === 'https://example.com/anna', JSON.stringify(g.data.applications.pending.map((a) => a.handle)));
  const annaApp = g.data.applications.pending.find((a) => a.handle === 'anna').id;
  const borisApp = g.data.applications.pending.find((a) => a.handle === 'boris').id;

  const bad = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: 'nope', action: 'approve' } });
  check('PUT: a bad id is refused', bad.status === 400);
  const unknown = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: '55555555-5555-4555-8555-555555555555', action: 'approve' } });
  check('PUT: no such application: 404', unknown.status === 404);
  const wrong = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: annaApp, action: 'maybe' } });
  check('PUT: an unknown action is refused', wrong.status === 400);
  const badPin = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: annaApp, action: 'approve', pinDays: 99999 } });
  check('PUT: a pin length out of range is refused and the application stays open', badPin.status === 400 && (await adminCall(queue.onRequestGet, env)).data.applications.pending.length === 2);

  const t0 = Math.floor(Date.now() / 1000);
  const ok = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: annaApp, action: 'approve', pin: true, pinDays: 90, pinRank: 1, verified: true } });
  const pr = await promo.getPromo(env, U1);
  check('approve: pinned for 90 days at its place, with the check mark', ok.status === 200 && pr.pinned === 1 && pr.pin_rank === 1 && pr.pin_until >= t0 + 90 * 86400 && pr.verified === 1, JSON.stringify(pr));
  const twice = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: annaApp, action: 'reject' } });
  check('a decided application cannot be decided again', twice.status === 409);

  const noPin = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: borisApp, action: 'reject', reply: '  We could not open the link.  ' } });
  const pb = await promo.getPromo(env, U2);
  check('reject: nothing is pinned and no check mark is given', noPin.status === 200 && (pb === null || (pb.pinned === 0 && pb.verified === 0)));
  const g2 = await adminCall(queue.onRequestGet, env);
  check('nothing waits any more; both are listed as decided', g2.data.applications.pending.length === 0 && g2.data.applications.recent.length === 2 && g2.data.applications.recent.some((a) => a.status === 'approved'));

  const mine = await getPromo(env, U1);
  check('the approved author is told thank you and cannot apply again', mine.data.application.status === 'approved' && mine.data.canApply === false);
  const refused = await getPromo(env, U2);
  check('the refused author sees the reply and may send another', refused.data.application.status === 'rejected' && refused.data.application.reply === 'We could not open the link.' && refused.data.canApply === true);
  const second = await apply(env, { proofUrl: 'https://example.com/boris-2' }, U2);
  check('and does', second.status === 201 && second.data.application.status === 'pending');

  const noPinApprove = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'application', id: (await adminCall(queue.onRequestGet, env)).data.applications.pending[0].id, action: 'approve', pin: false } });
  const pb2 = await promo.getPromo(env, U2);
  check('approve with "do not pin" only approves', noPinApprove.status === 200 && (pb2 === null || pb2.pinned === 0));
}

console.log('\nLimits on applications');
{
  const { db, env } = make();
  for (let i = 0; i < 5; i++) db.prepare(`INSERT INTO promo_applications (id, user_id, proof_url, status, created_at) VALUES (?, ?, 'https://example.com/x', 'rejected', unixepoch() - 3600)`).run(`a-${i}`, U1);
  const b = await apps.applyBlocker(env, U1);
  check('5 in 30 days is the limit', b && b.code === 'limit');
  const old = make();
  for (let i = 0; i < 5; i++) old.db.prepare(`INSERT INTO promo_applications (id, user_id, proof_url, status, created_at) VALUES (?, ?, 'https://example.com/x', 'rejected', unixepoch() - 3000000)`).run(`a-${i}`, U1);
  check('older ones do not count', (await apps.applyBlocker(old.env, U1)) === null);
}

console.log('\nReports about a profile');
{
  const { env } = make();
  const bad = await report(env, { handle: 'anna', reason: 'nonsense' });
  check('an unknown reason is refused', bad.status === 400);
  const noHandle = await report(env, { handle: 'x', reason: 'spam' });
  check('a bad handle is refused', noHandle.status === 400);
  const ghost = await report(env, { handle: 'nobody', reason: 'spam' });
  check('a profile that does not exist: 404', ghost.status === 404);
  const bot = await report(env, { handle: 'anna', reason: 'spam', website: 'http://spam.example' }, '198.51.100.20');
  check('a bot that fills the hidden field gets "ok" and nothing is stored', bot.status === 200 && (await adminCall(queue.onRequestGet, env)).data.reports.length === 0);

  const ok = await report(env, { handle: 'ANNA', reason: 'spam', details: '  Sells pills.  ' });
  check('a report is accepted (no sign-in needed, the handle in any case)', ok.status === 200 && ok.data.ok === true);
  const dup = await report(env, { handle: 'anna', reason: 'offensive' });
  check('the same address reporting the same profile again the same day: "ok", stored once', dup.status === 200 && (await adminCall(queue.onRequestGet, env)).data.reports.length === 1);
  await report(env, { handle: 'anna', reason: 'impersonation' }, '198.51.100.8');
  await report(env, { handle: 'boris', reason: 'other' }, '198.51.100.9');

  const g = await adminCall(queue.onRequestGet, env);
  const forAnna = g.data.reports.filter((r) => r.handle === 'anna');
  check('the admin sees them, newest first, with the reason and the details', g.data.reports.length === 3 && forAnna.length === 2 && g.data.reports.some((r) => r.details === 'Sells pills.' && r.reasonLabel === 'Spam or scam'));
  check('each says how many open reports that profile has', forAnna.every((r) => r.openForProfile === 2));
  check('the reporter\'s address is not stored, only a hash', !JSON.stringify(g.data).includes('198.51.100'));

  const list = await adminCall(adminProfiles.onRequestGet, env);
  check('the profiles list counts open reports per profile', list.data.profiles.find((p) => p.handle === 'anna').openReports === 2 && list.data.profiles.find((p) => p.handle === 'boris').openReports === 1);

  const dismiss = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'report', id: forAnna[0].id, action: 'dismiss' } });
  const g2 = await adminCall(queue.onRequestGet, env);
  check('dismiss closes one report only', dismiss.status === 200 && g2.data.reports.length === 2 && g2.data.reports.filter((r) => r.handle === 'anna').length === 1);

  const row = await profiles.getProfileByHandle(env, 'anna');
  check('before hiding, the page is up', (await profiles.isPublishable(env, row)) === true);
  const hide = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'report', id: g2.data.reports.find((r) => r.handle === 'anna').id, action: 'hide' } });
  const g3 = await adminCall(queue.onRequestGet, env);
  check('hide: the profile leaves the public pages and its open reports are closed', hide.status === 200 && (await profiles.isPublishable(env, row)) === false && g3.data.reports.every((r) => r.handle !== 'anna') && g3.data.reports.length === 1);
  const badKind = await adminCall(queue.onRequestPut, env, { method: 'PUT', body: { kind: 'other', id: '55555555-5555-4555-8555-555555555555' } });
  check('PUT: an unknown kind is refused', badKind.status === 400);
}

console.log('\nThe profile list and the drawer');
{
  const { env } = make();
  await apply(env, { proofUrl: 'https://example.com/anna' }, U1);
  const l = await adminCall(adminProfiles.onRequestGet, env);
  check('the list shows the latest application status', l.data.profiles.find((p) => p.handle === 'anna').application === 'pending' && l.data.profiles.find((p) => p.handle === 'boris').application === null);
  const ref = await adminCall(adminProfiles.onRequestGet, env, { query: `?referral=${U1}` });
  check('the invite-link numbers of one author', ref.status === 200 && ref.data.referral.code === 'ref-11111111' && ref.data.referral.clicks === 0);
  const badRef = await adminCall(adminProfiles.onRequestGet, env, { query: '?referral=x' });
  check('a bad id is refused', badRef.status === 400);
}

console.log('\nBefore the migration is applied');
{
  const { env } = make({ withTables: false });
  const g = await getPromo(env);
  check('the author\'s block says what to run', g.status === 503 && /db:migrate:authors/.test(g.data.error));
  const r = await report(env, { handle: 'anna', reason: 'spam' });
  check('a report fails with a sentence, not a crash', r.status === 503);
  const q = await adminCall(queue.onRequestGet, env);
  check('the admin lists say what to run', q.status === 503 && /db:migrate:authors/.test(q.data.error));
  const row = await profiles.getProfileByHandle(env, 'anna');
  check('public pages are not affected', (await profiles.isPublishable(env, row)) === true && (await pub.profilePage(env, 'anna')).status === 200);
}

console.log('\nWiring');
{
  const html = read('public/profile.html'), js = read('public/assets/profile.js'), adm = read('public/assets/admin.js');
  check('the profile page has the promotion block with an anchor and the application dialog', /id="promo"/.test(html) && /id="promoOv"/.test(html) && /api\/profile\/promo/.test(js) && /#promo/.test(js));
  check('the invite link can be copied and the proof link opens with nofollow', /refcopy/.test(js) && /rel="noopener noreferrer nofollow"/.test(js));
  check('the public profile links to the report page for that handle', /\/report\?h=/.test(read('functions/api/lib/publicprofile.ts')));
  check('the report page is not indexed or cached and has the hidden field', /\/report\n {2}Cache-Control: no-store\n {2}X-Robots-Tag: noindex, nofollow/.test(read('public/_headers')) && /id="rWebsite"/.test(read('public/report.html')));
  check('the admin has the lists and the actions', /profile-requests/.test(adm) && /app-approve-do/.test(adm) && /app-reject-do/.test(adm) && /accrep-dismiss/.test(adm) && /accrep-hide/.test(adm) && /account-reports/.test(adm));
  check('both admin routes are behind the admin sign-in and write to the audit log', /requireAdmin\(request, env\)/.test(read('functions/api/admin/profile-requests.ts')) && /audit\(env, request, 'profile\.application\.approve'/.test(read('functions/api/admin/profile-requests.ts')));
  check('the migration, the check and the npm script know the new tables', /promo_applications/.test(read('migrations/0009-authors-apply.sql')) && /profile_reports/.test(read('scripts/db-check.sql')) && /0009-authors-apply/.test(read('package.json')));
  check('nothing public says a profile was pinned by hand', !/pinned/i.test(read('functions/api/lib/publicprofile.ts')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.error('\nFAILED:\n - ' + failed.join('\n - ')); process.exit(1); }
