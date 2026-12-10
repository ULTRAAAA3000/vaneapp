/**
 * POST /api/cowork/client-report { token } → { report }   the read-only results page for one client (no account: the secret token is the key)
 * A wrong, expired or revoked token is always the same 404 and a network that keeps guessing is slowed down. Shows results only
 * (lib/workspaceclients.ts → buildClientReport). Stops working while the workspace is paused (Cowork plan ended).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { crossOriginViolation, fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { isFrozen } from '../lib/coworkaccess';
import { bump, clientIp, retryAfter } from '../lib/throttle';
import { buildClientReport, getClient, resolveReportLink } from '../lib/workspaceclients';

const MISS_PER_HOUR = 30;
const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const xo = crossOriginViolation(request);
  if (xo) return xo;
  const key = `cowork:clientreport:${clientIp(request)}`;
  const wait = await retryAfter(env, key, MISS_PER_HOUR);
  if (wait) return fail(429, 'Too many tries. Please wait a while.', { 'Retry-After': String(wait), ...NO_STORE });
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.token !== 'string') return fail(404, 'This link does not work.', NO_STORE);
  const link = await resolveReportLink(env, b.token);
  if (!link) { await bump(env, key, 3600); return fail(404, 'This link does not work or has expired.', NO_STORE); }
  if (await isFrozen(env, link.ownerId)) return fail(402, 'This report is paused right now. Please ask the sender.', NO_STORE);
  const client = await getClient(env, link.workspaceId, link.clientId);
  if (!client) return fail(404, 'This link does not work or has expired.', NO_STORE);
  const u = await env.DB.prepare('SELECT timezone FROM users WHERE id = ?1').bind(link.ownerId).first<{ timezone: string | null }>();
  return json({ ok: true, report: await buildClientReport(env, link.ownerId, link.workspaceId, client, link.days, Math.floor(Date.now() / 1000), u?.timezone || 'UTC') }, 200, NO_STORE);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
