/**
 * POST /api/connect/eolian-exchange { code, redirect_uri }: Eolian's server trades the one-time code for a new key named "Eolian".
 * No cookie: the code is the credential. It works once, for ten minutes, and only with the redirect_uri it was made for.
 * A key the person already made for Eolian is revoked first (its secret cannot be read back, so reconnecting means a fresh key).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { generateApiKey, MAX_KEYS_PER_USER } from '../lib/apikeys';
import { EOLIAN_KEY_NAME, hashEolianCode, validCode } from '../lib/eolianconnect';
import { failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { isMissingSchema } from '../lib/integrations';
import { maxKeysFor } from '../lib/keylimit';
import { apiAllowed } from '../lib/plans';
import { bump, clientIp, retryAfter } from '../lib/throttle';
import { loadSubscription } from '../lib/usage';

const bad = (error: string) => failCode(400, 'invalid_grant', error);

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rl = `eolianexchange:${clientIp(request)}`;
  if (await retryAfter(env, rl, 30)) return failCode(429, 'rate_limited', 'Too many requests. Try again later.');
  await bump(env, rl, 600);
  const body = await readJson(request, 2048);
  if (!body.ok) return body.response;
  if (!isRecord(body.data) || !validCode(body.data.code) || typeof body.data.redirect_uri !== 'string') return bad('code and redirect_uri are required.');

  const now = Math.floor(Date.now() / 1000);
  const hash = await hashEolianCode(body.data.code);
  const row = await env.DB.prepare('SELECT user_id, redirect_uri, expires_at, used_at FROM eolian_connect_codes WHERE code_hash = ?1')
    .bind(hash).first<{ user_id: string; redirect_uri: string; expires_at: number; used_at: number | null }>();
  if (!row || row.redirect_uri !== body.data.redirect_uri) return bad('The code is not valid.');
  if (row.used_at !== null) return bad('The code was already used.');
  if (row.expires_at < now) return bad('The code has expired. Start again from Eolian.');
  const took = await env.DB.prepare('UPDATE eolian_connect_codes SET used_at = ?2 WHERE code_hash = ?1 AND used_at IS NULL').bind(hash, now).run();
  if (took.meta.changes !== 1) return bad('The code was already used.');

  const userId = row.user_id;
  // The old Eolian key is about to be replaced, so it does not count against the limit.
  const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ?1 AND revoked_at IS NULL AND NOT (name = ?2 AND scope = \'post\')').bind(userId, EOLIAN_KEY_NAME).first<{ n: number }>();
  const maxKeys = await maxKeysFor(env, userId);
  if ((active?.n ?? 0) >= maxKeys) {
    return failCode(409, 'too_many_keys', `The account already has ${active?.n} API keys, the most its plan allows (${maxKeys}${maxKeys < MAX_KEYS_PER_USER ? `; paid plans have up to ${MAX_KEYS_PER_USER}` : ''}). Revoke one in Vane and connect again.`);
  }
  await env.DB.prepare('UPDATE api_keys SET revoked_at = ?3 WHERE user_id = ?1 AND name = ?2 AND scope = \'post\' AND revoked_at IS NULL').bind(userId, EOLIAN_KEY_NAME, now).run();
  const mode = apiAllowed(await loadSubscription(env, userId)) ? 'live' : 'test';
  const key = await generateApiKey('post', mode);
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare('INSERT INTO api_keys (id, user_id, name, scope, mode, key_hash, hint, created_at, integration) VALUES (?1, ?2, ?3, \'post\', ?4, ?5, ?6, ?7, \'eolian\')').bind(id, userId, EOLIAN_KEY_NAME, mode, key.hash, key.hint, now).run();
  } catch (err) {
    if (!isMissingSchema(err)) throw err;
    await env.DB.prepare('INSERT INTO api_keys (id, user_id, name, scope, mode, key_hash, hint, created_at) VALUES (?1, ?2, ?3, \'post\', ?4, ?5, ?6, ?7)').bind(id, userId, EOLIAN_KEY_NAME, mode, key.hash, key.hint, now).run();
  }
  return json({ ok: true, key: key.secret, name: EOLIAN_KEY_NAME, mode }, 200, { 'Cache-Control': 'no-store' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
