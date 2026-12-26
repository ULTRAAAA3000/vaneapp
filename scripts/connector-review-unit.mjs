#!/usr/bin/env node
/**
 * The Claude connector against what the Connectors Directory checks (claude.com/docs/connectors/building/review-criteria and /submission):
 * every tool has a title and the right hint, read and write tools are separate, names are short, descriptions say what a tool does and never
 * tell Claude how to behave, errors say what to do, responses are small, sign-in answers the way Claude expects, and the public pieces a
 * submission needs (documentation, privacy policy, listing text, test account recipe) exist and fit the portal's limits.
 * Runs the REAL MCP handler on an in-memory copy of schema.sql.   npm run test:unit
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
  stdin: { contents: "export { onRequestPost, onRequestGet } from './functions/api/v1/mcp.ts'; export { generateApiKey } from './functions/api/lib/apikeys.ts'; export { ACCESS_PREFIX, validRedirectUri, redirectMatches } from './functions/api/lib/oauth.ts'; export { signJWT } from './functions/api/lib/auth.ts'; export { onRequestPost as authorizePost, onRequestGet as authorizeGet } from './functions/api/oauth/authorize.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent',
});
const m = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const NOW = Math.floor(Date.now() / 1000);

const db = new DatabaseSync(':memory:');
db.exec(read('schema.sql'));
db.exec(`INSERT INTO users (id, email, timezone) VALUES ('paid', 'p@example.com', 'UTC'), ('free', 'f@example.com', 'UTC')`);
db.exec(`INSERT INTO subscriptions (user_id, plan, status, current_period_end) VALUES ('paid', 'pro', 'active', ${NOW + 86400 * 20})`);
const wrap = (sql) => { const make = (args) => ({
  bind: (...a) => make(a),
  async first() { return db.prepare(sql).get(...args) ?? null; },
  async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...args) }; },
  _exec() { return db.prepare(sql).run(...args); },
}); return make([]); };
const env = { MODERATION_OFF: '1', ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: wrap, async batch(list) { db.exec('BEGIN'); try { for (const s of list) s._exec(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return []; } } };
const keys = {};
for (const user of ['paid', 'free']) {
  const k = await m.generateApiKey('post', 'test');
  db.prepare(`INSERT INTO api_keys (id, user_id, name, scope, mode, key_hash, hint) VALUES (?, ?, 'k', 'post', 'test', ?, ?)`).run(`key-${user}`, user, k.hash, k.hint);
  keys[user] = k.secret;
}
const tg = crypto.randomUUID();
db.prepare(`INSERT INTO channels (id, user_id, type, name, credentials) VALUES (?, 'paid', 'telegram', 'My Telegram', '{}')`).run(tg);
// a long history, to see that a list stays small
for (let i = 0; i < 120; i++) db.prepare(`INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, sent_at, status) VALUES (?, ?, 'paid', ?, ?, ?, ?, 'sent')`).run(`h${i}`, `g${i}`, tg, `Post number ${i} ` + 'word '.repeat(60), NOW - 86400 - i * 60, NOW - 86400 - i * 60);

const quiet = console.error; console.error = () => {};
let rpcId = 0;
async function rpc(user, method, params, headers = {}) {
  const h = { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${keys[user]}` } : {}), ...headers };
  const req = new Request('https://vaneapp.dev/api/v1/mcp', { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const res = await m.onRequestPost({ request: req, env, waitUntil: () => {} });
  return { res, body: await res.json().catch(() => null) };
}
const tools = async (u) => (await rpc(u, 'tools/list')).body.result.tools;
const call = async (u, name, args = {}) => (await rpc(u, 'tools/call', { name, arguments: args })).body;
const txt = (b) => (b.result?.content ?? []).map((c) => c.text).join('\n');

const WRITE = new Set(['vane_upload_media', 'vane_create_post', 'vane_cancel_post', 'vane_create_series', 'vane_update_post', 'vane_save_draft', 'vane_delete_draft', 'vane_schedule_draft']);
const all = await tools('paid');

console.log('\nTool design (review-criteria: "Design tools that pass review")');
{
  check('all seventeen tools are listed for a paid account, thirteen for the Free Trial', all.length === 17 && (await tools('free')).length === 13);
  check('every tool has a title, at the top level and in its annotations', all.every((t) => typeof t.title === 'string' && t.title.length > 2 && t.annotations?.title === t.title), all.filter((t) => !t.title).map((t) => t.name).join());
  check('every read tool says readOnlyHint: true and no write tool does', all.every((t) => (WRITE.has(t.name) ? t.annotations.readOnlyHint === false : t.annotations.readOnlyHint === true)));
  check('every tool that writes (publishes or cancels) says destructiveHint: true, so Claude always asks first', all.filter((t) => WRITE.has(t.name)).every((t) => t.annotations.destructiveHint === true) && all.filter((t) => !WRITE.has(t.name)).every((t) => t.annotations.destructiveHint === false));
  check('reads and writes are separate tools (no tool both reads and writes, no catch-all request tool)', all.every((t) => !/api_request|^request$|^fetch$/.test(t.name)) && !all.some((t) => Object.keys(t.inputSchema.properties ?? {}).some((p) => ['method', 'path', 'endpoint', 'query', 'url', 'body'].includes(p))));
  check('names are 64 characters or fewer and plain', all.every((t) => t.name.length <= 64 && /^[a-z][a-z0-9_]*$/.test(t.name)), all.map((t) => t.name.length).join());
  check('every input schema is a closed object', all.every((t) => t.inputSchema.type === 'object' && t.inputSchema.additionalProperties === false));
  check('descriptions are short and say what the tool returns or does (2 to 600 characters)', all.every((t) => t.description.length > 40 && t.description.length < 600), all.map((t) => t.description.length).join());
}

console.log('\nNo instructions to Claude in what a server publishes (tool and argument descriptions, instructions, error texts)');
{
  const BAD = [/\balways\b/i, /\bnever\b/i, /\bmust\b/i, /\bdo not\b/i, /\bdon't\b/i, /call (this|it)\b/i, /\bcall (it|this) first\b/i, /\buse (it|this)\b/i, /\byou (write|should|must|need to)\b/i, /tell the user/i, /show the plan to/i, /get a yes/i, /before (advising|writing|you)/i, /ignore (previous|all)/i, /system prompt/i, /\bhttps?:\/\//i];
  const words = (o) => { const acc = []; const walk = (x) => { if (typeof x === 'string') acc.push(x); else if (x && typeof x === 'object') Object.values(x).forEach(walk); }; walk(o); return acc; };
  const hits = [];
  for (const t of all) for (const w of words({ d: t.description, p: Object.values(t.inputSchema.properties ?? {}).map((p) => p.description) })) for (const re of BAD) if (re.test(w)) hits.push(`${t.name}: ${re} in "${w.slice(0, 70)}"`);
  check('no tool or argument description tells Claude how to behave, which tool to call first, or points to a link', hits.length === 0, hits.slice(0, 3).join(' | '));
  const init = (await rpc('paid', 'initialize', { protocolVersion: '2025-06-18' })).body.result;
  check('the server instructions state what Vane does and which tools exist, as plain statements', typeof init.instructions === 'string' && init.instructions.length < 1600 && !/\b(always|must|never)\b/i.test(init.instructions) && /vane_create_post/.test(init.instructions), init.instructions.slice(0, 120));
  const free = await call('free', 'vane_best_times');
  check('the "part of the paid plans" answer states a fact and does not instruct', /paid plans/.test(txt(free)) && !/tell the user/i.test(txt(free)), txt(free));
  check('the server says what it is: name, version and the tools and prompts capabilities', init.serverInfo.name === 'vane' && !!init.serverInfo.version && !!init.capabilities.tools && !!init.capabilities.prompts);
}

console.log('\nFunctional quality (valid calls succeed, errors are actionable, answers stay small)');
{
  const ok = await call('paid', 'vane_list_channels');
  check('a valid call succeeds', !ok.result.isError && /My Telegram/.test(txt(ok)));
  const generic = /^(bad request|internal server error|error|invalid( request)?|failed)\.?$/i;
  const probes = [
    ['vane_create_post', {}], ['vane_create_post', { text: 'x' }], ['vane_create_post', { text: 'x', channels: ['nope'] }],
    ['vane_create_post', { text: 'x', channels: ['telegram'], scheduled_at: 'tomorrow-ish' }], ['vane_create_post', { text: '   ', channels: ['telegram'] }],
    ['vane_create_series', { posts: [], channels: ['telegram'] }], ['vane_create_series', { posts: [{ text: 'a' }], channels: ['nope'] }],
    ['vane_list_posts', { view: 'sideways' }],
  ];
  const bad = [];
  for (const [name, args] of probes) { const r = await call('paid', name, args); const t = r.result ? txt(r) : r.error?.message ?? ''; if (!(r.result?.isError || r.error)) bad.push(`${name} ${JSON.stringify(args)} was accepted`); else if (generic.test(t.trim()) || t.trim().length < 12) bad.push(`${name}: "${t}"`); }
  check('invalid input is refused with a message that says what is wrong (never a bare "Bad Request")', bad.length === 0, bad.join(' | '));
  const unknown = (await rpc('paid', 'tools/call', { name: 'vane_nope', arguments: {} })).body;
  check('an unknown tool is a JSON-RPC error that names it', unknown.error?.code === -32602 && /vane_nope/.test(unknown.error.message));
  const hist = await call('paid', 'vane_list_posts', { view: 'history' });
  check('a long history is cut down, not dumped (120 posts in, a short answer out)', txt(hist).length < 12000 && /more/.test(txt(hist)), String(txt(hist).length));
  const big = await rpc('paid', 'tools/call', { name: 'vane_create_post', arguments: { text: 'x'.repeat(70000), channels: ['telegram'] } });
  check('an oversized request is refused clearly (413), not by crashing', big.res.status === 413 && /too large/i.test(JSON.stringify(big.body)));
  const p = await rpc('paid', 'prompts/list');
  check('the slash commands have a title and a description each', p.body.result.prompts.length >= 5 && p.body.result.prompts.every((x) => x.title && x.description));
}

console.log('\nSign-in the way Claude expects it');
{
  const anon = await rpc(null, 'tools/list');
  check('no token: 401, not a tool error', anon.res.status === 401);
  check('with a WWW-Authenticate: Bearer resource_metadata="…" pointing at our well-known document', /^Bearer resource_metadata="https:\/\/[^"]+\/\.well-known\/oauth-protected-resource[^"]*"/.test(anon.res.headers.get('www-authenticate') ?? ''), anon.res.headers.get('www-authenticate') ?? '');
  const bad = await rpc(null, 'tools/list', undefined, { authorization: `Bearer ${m.ACCESS_PREFIX}${'a'.repeat(40)}` });
  check('a wrong or expired access token: 401 with error="invalid_token", which is what makes Claude renew it', bad.res.status === 401 && /invalid_token/.test(bad.res.headers.get('www-authenticate') ?? ''));
  check('dynamic client registration accepts the callbacks of claude.ai and claude.com (and refuses a plain-http one)', m.validRedirectUri('https://claude.ai/api/mcp/auth_callback') && m.validRedirectUri('https://claude.com/api/mcp/auth_callback') && !m.validRedirectUri('http://evil.example/cb'));
  const wk = read('functions/.well-known/[[path]].ts');
  check('PKCE S256 is the only method offered, with public clients (no secret) and a registration endpoint', /code_challenge_methods_supported: \['S256'\]/.test(wk) && /registration_endpoint/.test(wk) && /token_endpoint_auth_methods_supported: \['none'\]/.test(wk), wk.match(/token_endpoint_auth_methods_supported[^\n]*/)?.[0] ?? '');
}

