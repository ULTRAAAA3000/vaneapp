/**
 * API keys (ECONOMY_AND_FINANCE.md §6, SECURITY_ARCHITECTURE.md §3).
 *
 *   cpost_live_<random>   text/media endpoints, counted against the quota
 *   cpost_test_<random>   the same endpoints, answers are SIMULATED: nothing is posted, nothing is counted
 *   cvid_live_/cvid_test_ Video Engine (/api/v1/video/*): needs the Video Engine, which is sold apart from the posting plans
 *
 * Every key is random (crypto.getRandomValues) and unique to one account. Only its SHA-256 is stored, so a leaked
 * database yields hashes that cannot be turned back into keys. The key is shown to its owner exactly once.
 *
 * Protected public routes start with:
 *     const auth = await requireApiKey(request, env, 'post');
 *     if (!auth.ok) return auth.response;
 */
import { activeBan, bannedMessage } from './bans';
import type { Env, KeyMode, KeyScope } from '../../../types';
import { betaBlock } from './beta';
import { failCode } from './http';
import {
  INTEGRATION_NAMES, inferIntegration, integrationDisabled, isIntegrationId, isMissingSchema, mcpClientOf, mcpOuterOf, opOf, rememberAuth,
  recordApiUse, rememberMcpKey, type IntegrationId,
} from './integrations';
import { withApiExtra } from './apiextra';
import { apiAllowed, refreshPlanSpecs, resolveSubscription, type Subscription, type SubscriptionRow } from './plans';
import { moduleOfPath } from './modules';
import { bump, clientIp, retryAfter } from './throttle';
import { loadVideoSubscription, videoEngineRequired } from './videoplans';

/** Random characters in a key (62 symbols each, so ~143 bits; the spec asks for at least 16). */
export const KEY_RANDOM_LEN = 24;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

const PREFIX: Record<KeyScope, string> = { post: 'cpost', video: 'cvid' };
const KEY_RE = new RegExp(`^(cpost|cvid)_(live|test)_([A-Za-z0-9]{${KEY_RANDOM_LEN}})$`);

/** Requests a minute per key (SECURITY_ARCHITECTURE.md §2.2). */
const RATE_LIMIT_PER_MINUTE: Record<KeyScope, number> = { post: 100, video: 10 };

export const MAX_KEYS_PER_USER = 10;

/** SHA-256 hex of a key: the only form that is stored. */
export async function hashApiKey(rawKey: string): Promise<string> {
  const data = new TextEncoder().encode(rawKey);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** n random base62 characters with no modulo bias (bytes ≥ 248 are thrown away, 248 = 62 × 4). */
function randomBase62(n: number): string {
  let out = '';
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < 248) {
        out += ALPHABET[b % 62];
        if (out.length === n) break;
      }
    }
  }
  return out;
}

export interface NewKey {
  /** the full key: show it once, never store it */
  secret: string;
  hash: string;
  /** last 4 characters, stored so the owner can tell keys apart in a list */
  hint: string;
}

export async function generateApiKey(scope: KeyScope, mode: KeyMode): Promise<NewKey> {
  const random = randomBase62(KEY_RANDOM_LEN);
  const secret = `${PREFIX[scope]}_${mode}_${random}`;
  return { secret, hash: await hashApiKey(secret), hint: random.slice(-4) };
}

/** "cpost_live_••••ab12": enough to recognise a key, useless to anyone else. */
export const displayKey = (scope: KeyScope, mode: KeyMode, hint: string): string => `${PREFIX[scope]}_${mode}_••••${hint}`;

/** Pure format check: runs BEFORE any database access, so junk and JWTs are dropped for free. */
export function parseApiKey(raw: string): { scope: KeyScope; mode: KeyMode } | null {
  const m = KEY_RE.exec(raw);
  if (!m) return null;
  return { scope: m[1] === 'cpost' ? 'post' : 'video', mode: m[2] as KeyMode };
}

// ───────────────────────── authentication ─────────────────────────

export interface ApiKeyContext {
  userId: string;
  key: { id: string; name: string; scope: KeyScope; mode: KeyMode };
  /** the plan that applies right now */
  sub: Subscription;
}

export type ApiKeyAuth = ({ ok: true } & ApiKeyContext) | { ok: false; response: Response };

