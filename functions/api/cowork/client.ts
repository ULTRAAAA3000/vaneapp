/**
 * POST /api/cowork/client { token, action: 'view' }                          → { label, posts }
 * POST /api/cowork/client { token, action: 'approve', itemId }               → the client approves a post that is in review
 * POST /api/cowork/client { token, action: 'return', itemId, comment }       → returns it (a comment is required)
 * POST /api/cowork/client { token, action: 'comment', itemId, comment }      → a comment only
 * No account: the secret token is the key (lib/clientlinks.ts). A wrong, expired or revoked token is always the same 404, and a network that keeps
 * trying wrong tokens is slowed down. This path is not behind the Cowork module switch on purpose: a link only exists once the owner made it.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { CLIENT_ACTS_PER_HOUR, clientAct, clientView, resolveLink, type ClientAction } from '../lib/clientlinks';
import { crossOriginViolation, fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { notify } from '../lib/workspacenotify';
import { isFrozen } from '../lib/coworkaccess';
import { bump, clientIp, retryAfter } from '../lib/throttle';

const MISS_PER_HOUR = 30;
const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx;
  const xo = crossOriginViolation(request);
  if (xo) return xo;
  const key = `cowork:client:${clientIp(request)}`;
  const wait = await retryAfter(env, key, MISS_PER_HOUR);
  if (wait) return fail(429, 'Too many tries. Please wait a while.', { 'Retry-After': String(wait), ...NO_STORE });
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.token !== 'string') return fail(404, 'This link does not work.', NO_STORE);

  const link = await resolveLink(env, b.token);
  if (!link) { await bump(env, key, 3600); return fail(404, 'This link does not work or has expired.', NO_STORE); }

  if (b.action === 'view') return json({ ok: true, label: link.label, posts: await clientView(env, link, new URL(request.url).origin) }, 200, NO_STORE);
  if (b.action !== 'approve' && b.action !== 'return' && b.action !== 'comment') return fail(400, 'Unknown action.', NO_STORE);
  if (await isFrozen(env, link.ownerId)) return fail(402, 'This workspace is paused right now. Please ask the sender.', NO_STORE);
  if (typeof b.itemId !== 'string' || !UUID_RE.test(b.itemId)) return fail(400, 'Which post?', NO_STORE);
  // each answer from a link is counted: whoever holds it can still not flood the owner with comments, mail and Telegram messages
  const actKey = `cowork:clientact:${link.id}`;
  const slow = await retryAfter(env, actKey, CLIENT_ACTS_PER_HOUR);
  if (slow) return fail(429, 'Too many answers from this link. Please try again later.', { 'Retry-After': String(slow), ...NO_STORE });
  await bump(env, actKey, 3600);
  const r = await clientAct(env, link, b.itemId, b.action as ClientAction, typeof b.comment === 'string' ? b.comment : '');
  if (r.ok) {
    const job = notify(env, { workspaceId: link.workspaceId, ownerId: link.ownerId, itemId: b.itemId, event: (`client_${b.action === 'approve' ? 'approved' : b.action === 'return' ? 'returned' : 'commented'}`) as 'client_approved', actorId: null, actor: link.label || 'The client', origin: new URL(request.url).origin });
    if (typeof ctx.waitUntil === 'function') ctx.waitUntil(job.catch(() => undefined)); else await job.catch(() => undefined);
  }
  return r.ok ? json({ ok: true }, 200, NO_STORE) : fail(r.status, r.error, NO_STORE);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
