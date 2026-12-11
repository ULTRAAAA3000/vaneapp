#!/usr/bin/env node
/** Analytics for team members (read-only, owner's channels, by role).   npm run test:unit */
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
  `export * as setApi from '${root}/functions/api/cowork/settings.ts';`,
  `export * as ovApi from '${root}/functions/api/analytics/overview.ts';`,
  `export * as postApi from '${root}/functions/api/analytics/post.ts';`,
  `export * as insApi from '${root}/functions/api/analytics/insights.ts';`,
  `export * as comApi from '${root}/functions/api/cowork/comments.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wsApi, invApi, itemApi, setApi, ovApi, postApi, insApi, comApi, session, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const CH = '11111111-1111-4111-8111-111111111111';
async function world() {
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
  const env = { ENCRYPTION_KEY: 'k'.repeat(40), JWT_SECRET: 'j'.repeat(40), DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } } };
  const cookie = {};
  for (let i = 1; i <= 5; i++) {
    db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`u${i}`, `user${i}@example.com`);
    db.prepare("INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider) VALUES (?, 'cowork', 'active', ?, 'manual')").run(`u${i}`, Math.floor(Date.now() / 1000) + 30 * 86400);   // creating a workspace needs the Cowork plan (scripts/cowork-launch-unit.mjs covers that)
    cookie[`u${i}`] = `vane_session=${await session.createSession(env, new Request('https://vaneapp.dev/'), `u${i}`)}`;
  }
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'telegram', '@owner_chan', 'x')").run(CH);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('22222222-2222-4222-8222-222222222222', 'u5', 'telegram', '@stranger', 'secret-token')").run();
  const call = async (fn, who, path, method = 'GET', body) => {
    const r = await fn({ request: new Request(`https://vaneapp.dev${path}`, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env });
    let b = null; try { b = await r.json(); } catch { /* */ }
    return { status: r.status, body: b };
  };
  await call(wsApi.onRequestPost, 'u1', '/api/cowork/workspace', 'POST', { name: 'Agency' });
  for (const [u, role] of [['u2', 'editor'], ['u3', 'viewer'], ['u4', 'editor']]) {
    const r = await call(invApi.onRequestPost, 'u1', '/api/cowork/invites', 'POST', { email: `user${u.slice(1)}@example.com`, role });
    await call(invApi.onRequestPost, u, '/api/cowork/invites', 'POST', { accept: r.body.link.split('/').pop() });
  }
  return { db, env, call };
}
const soon = () => Math.floor(Date.now() / 1000) + 3 * 86400;
const draft = (extra = {}) => ({ content: 'Autumn menu is live', channelIds: [CH], scheduledAt: soon(), ...extra });




