const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const seen = [];
let answer = () => ({ status: 200, body: {} });
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, idem: req.headers['idempotency-key'], body: raw ? JSON.parse(raw) : null });
    const { status, body } = answer(req);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
});

let tester;
let appDef;
test.before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.VANE_API_BASE = `http://127.0.0.1:${server.address().port}/api/v1`;
  const zapier = require('zapier-platform-core');
  zapier.tools.env.inject();
  appDef = require('../index');
  tester = zapier.createAppTester(appDef);
});
test.after(() => server.close());

const auth = { api_key: 'cpost_test_' + 'A'.repeat(24) };
const bundle = (inputData = {}) => ({ authData: auth, inputData });

test('auth test calls /me with the bearer key', async () => {
  answer = () => ({ status: 200, body: { ok: true, key: { name: 'Zap', scope: 'post', mode: 'test' }, plan: 'free', apiAccess: true } });
  const r = await tester(appDef.authentication.test, bundle());
  assert.equal((r.data || r).plan, 'free');
  assert.equal(seen.at(-1).url, '/api/v1/me');
  assert.equal(seen.at(-1).auth, `Bearer ${auth.api_key}`);
});

test('bad key asks to reconnect', async () => {
  answer = () => ({ status: 401, body: { ok: false, code: 'invalid_api_key', error: 'Invalid API key.' } });
  await assert.rejects(tester(appDef.authentication.test, bundle()), /rejected the API key/);
});

test('channels dropdown: active channels only, labelled with the network', async () => {
  answer = () => ({ status: 200, body: { ok: true, channels: [{ id: 'a', platform: 'telegram', name: 'T', isActive: true }, { id: 'b', platform: 'x', name: 'X', isActive: false }] } });
  const r = await tester(appDef.triggers.channels.operation.perform, bundle());
  assert.deepEqual(r, [{ id: 'a', name: 'T (telegram)' }]);
});

test('hook triggers subscribe with Zapier\'s url and only their event', async () => {
  answer = () => ({ status: 201, body: { ok: true, webhook: { id: 'w1' }, secret: 'whsec_x' } });
  const sub = await tester(appDef.triggers.new_published_post.operation.performSubscribe, { ...bundle(), targetUrl: 'https://hooks.zapier.com/hooks/standard/1/abc/' });
  assert.deepEqual(sub, { id: 'w1' });
  assert.equal(seen.at(-1).method, 'POST');
  assert.equal(seen.at(-1).url, '/api/v1/webhooks');
  assert.deepEqual(seen.at(-1).body, { url: 'https://hooks.zapier.com/hooks/standard/1/abc/', events: ['post.published'] });
  await tester(appDef.triggers.post_failed.operation.performSubscribe, { ...bundle(), targetUrl: 'https://hooks.zapier.com/x/' });
  assert.deepEqual(seen.at(-1).body.events, ['post.failed']);
});

test('unsubscribe deletes the stored webhook, and a 404 is fine', async () => {
  answer = () => ({ status: 200, body: { ok: true } });
  await tester(appDef.triggers.new_published_post.operation.performUnsubscribe, { ...bundle(), subscribeData: { id: 'w1' } });
  assert.equal(seen.at(-1).method, 'DELETE');
  assert.equal(seen.at(-1).url, '/api/v1/webhooks/w1');
  answer = () => ({ status: 404, body: { ok: false, error: 'Webhook not found' } });
  await tester(appDef.triggers.new_published_post.operation.performUnsubscribe, { ...bundle(), subscribeData: { id: 'w1' } });
  answer = () => ({ status: 500, body: { ok: false, error: 'boom' } });
  await assert.rejects(tester(appDef.triggers.new_published_post.operation.performUnsubscribe, { ...bundle(), subscribeData: { id: 'w1' } }), /\[500\]/);
});