interface KeyRow extends SubscriptionRow {
  id: string;
  user_id: string;
  name: string;
  scope: KeyScope;
  mode: KeyMode;
  last_used_at: number | null;
  /** where the owner said the key is used (NULL: not said, or the database has no such column yet) */
  integration?: string | null;
}

const WWW = { 'WWW-Authenticate': 'Bearer' };

// The key lookup. Both statements are constants. The first also reads `integration` (a column added later by
// `npm run db:migrate:integrations`); on a database that does not have it yet the lookup quietly uses the second,
// so a deploy before the migration cannot take the whole API down.
const KEY_SQL = (withIntegration: boolean, byId = false): string =>
  `SELECT k.id, k.user_id, k.name, k.scope, k.mode, k.last_used_at${withIntegration ? ', k.integration' : ''},
          s.plan, s.api_addon, s.status, s.current_period_end, s.overage_enabled, s.overage_cap_micro_usd
     FROM api_keys k LEFT JOIN subscriptions s ON s.user_id = k.user_id
    WHERE k.${byId ? 'id' : 'key_hash'} = ?1 AND k.revoked_at IS NULL`;
let integrationColumnMissingUntil = 0;

async function findKey(env: Env, keyHash: string, byId = false): Promise<KeyRow | null> {
  const now = Math.floor(Date.now() / 1000);
  if (now >= integrationColumnMissingUntil) {
    try {
      return await env.DB.prepare(KEY_SQL(true, byId)).bind(keyHash).first<KeyRow>();
    } catch (err) {
      if (!isMissingSchema(err)) throw err;
      integrationColumnMissingUntil = now + 20;   // look again in 20 s: the migration may have been run
    }
  }
  return env.DB.prepare(KEY_SQL(false, byId)).bind(keyHash).first<KeyRow>();
}

/** In-process only: the MCP endpoint says "this request is made with the key of this connection", so the secret itself is not needed. */
const forcedKeys = new WeakMap<Request, string>();
export const forceKeyId = (request: Request, keyId: string): void => { forcedKeys.set(request, keyId); };
export const forcedKeyOf = (request: Request): string | undefined => forcedKeys.get(request);

/** Wrong API keys one address may send in a window before it is asked to wait (shield.ts covers the rest of the API). */
export const BAD_KEYS_PER_WINDOW = 30;
const BAD_KEY_WINDOW_SECONDS = 600;
/** Hashes of keys that were valid a moment ago (this isolate only); they only skip the wrong-key limit, never the database check. */
const validKeys = new Map<string, number>();
const recentlyValid = (hash: string): boolean => (validKeys.get(hash) ?? 0) > Date.now();
function rememberValid(hash: string): void {
  if (validKeys.size > 1000) validKeys.clear();
  validKeys.set(hash, Date.now() + 60_000);
}
const LAST_USED_GRANULARITY = 60;

/**
 * Authenticates `Authorization: Bearer <api key>` for a route that needs a key of `need` scope.
 *
 *   401 invalid_api_key    missing / malformed / unknown / revoked (all look the same: no key probing)
 *   403 wrong_key_scope    a cvid_ key on a text route or the other way round (answered before the database is touched)
 *   429 rate_limited       more than 100 requests a minute on this key (10 for video keys)
 *   403 api_not_in_plan    a LIVE text key whose plan has no API access (Pro without the API Add-on). Test keys always pass.
 *   403 video_engine_required  a LIVE video key on an account without an active Video Engine. Test keys always pass.
 */