const CH2 = '33333333-3333-4333-8333-333333333333';
console.log('\nTeam analytics');
{
  const { db, call } = await world();
  const now = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'u1', 'bluesky', 'second.bsky', 'x')").run(CH2);
  const seed = (id, ch) => db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES (?, ?, 'u1', ?, 'hello', ?, 'sent', ?)").run(id, id, ch, now - 3600, now - 3600);
  const P1 = '71111111-1111-4111-8111-111111111111', P2 = '72222222-2222-4222-8222-222222222222';
  seed(P1, CH); seed(P2, CH2);
  db.prepare("UPDATE workspace_members SET channel_ids = ? WHERE user_id = 'u2'").run(JSON.stringify([CH]));
  const ov = (who, q = '') => call(ovApi.onRequestGet, who, `/api/analytics/overview?channels=all${q}`);
  const names = (r) => (r.body.channels || []).map((c) => c.name).sort().join(',');
  check('without ?workspace=1 an editor sees only their own (empty) analytics', names(await ov('u2')) === '');
  check('the owner sees both channels', names(await ov('u1', '&workspace=1')) === '@owner_chan,second.bsky');
  check('a restricted editor sees only their channel, through the owner', names(await ov('u2', '&workspace=1')) === '@owner_chan');
  check('and only its posts', (await ov('u2', '&workspace=1')).body.posts.every((p) => p.channel_id === CH || p.channel === '@owner_chan'));
  check('an unrestricted editor sees both', names(await ov('u4', '&workspace=1')) === '@owner_chan,second.bsky');
  check('a viewer is refused until the owner allows it (403)', (await ov('u3', '&workspace=1')).status === 403);
  check('a stranger has no workspace (404)', (await ov('u5', '&workspace=1')).status === 404);
  check('only the owner can switch viewers on (403 for an editor)', (await call(setApi.onRequestPatch, 'u2', '/api/cowork/settings', 'PATCH', { analyticsViewers: true })).status === 403);
  check('the owner switches viewers on', (await call(setApi.onRequestPatch, 'u1', '/api/cowork/settings', 'PATCH', { analyticsViewers: true })).status === 200 && (await call(setApi.onRequestGet, 'u3', '/api/cowork/settings')).body.analyticsViewers === true);
  check('then a viewer can read, but with the same channel rule', (await ov('u3', '&workspace=1')).status === 200 && names(await ov('u3', '&workspace=1')) === '@owner_chan,second.bsky');
  check('a non-boolean setting is refused', (await call(setApi.onRequestPatch, 'u1', '/api/cowork/settings', 'PATCH', { analyticsViewers: 'yes' })).status === 400);
  check('the workspace tells each member whether Analytics is open to them', (await call(wsApi.onRequestGet, 'u3', '/api/cowork/workspace')).body.analytics === true);
  await call(setApi.onRequestPatch, 'u1', '/api/cowork/settings', 'PATCH', { analyticsViewers: false });
  check('and closes again', (await call(wsApi.onRequestGet, 'u3', '/api/cowork/workspace')).body.analytics === false && (await call(wsApi.onRequestGet, 'u2', '/api/cowork/workspace')).body.analytics === true);
  // Pro features follow the owner
  const ins = (who) => call(insApi.onRequestGet, who, '/api/analytics/insights?workspace=1&channels=all');
  check('Pro views are refused while the owner has no Pro (402), for the team too', (await ins('u2')).status === 402);
  db.prepare("INSERT INTO analytics_subscriptions (user_id, status, current_period_end) VALUES ('u1', 'active', ?)").run(now + 86400 * 30);
  check('once the owner has Pro, the editor gets them', (await ins('u2')).status === 200);
  const grow = (who, id) => call(postApi.onRequestGet, who, `/api/analytics/post?workspace=1&id=${id}`);
  check('a post on a channel outside the editor\'s list is not there for them (404)', (await grow('u2', P2)).status === 404 && (await grow('u2', P1)).status === 200);
  check('the owner reads both', (await grow('u1', P2)).status === 200);
}

console.log('\nThe pages');
{
  const read = (f) => readFileSync(f, 'utf8');
  const an = read('public/assets/analytics.js'), ws = read('public/assets/workspace.js');
  check('Analytics shows a way back to the workspace', /from=workspace/.test(an) && /backWs/.test(read('public/analytics.html')));
  check('a team member asks for the owner\'s numbers explicitly and cannot export or open activity', /team=1/.test(an) && /workspace=1/.test(an) && /!TEAM/.test(an) && /'activity', 'bot', 'plans'/.test(an));
  check('the workspace links straight to Analytics, only when it is open to the member', /S\.analytics \?/.test(ws) && /from=workspace/.test(ws) && /team=1/.test(ws));
  check('the owner has the switch for viewers', /tViewers/.test(read('public/assets/workspace-team.js')) && /\/api\/cowork\/settings/.test(read('public/assets/workspace-team.js')));
  check('the analytics host and the workspace host both allow the calls they need', /WORKSPACE_API = \[[^\]]*'\/api\/analytics\/'/.test(read('functions/_middleware.ts')) && /ANALYTICS_API = \[[^\]]*'\/api\/analytics\/'/.test(read('functions/_middleware.ts')));
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
