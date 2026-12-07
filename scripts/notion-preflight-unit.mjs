#!/usr/bin/env node
/**
 * Preflight for the Notion Marketplace review: the WHOLE connection of a Notion Custom Agent to Vane, step by step, on the REAL code and the
 * REAL schema.sql (in-memory SQLite), the way a reviewer from Notion will walk it:
 *   no token → 401 that points at the metadata → discovery documents → the agent registers itself (RFC 7591) → the person signs in and presses
 *   Allow → code + PKCE become an access token and a refresh token → the MCP tools work with it → the refresh token rotates → a leaked code or
 *   refresh token cuts the whole grant → deleting the key ends the access.
 * It also checks what the listing promises: every tool says whether it reads or writes, and the Notion connector gets its own key name.
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as wk from '${root}/functions/.well-known/[[path]].ts';`,
  `export * as reg from '${root}/functions/api/oauth/register.ts';`,
  `export * as authz from '${root}/functions/api/oauth/authorize.ts';`,
  `export * as tok from '${root}/functions/api/oauth/token.ts';`,
  `export * as mcp from '${root}/functions/api/v1/mcp.ts';`,
  `export * as session from '${root}/functions/api/lib/session.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { wk, reg, authz, tok, mcp, session } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const section = (t) => console.log(`\n${t}`);

// ───────────────────────── a database and a person ─────────────────────────
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync('schema.sql', 'utf8'));
const mk = (sql) => ({
  bind(...a) { const c = mk(sql); c.args = a; return c; },
  async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
  async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
  async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
  args: [],
});
const env = { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk, async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; } } };
db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('u1', 'reviewer@example.com');

const ORIGIN = 'https://vaneapp.dev';
const MCP = `${ORIGIN}/api/v1/mcp`;
const NOTION_CB = 'https://www.notion.so/mcp/oauth/callback';
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const verifier = b64u(randomBytes(32));
const challenge = b64u(createHash('sha256').update(verifier).digest());

async function call(handler, path, { method = 'GET', body, form, headers = {}, cookie = false } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.7', ...headers };
  if (cookie) { h.cookie = `vane_session=${await session.createSession(env, new Request(ORIGIN + '/'), 'u1')}`; h.origin = ORIGIN; h['sec-fetch-site'] = 'same-origin'; }
  let payload;
  if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await handler({ request: new Request(ORIGIN + path, { method, headers: h, body: payload }), env, params: {}, waitUntil() {} });
  let data = null; try { data = await res.clone().json(); } catch { /* not JSON */ }
  return { status: res.status, data, headers: res.headers };
}
const rpc = (token, method, params, id = 1) =>
  call(mcp.onRequestPost, '/api/v1/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id, method, params } });
const exchange = (code, v = verifier, clientId) =>
  call(tok.onRequestPost, '/api/oauth/token', { method: 'POST', form: { grant_type: 'authorization_code', code, code_verifier: v, client_id: clientId, redirect_uri: NOTION_CB } });
const authorizeBody = (clientId, state, ch = challenge) => ({ client_id: clientId, redirect_uri: NOTION_CB, response_type: 'code', code_challenge: ch, code_challenge_method: 'S256', state });
const codeOf = (redirect) => new URL(redirect).searchParams.get('code');

// ───────────────────────── 1. what the agent finds before it has a token ─────────────────────────
section('Discovery: no token, then the metadata');
const noToken = await call(mcp.onRequestPost, '/api/v1/mcp', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
const wa = noToken.headers.get('www-authenticate') ?? '';
check('the MCP endpoint without a token answers 401', noToken.status === 401);
check('and says where the metadata is (resource_metadata)', /^Bearer resource_metadata="https:\/\/vaneapp\.dev\/\.well-known\/oauth-protected-resource[^"]*"/.test(wa), wa);
const prm = await call(wk.onRequest, '/.well-known/oauth-protected-resource');
check('protected-resource metadata names the MCP server and its authorization server', prm.status === 200 && prm.data.resource === MCP && prm.data.authorization_servers?.[0] === ORIGIN, JSON.stringify(prm.data));
const prmPath = await call(wk.onRequest, '/.well-known/oauth-protected-resource/api/v1/mcp');
check('the path-suffixed form (RFC 9728) works too', prmPath.status === 200 && prmPath.data.resource === MCP);
const asm = await call(wk.onRequest, '/.well-known/oauth-authorization-server');
const m = asm.data ?? {};
check('authorization-server metadata: the three endpoints on this host', m.issuer === ORIGIN && m.authorization_endpoint === `${ORIGIN}/connect` && m.token_endpoint === `${ORIGIN}/api/oauth/token` && m.registration_endpoint === `${ORIGIN}/api/oauth/register`, JSON.stringify(m));
check('code flow with PKCE S256 only, public clients, refresh tokens', m.response_types_supported?.join() === 'code' && m.code_challenge_methods_supported?.join() === 'S256' && m.token_endpoint_auth_methods_supported?.includes('none') && m.grant_types_supported?.includes('refresh_token'));
check('the metadata can be read from the browser (CORS)', asm.headers.get('access-control-allow-origin') === '*');

// ───────────────────────── 2. the agent registers itself ─────────────────────────
section('Registration (RFC 7591)');
const badReg = await call(reg.onRequestPost, '/api/oauth/register', { method: 'POST', body: { client_name: 'Notion', redirect_uris: ['http://www.notion.so/cb'] } });
check('an http redirect address (not localhost) is refused', badReg.status === 400 && badReg.data.error === 'invalid_redirect_uri');
const secretReg = await call(reg.onRequestPost, '/api/oauth/register', { method: 'POST', body: { client_name: 'Notion', redirect_uris: [NOTION_CB], token_endpoint_auth_method: 'client_secret_basic' } });
check('a confidential client (with a secret) is refused with a clear error', secretReg.status === 400 && secretReg.data.error === 'invalid_client_metadata');
const registered = await call(reg.onRequestPost, '/api/oauth/register', { method: 'POST', body: { client_name: 'Notion', redirect_uris: [NOTION_CB], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' } });
const clientId = registered.data?.client_id;
check('Notion registers: 201 and a client_id', registered.status === 201 && /^vc_[a-f0-9]{32}$/.test(clientId ?? ''), JSON.stringify(registered.data));
check('the registration answer repeats its redirect address and says "public client"', registered.data.redirect_uris?.[0] === NOTION_CB && registered.data.token_endpoint_auth_method === 'none');

// ───────────────────────── 3. the person signs in and allows ─────────────────────────
section('Sign-in on /connect (the page calls these two endpoints)');
const q = new URLSearchParams({ client_id: clientId, redirect_uri: NOTION_CB, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'abc' });
const anon = await call(authz.onRequestGet, `/api/oauth/authorize?${q}`);
check('not signed in: 401 (the page then shows the sign-in form)', anon.status === 401);
const ask = await call(authz.onRequestGet, `/api/oauth/authorize?${q}`, { cookie: true });
check('signed in: the page learns who asks (Notion, from www.notion.so) and the key it will make', ask.status === 200 && ask.data.client.name === 'Notion' && ask.data.client.host === 'www.notion.so' && ask.data.keyName === 'Notion connector', JSON.stringify(ask.data));
const wrongRedirect = await call(authz.onRequestPost, '/api/oauth/authorize', { method: 'POST', cookie: true, body: { ...authorizeBody(clientId, 'x'), redirect_uri: 'https://evil.example/cb' } });
check('an address that was not registered is refused (no code is sent anywhere else)', wrongRedirect.status === 400 && /redirect/i.test(JSON.stringify(wrongRedirect.data)));
const plain = await call(authz.onRequestPost, '/api/oauth/authorize', { method: 'POST', cookie: true, body: { ...authorizeBody(clientId, 'x'), code_challenge_method: 'plain' } });
check('PKCE "plain" is refused', plain.status === 400);
const allowed = await call(authz.onRequestPost, '/api/oauth/authorize', { method: 'POST', cookie: true, body: authorizeBody(clientId, 'state-123') });
const redirect = allowed.data?.redirect ?? '';
check('Allow: the browser is sent back to Notion with a code and the same state', allowed.status === 200 && redirect.startsWith(NOTION_CB + '?') && new URL(redirect).searchParams.get('state') === 'state-123' && (codeOf(redirect) ?? '').length >= 20, JSON.stringify(allowed.data));
const key = db.prepare("SELECT name, integration, mode, scope FROM api_keys WHERE user_id = 'u1' AND revoked_at IS NULL").all();
check('one key "Notion connector" was made for it, counted as the Notion integration', key.length === 1 && key[0].name === 'Notion connector' && key[0].integration === 'notion' && key[0].scope === 'post', JSON.stringify(key));
check('the key is made in the mode the plan allows (live where the plan has the API, otherwise test, which posts nothing)', ['live', 'test'].includes(key[0]?.mode), key[0]?.mode);

// ───────────────────────── 4. the code becomes tokens ─────────────────────────
section('Token endpoint');
const code = codeOf(redirect);
const wrongVerifier = await exchange(code, b64u(randomBytes(32)), clientId);
check('a wrong PKCE verifier is refused', wrongVerifier.status === 400 && wrongVerifier.data.error === 'invalid_grant');
const first = await exchange(code, verifier, clientId);
const t1 = first.data ?? {};
check('the right verifier: Bearer access token (1 hour) and a refresh token', first.status === 200 && t1.token_type === 'Bearer' && t1.expires_in === 3600 && typeof t1.access_token === 'string' && typeof t1.refresh_token === 'string', JSON.stringify(first.data));
check('no caching of the token answer', first.headers.get('cache-control') === 'no-store');
check('only hashes of the tokens are stored', db.prepare('SELECT COUNT(*) AS n FROM oauth_tokens WHERE token_hash IN (?, ?)').get(t1.access_token, t1.refresh_token).n === 0 && db.prepare('SELECT COUNT(*) AS n FROM oauth_tokens').get().n === 2);

// ───────────────────────── 5. the tools, with that token ─────────────────────────
section('MCP with the access token');
const init = await rpc(t1.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Notion', version: '1' } });
check('initialize answers with the server name and says it has tools', init.status === 200 && init.data.result?.serverInfo?.name && init.data.result?.capabilities?.tools, JSON.stringify(init.data));
const list = await rpc(t1.access_token, 'tools/list', {}, 2);
const tools = list.data?.result?.tools ?? [];
check('tools/list returns the tools of the Free Trial', tools.length >= 3 && tools.some((t) => t.name === 'vane_list_channels') && tools.some((t) => t.name === 'vane_create_post'), tools.map((t) => t.name).join());
check('every tool has a title, a description and an input schema', tools.every((t) => t.title && t.description && t.inputSchema?.type === 'object'));
check('every tool says whether it only reads or also writes (readOnlyHint, destructiveHint)', tools.every((t) => typeof t.annotations?.readOnlyHint === 'boolean' && typeof t.annotations?.destructiveHint === 'boolean'));
check('the tools that change something are marked as writing and destructive (they publish to public pages, so the agent asks first); the others only read', tools.find((t) => t.name === 'vane_create_post')?.annotations.readOnlyHint === false && tools.every((t) => t.annotations.destructiveHint === !t.annotations.readOnlyHint));
const chans = await rpc(t1.access_token, 'tools/call', { name: 'vane_list_channels', arguments: {} }, 3);
check('a tool can be called: vane_list_channels works for this account', chans.status === 200 && !chans.data.error && !chans.data.result?.isError, JSON.stringify(chans.data).slice(0, 200));
const unknown = await rpc(t1.access_token, 'tools/call', { name: 'delete_everything', arguments: {} }, 4);
check('an unknown tool is a clear error, not a crash', unknown.status === 200 && unknown.data.error?.code === -32602);
const prompts = await rpc(t1.access_token, 'prompts/list', {}, 5);
check('prompts/list works (slash commands in clients that show them)', prompts.status === 200 && Array.isArray(prompts.data.result?.prompts));
const junk = await call(mcp.onRequestPost, '/api/v1/mcp', { method: 'POST', headers: { authorization: 'Bearer vane_at_notatoken' } });
check('a made-up access token is 401 invalid_token (so the agent signs in again)', junk.status === 401 && /invalid_token/.test(junk.headers.get('www-authenticate') ?? ''));

// ───────────────────────── 6. refresh, and what happens when something leaks ─────────────────────────
section('Refresh and leaks');
const refreshed = await call(tok.onRequestPost, '/api/oauth/token', { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: clientId } });
const t2 = refreshed.data ?? {};
check('the refresh token gives a new pair', refreshed.status === 200 && t2.access_token && t2.refresh_token && t2.access_token !== t1.access_token && t2.refresh_token !== t1.refresh_token, JSON.stringify(refreshed.data));
check('the new access token works', (await rpc(t2.access_token, 'tools/list', {}, 6)).status === 200);
const replay = await call(tok.onRequestPost, '/api/oauth/token', { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: clientId } });
check('the old refresh token used again is refused', replay.status === 400 && replay.data.error === 'invalid_grant');
check('and that cuts the whole grant: the newest access token stops working too', (await rpc(t2.access_token, 'tools/list', {}, 7)).status === 401);
const reusedCode = await exchange(code, verifier, clientId);
check('the same code cannot be used twice', reusedCode.status === 400 && reusedCode.data.error === 'invalid_grant');
const otherClient = await exchange(code, verifier, 'vc_' + '0'.repeat(32));
check('a code cannot be used with another client_id', otherClient.status === 400);

// ───────────────────────── 7. reconnecting, and turning it off ─────────────────────────
section('Reconnect and disconnect');
const again = await call(authz.onRequestPost, '/api/oauth/authorize', { method: 'POST', cookie: true, body: authorizeBody(clientId, 's2') });
const t3 = (await exchange(codeOf(again.data.redirect), verifier, clientId)).data ?? {};
check('connecting again reuses the same key (no pile of keys)', db.prepare("SELECT COUNT(*) AS n FROM api_keys WHERE user_id = 'u1' AND revoked_at IS NULL").get().n === 1 && Boolean(t3.access_token));
check('and works', (await rpc(t3.access_token, 'tools/list', {}, 8)).status === 200);
db.prepare("UPDATE api_keys SET revoked_at = unixepoch() WHERE user_id = 'u1'").run();
check('deleting the key in the dashboard ends the access at once', (await rpc(t3.access_token, 'tools/call', { name: 'vane_list_channels', arguments: {} }, 9)).status === 401 || (await rpc(t3.access_token, 'tools/call', { name: 'vane_list_channels', arguments: {} }, 10)).data?.result?.isError === true);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
