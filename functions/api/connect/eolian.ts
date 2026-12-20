/**
 * The consent page's two calls (see lib/eolianconnect.ts). Cookie sign-in, same origin.
 *
 *   GET  /api/connect/eolian?redirect_uri&state  → who is asking and whether the new key is live or test, so the page can say "Eolian wants to use your Vane"
 *   POST /api/connect/eolian { redirect_uri, state } → { redirect }: back to Eolian with ?code=&state=
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { EOLIAN_CODE_TTL, EOLIAN_KEY_NAME, eolianRedirectOk, hashEolianCode, newEolianCode } from '../lib/eolianconnect';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { apiAllowed } from '../lib/plans';
import { bump, retryAfter } from '../lib/throttle';
import { loadSubscription } from '../lib/usage';

const stateOk = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(v);

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  if (!eolianRedirectOk(env, q.get('redirect_uri')) || !stateOk(q.get('state'))) {
    return failCode(400, 'invalid_request', 'This connection request is not valid. Start again from Eolian (Dashboard → Extensions → Vane).');
  }
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(auth.userId).first<{ email: string }>();
  const live = apiAllowed(await loadSubscription(env, auth.userId));
  return json({ ok: true, host: new URL(q.get('redirect_uri') as string).host, user: { email: user?.email ?? '' }, live, keyName: EOLIAN_KEY_NAME });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const body = await readJson(request, 2048);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Body must be a JSON object');
  const { redirect_uri: redirectUri, state } = body.data;
  if (!eolianRedirectOk(env, redirectUri) || !stateOk(state)) return failCode(400, 'invalid_request', 'This connection request is not valid. Start again from Eolian.');

  const rl = `eolianconnect:${auth.userId}`;
  if (await retryAfter(env, rl, 20)) return fail(429, 'Too many attempts. Try again in a few minutes.');
  await bump(env, rl, 600);

  const code = newEolianCode();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare('INSERT INTO eolian_connect_codes (code_hash, user_id, redirect_uri, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(await hashEolianCode(code), auth.userId, redirectUri, now + EOLIAN_CODE_TTL).run();
  await env.DB.prepare('DELETE FROM eolian_connect_codes WHERE expires_at < ?1').bind(now - 3600).run().catch(() => undefined);

  const target = new URL(redirectUri);
  target.searchParams.set('code', code);
  target.searchParams.set('state', state);
  return json({ ok: true, redirect: target.toString() });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