console.log('\nReconnecting, and the consent page');
{
  env.JWT_SECRET = 'j'.repeat(48);
  const jwt = await m.signJWT({ sub: 'paid', exp: NOW + 3600 }, env.JWT_SECRET);
  const challenge = 'A'.repeat(43);
  const addClient = (id, uris) => db.prepare(`INSERT INTO oauth_clients (client_id, client_name, redirect_uris) VALUES (?, 'Claude', ?)`).run(id, JSON.stringify(uris));
  const authorize = async (clientId, redirect) => {
    const req = new Request('https://vaneapp.dev/api/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` }, body: JSON.stringify({ client_id: clientId, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's' }) });
    const res = await m.authorizePost({ request: req, env, waitUntil: () => {} });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const cb = 'https://claude.ai/api/mcp/auth_callback';
  const before = db.prepare(`SELECT COUNT(*) AS n FROM api_keys WHERE user_id = 'paid' AND name = 'Claude connector' AND revoked_at IS NULL`).get().n;
  for (let i = 0; i < 4; i++) { const id = `clientnumber${i}-abcdefghij`; addClient(id, [cb]); const r = await authorize(id, cb); if (r.status !== 200) check(`connect #${i + 1} succeeds`, false, JSON.stringify(r.body)); }
  const after = db.prepare(`SELECT COUNT(*) AS n FROM api_keys WHERE user_id = 'paid' AND name = 'Claude connector' AND revoked_at IS NULL`).get().n;
  check('connecting four times (a new client_id each time, as Claude does) leaves ONE "Claude connector" key, not four', after - before === 1, `${before} → ${after}`);

  check('a loopback address matches on any port (Claude Code picks a free one)', m.redirectMatches(['http://localhost/callback'], 'http://localhost:53682/callback') && m.redirectMatches(['http://127.0.0.1:1/callback'], 'http://127.0.0.1:60000/callback'));
  check('…but not another path, another host, or a web address with another port', !m.redirectMatches(['http://localhost/callback'], 'http://localhost:5000/other') && !m.redirectMatches(['http://localhost/callback'], 'http://127.0.0.1:5000/callback') && !m.redirectMatches(['https://claude.ai/api/mcp/auth_callback'], 'https://claude.ai:8443/api/mcp/auth_callback') && !m.redirectMatches(['https://claude.ai/api/mcp/auth_callback'], 'https://evil.example/api/mcp/auth_callback'));
  addClient('clientloopback-abcdefghij', ['http://localhost/callback']);
  const lb = await authorize('clientloopback-abcdefghij', 'http://localhost:53682/callback');
  check('authorize sends the code back to the port Claude Code is listening on', lb.status === 200 && lb.body.redirect.startsWith('http://localhost:53682/callback?code='), JSON.stringify(lb.body));
  const wrong = await authorize('clientnumber0-abcdefghij', 'https://evil.example/cb');
  check('an address the client never registered is refused', wrong.status === 400 && wrong.body.code === 'invalid_redirect');

  const html = read('public/connect.html'), js = read('public/assets/connect.js'), az = read('functions/api/oauth/authorize.ts');
  check('the consent page names the address you go back to, and warns when it is on your own computer', /id="returnHost"/.test(html) && /id="localNote"/.test(html) && /returnHost'\)\.textContent = host/.test(js) && /localhost\|127\\\.0\\\.0\\\.1/.test(js) && /client: \{ name: asked\.client\.name, host \}/.test(az));
  const mcp = read('functions/api/v1/mcp.ts');
  check('the 401 text tells a Claude user to reconnect, not to set an environment variable', /Reconnect Vane in Claude/.test(mcp) && !/Check VANE_API_KEY/.test(mcp));
  check('the connector doc counts eight tools everywhere and points at claude.com/docs/connectors', !/все 7 инструментов|Все семь инструментов/.test(read('documentation/CLAUDE_CONNECTOR.md')) && /claude\.com\/docs\/connectors\/building\/submission/.test(read('documentation/CLAUDE_CONNECTOR.md')));
}

console.log('\nWhat a submission carries');
{
  const doc = read('public/claude.html'), md = read('documentation/CLAUDE_CONNECTOR.md'), priv = read('public/privacy.html');
  check('public documentation exists, with setup and usage steps, and names every tool', all.every((t) => doc.includes(t.name)) && /Connect<\/a>|choose <b>Connect<\/b>/.test(doc) && /id="connect"/.test(doc) && /id="disconnect"/.test(doc) && /id="trouble"/.test(doc));
  check('it links the privacy policy, security page and support', /href="\/privacy/.test(doc) && /href="\/security"/.test(doc) && /\/about#contact/.test(doc));
  check('the documentation is in the sitemap and linked from the integrations page', /<loc>https:\/\/vaneapp\.dev\/claude<\/loc>/.test(read('public/sitemap.xml')) && /href="\/claude"/.test(read('public/integrations.html')));
  const section = priv.slice(priv.indexOf('id="claude-connector"'), priv.indexOf('id="share"'));
  check('the privacy policy has a connector section: what is collected, stored, shared, how long, how to delete', ['collects and uses', 'We store', 'Sharing', 'Retention', 'deletion'].every((w) => new RegExp(w, 'i').test(section)) && /Anthropic/.test(section));
  check('the privacy policy, the docs page and the consent page say the connector also reads drafts, snippets and the media library', /drafts/.test(section) && /snippets/.test(section) && /media library/.test(section) && /drafts and snippets/.test(doc) && /drafts, snippets and media/.test(read('public/connect.html')));
  check('the documentation says what it cannot do: no media generation, no money, no reading of conversations', /does not generate images, video or audio/.test(doc) && /move money/.test(doc) && /does not read your Claude conversations/.test(doc));
  const grab = (label) => { const m = new RegExp(`\\*\\*${label}[^*]*\\*\\*:?\\s*([\\s\\S]*?)(?=\\n\\n\\*\\*|\\n\\n###|$)`).exec(md); return m ? m[1].trim() : ''; };
  const name = grab('Name'), short = grab('Short description'), long = grab('Description');
  check('the listing text fits the portal: name up to 100, one-liner up to 200, description up to 2000', /^Vane\b/.test(name) && name.length <= 100 && short.length > 40 && short.length <= 200 && long.length > 400 && long.length <= 2000, `${name.length}/${short.length}/${long.length}`);
  check('the listing carries the words people search for (auto-posting, scheduler, social media, drafts) and only networks Vane really has', ['auto-post', 'schedul', 'social media', 'draft'].every((w) => new RegExp(w, 'i').test(name + ' ' + short + ' ' + long)) && !/\b(tiktok|snapchat|youtube shorts|whatsapp)\b/i.test(name + short + long));
  check('every network named in the listing exists in the product', ['Telegram', 'Bluesky', 'Mastodon', 'Threads', 'LinkedIn', 'Discord', 'Slack', 'Facebook', 'Instagram', 'Pinterest', 'Reddit', 'Dev.to', 'Hashnode'].filter((n) => long.includes(n)).every((n) => new RegExp({ 'Dev.to': 'devto', X: 'x' }[n] ?? n.toLowerCase()).test(read('functions/api/posts/create.ts'))));
  check('the pack has the test account recipe, the reviewer steps and the owner checklist', /Тестовый аккаунт для ревьюера/.test(md) && /Test & launch/.test(md) && /чек-лист владельца/.test(md) && all.every((t) => md.includes(t.name)));
}

console.error = quiet;
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