export async function requireApiKey(request: Request, env: Env, need: KeyScope): Promise<ApiKeyAuth> {
  const forced = forcedKeyOf(request);
  let row: KeyRow | null;
  if (forced) {
    row = await findKey(env, forced, true);
    if (!row || row.scope !== need) return { ok: false, response: failCode(401, 'invalid_api_key', 'Invalid API key.', {}, WWW) };
  } else {
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '');
    if (!bearer) {
      return { ok: false, response: failCode(401, 'invalid_api_key', 'Missing API key. Send it as "Authorization: Bearer <your key>".', {}, WWW) };
    }

    const parsed = parseApiKey(bearer[1]);
    if (!parsed) return { ok: false, response: failCode(401, 'invalid_api_key', 'Invalid API key.', {}, WWW) };

    if (parsed.scope !== need) {
      return {
        ok: false,
        response: failCode(403, 'wrong_key_scope', need === 'post'
          ? 'This is a Video Engine key. Use a cpost_ key on this endpoint.'
          : 'This is a text-post key. Use a cvid_ key on this endpoint.'),
      };
    }

    // Guessing keys: every wrong (well-formed) key costs a database read, so an address that sends too many wrong ones is told to wait.
    // A key that worked a moment ago on this server is not held up by it (customers share addresses, e.g. Zapier's).
    const keyHash = await hashApiKey(bearer[1]);
    const ip = clientIp(request);
    if (ip !== 'unknown' && !recentlyValid(keyHash)) {
      const wait = await retryAfter(env, `apikey-bad:${ip}`, BAD_KEYS_PER_WINDOW);
      if (wait) {
        return { ok: false, response: failCode(429, 'rate_limited', 'Too many invalid API keys from this address. Try again later.', { retryAfter: wait }, { 'Retry-After': String(wait) }) };
      }
    }

    row = await findKey(env, keyHash);
    if (!row) {
      if (ip !== 'unknown') await bump(env, `apikey-bad:${ip}`, BAD_KEY_WINDOW_SECONDS);
      return { ok: false, response: failCode(401, 'invalid_api_key', 'Invalid API key.', {}, WWW) };
    }
    rememberValid(keyHash);
  }
  const ban = await activeBan(env, row.user_id);
  if (ban) return { ok: false, response: failCode(403, 'account_banned', bannedMessage(ban)) };

  // Rate limit per key (fixed one-minute window).
  const rlKey = `apikey:${row.id}`;
  const limit = RATE_LIMIT_PER_MINUTE[row.scope];
  const wait = await retryAfter(env, rlKey, limit);
  if (wait) {
    return {
      ok: false,
      response: failCode(429, 'rate_limited', `Too many requests. This key allows ${limit} per minute.`, { retryAfter: wait }, { 'Retry-After': String(wait) }),
    };
  }
  await bump(env, rlKey, 60);

  const now = Math.floor(Date.now() / 1000);
  await refreshPlanSpecs(env);
  const sub = await withApiExtra(env, resolveSubscription(row, now), row.user_id, now);

  if (row.mode === 'live' && row.scope === 'post' && !apiAllowed(sub)) {
    return {
      ok: false,
      response: failCode(403, 'api_not_in_plan', 'Your plan does not include API access. Add the API Add-on, or use a test key.'),
    };
  }
  // The Video Engine is a separate product: a video key follows ITS subscription, whatever the posting plan is.
  if (row.mode === 'live' && row.scope === 'video' && !(await loadVideoSubscription(env, row.user_id, now)).active) {
    return { ok: false, response: videoEngineRequired() };
  }

  // Which integration is this (Claude, ChatGPT, Make, …), is it switched on, and count it. See lib/integrations.ts.
  const outer = mcpOuterOf(request);
  const integration: IntegrationId = outer
    ? mcpClientOf(outer)
    : isIntegrationId(row.integration) ? row.integration : inferIntegration(request.headers.get('user-agent'), row.name) ?? 'api';
  if (await integrationDisabled(env, integration, now)) {
    return {
      ok: false,
      response: failCode(403, 'integration_disabled', `The ${INTEGRATION_NAMES[integration]} integration is switched off for the moment. Try again later.`),
    };
  }
  // Locked for Beta accounts in /admin → Beta: the integration the request came from, and the module the path belongs to.
  const moduleId = moduleOfPath(new URL(request.url).pathname);
  const betaRefused = (await betaBlock(env, row.user_id, `integration:${integration}`, sub)) ?? (moduleId ? await betaBlock(env, row.user_id, `module:${moduleId}`, sub) : null);
  if (betaRefused) return { ok: false, response: betaRefused };
  // A request made by the MCP endpoint is counted once, as the tool call (mcp.ts), not once per inner REST call.
  rememberAuth(request, { userId: row.user_id, keyId: row.id, integration });
  if (outer) rememberMcpKey(outer, row.id);
  else await recordApiUse(env, { keyId: row.id, integration, op: opOf(request.method, new URL(request.url).pathname), now });

  // Cheap "last used" stamp: at most one write a minute per key.
  if (row.last_used_at === null || row.last_used_at < now - LAST_USED_GRANULARITY) {
    await env.DB.prepare('UPDATE api_keys SET last_used_at = ?2 WHERE id = ?1').bind(row.id, now).run().catch(() => undefined);
  }

  return { ok: true, userId: row.user_id, key: { id: row.id, name: row.name, scope: row.scope, mode: row.mode }, sub };
}