test('hook perform returns the post from the event body, with ISO dates', async () => {
  const post = { id: 'p1', groupId: 'g1', channelId: 'c1', channelName: 'My channel', platform: 'telegram', content: 'Hi', mediaUrl: null, status: 'sent', scheduledAt: 1790000000, sentAt: 1790000010, attempts: 1, error: null, url: 'https://t.me/x/1' };
  const r = await tester(appDef.triggers.new_published_post.operation.perform, { ...bundle(), cleanedRequest: { id: 'd', type: 'post.published', data: { post } } });
  assert.equal(r.length, 1);
  assert.equal(r[0].scheduledAt, '2026-09-21T14:13:20.000Z');
  assert.equal(r[0].sentAt, '2026-09-21T14:13:30.000Z');
  assert.equal(r[0].id, 'p1');
  assert.deepEqual(await tester(appDef.triggers.post_failed.operation.perform, { ...bundle(), cleanedRequest: {} }), []);
});

test('the hook payload and the history list give a Zap the very same fields (the sample, the live event and the test step must match)', async () => {
  const post = { id: 'p1', groupId: 'g1', channelId: 'c1', channelName: 'My channel', platform: 'telegram', content: 'Hi', status: 'sent', scheduledAt: 1790000000, sentAt: 1790000010, attempts: 1, error: null, url: null };
  answer = () => ({ status: 200, body: { ok: true, posts: [post] } });
  const fromList = (await tester(appDef.triggers.new_published_post.operation.performList, bundle()))[0];
  const fromHook = (await tester(appDef.triggers.new_published_post.operation.perform, { ...bundle(), cleanedRequest: { data: { post } } }))[0];
  assert.deepEqual(Object.keys(fromList), Object.keys(fromHook));
  assert.deepEqual(Object.keys(fromList).sort(), Object.keys(appDef.triggers.new_published_post.operation.sample).sort());
  assert.deepEqual(Object.keys(fromList).sort(), Object.keys(appDef.triggers.post_failed.operation.sample).sort());
  for (const k of ['scheduledAt', 'sentAt']) assert.match(String(appDef.triggers.new_published_post.operation.sample[k]), /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
});

test('Zapier copy follows the publishing rules: Triggers when / starts with a verb, no product name, title-case names', () => {
  for (const t of ['new_published_post', 'post_failed']) {
    const d = appDef.triggers[t].display;
    assert.match(d.description, /^Triggers when .+\.$/);
    assert.doesNotMatch(d.description, /Vane|Zapier/);
    assert.match(d.label, /^([A-Z][a-z]*)( [A-Z][a-z]*)*$/);
  }
  const c = appDef.creates.create_post.display;
  assert.match(c.description, /^[A-Z][a-z]+s .+\.$/);
  assert.doesNotMatch(c.description, /Vane|Zapier/);
  for (const f of appDef.creates.create_post.operation.inputFields) assert.doesNotMatch(f.label, /\bID\b/, 'users never type an id');
});

test('hook performList (samples while building a Zap) reads history, sent / failed only', async () => {
  answer = () => ({ status: 200, body: { ok: true, posts: [{ id: '1', status: 'sent' }, { id: '2', status: 'failed' }, { id: '3', status: 'cancelled' }] } });
  assert.deepEqual((await tester(appDef.triggers.new_published_post.operation.performList, bundle())).map((p) => p.id), ['1']);
  assert.equal(seen.at(-1).url, '/api/v1/posts?view=history');
  assert.deepEqual((await tester(appDef.triggers.post_failed.operation.performList, bundle())).map((p) => p.id), ['2']);
});

test('create post: body, one channel as a string, UTC time without zone, idempotency key', async () => {
  answer = () => ({ status: 201, body: { ok: true, groupId: 'g1', scheduledAt: 1790000000, posts: [{ id: 'p', channelId: 'a', status: 'scheduled' }] } });
  const r = await tester(appDef.creates.create_post.operation.perform, bundle({ content: 'Hi', channelIds: 'a', scheduledAt: '2026-10-20T09:00:00', mediaUrl: 'https://x.y/i.jpg' }));
  const s = seen.at(-1);
  assert.equal(s.method, 'POST');
  assert.deepEqual(s.body, { content: 'Hi', channelIds: ['a'], scheduledAt: '2026-10-20T09:00:00.000Z', mediaUrl: 'https://x.y/i.jpg' });
  assert.match(s.idem, /^zap-[0-9a-f]{40}$/);
  assert.equal(r.groupId, 'g1');
  assert.equal(r.channels, 1);
});

test('create post: same input gives the same idempotency key; no time means no key and a time about a minute ahead', async () => {
  const input = { content: 'Hi', channelIds: ['a'], scheduledAt: '2026-10-20T09:00:00Z' };
  await tester(appDef.creates.create_post.operation.perform, bundle(input));
  const k1 = seen.at(-1).idem;
  await tester(appDef.creates.create_post.operation.perform, bundle(input));
  assert.equal(seen.at(-1).idem, k1);
  await tester(appDef.creates.create_post.operation.perform, bundle({ content: 'Hi', channelIds: ['a'] }));
  const s = seen.at(-1);
  assert.equal(s.idem, undefined);
  const ahead = new Date(s.body.scheduledAt).getTime() - Date.now();
  assert.ok(ahead > 30_000 && ahead < 90_000, String(ahead));
});

test('API errors keep Vane\'s message and code', async () => {
  answer = () => ({ status: 402, body: { ok: false, code: 'quota_exceeded', error: 'You have used all posts.' } });
  await assert.rejects(tester(appDef.creates.create_post.operation.perform, bundle({ content: 'Hi', channelIds: ['a'] })), /\[402\] You have used all posts\. \(quota_exceeded\)/);
});

test('the action points its Channels field at the hidden trigger', () => {
  const f = appDef.creates.create_post.operation.inputFields.find((x) => x.key === 'channelIds');
  assert.equal(f.dynamic, 'channels.id.name');
  assert.ok(appDef.triggers.channels.display.hidden);
});

test('time: typed formats are read in the chosen time zone', () => {
  const { resolveTime, parseTime } = require('../lib');
  assert.equal(resolveTime({ when: 'custom', scheduledAt: '2026-11-05 17:30', timezone: 'Europe/Kyiv' }), '2026-11-05T15:30:00.000Z');
  assert.equal(resolveTime({ when: 'custom', scheduledAt: '05.11.2026 17:30', timezone: 'Europe/Kyiv' }), '2026-11-05T15:30:00.000Z');
  assert.equal(resolveTime({ when: 'custom', scheduledAt: '2026-07-05T17:30:00', timezone: 'Europe/Kyiv' }), '2026-07-05T14:30:00.000Z');
  assert.equal(resolveTime({ when: 'custom', scheduledAt: '2026-11-05T17:30:00+01:00', timezone: 'Europe/Kyiv' }), '2026-11-05T16:30:00.000Z');
  assert.equal(parseTime('1790000000').toISOString(), '2026-09-21T14:13:20.000Z');
  assert.equal(parseTime('5pm tomorrow'), null);
});

test('time: choices are exact and bad input fails with a clear message', () => {
  const { resolveTime } = require('../lib');
  const now = Date.parse('2026-11-02T22:30:00Z');
  assert.equal(resolveTime({ when: 'now' }, now), '2026-11-02T22:31:00.000Z');
  assert.equal(resolveTime({ when: 'in_1h' }, now), '2026-11-02T23:30:00.000Z');
  assert.equal(resolveTime({ when: 'tomorrow_9', timezone: 'Europe/Kyiv' }, now), '2026-11-04T07:00:00.000Z');
  assert.equal(resolveTime({ when: 'tomorrow_9', timezone: 'UTC' }, now), '2026-11-03T09:00:00.000Z');
  assert.throws(() => resolveTime({ when: 'custom' }), /Custom date and time/);
  assert.throws(() => resolveTime({ when: 'custom', scheduledAt: 'soon' }), /Could not read the time "soon"/);
  assert.throws(() => resolveTime({ when: 'now', timezone: 'Mars/Base' }), /Unknown time zone/);
});
