/**
 * POST /api/notifier/hook/<secret> — Telegram delivers messages sent to the person's own bot here (set by lib/notifier.ts at connect time).
 * The secret in the address is the key: it is random, per account, and only that account's chat may give commands. Always answers 200.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { handleHook } from '../../lib/notifier';

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const secret = Array.isArray(params.secret) ? params.secret[0] : String(params.secret ?? '');
  let update: unknown = null;
  try { update = JSON.parse(await request.text()); } catch { /* not Telegram */ }
  await handleHook(env, secret, update);
  return new Response('ok', { status: 200, headers: { 'Cache-Control': 'no-store' } });
};

export const onRequest: PagesFunction<Env> = async () => new Response('Method not allowed', { status: 405 });
