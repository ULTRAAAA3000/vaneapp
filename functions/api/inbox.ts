/**
 * Inbox (lib/inbox.ts): replies, mentions and quotes from your channels, answered from here.
 *   GET   /api/inbox?status=open|done|all   → { ok, items, counts, channels }   (the first visit also turns on the cron sync for you)
 *   POST  /api/inbox { action: 'sync' }                 → syncs now (at most once a minute)
 *   POST  /api/inbox { action: 'reply', id, text }      → answers on the network, the item is marked done
 *   PATCH /api/inbox { ids: [...], status: 'open'|'done' }
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from './lib/http';
import { requireUser } from './lib/auth';
import { NETWORKS, counts, listInbox, markOpened, reply, setStatus, syncUser } from './lib/inbox';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const st = new URL(request.url).searchParams.get('status');
  const status = st === 'done' || st === 'all' ? st : 'open';
  try {
    await markOpened(env, a.userId);
    const chans = (await env.DB.prepare(`SELECT c.id, c.type, c.name, s.synced_at AS syncedAt, s.error FROM channels c LEFT JOIN inbox_sync s ON s.channel_id = c.id AND s.user_id = c.user_id
      WHERE c.user_id = ?1 AND c.is_active = 1 AND c.type IN (${NETWORKS.map((n) => `'${n}'`).join(', ')})`).bind(a.userId).all()).results ?? [];
    return json({ ok: true, items: await listInbox(env, a.userId, status), counts: await counts(env, a.userId), channels: chans }, 200, NO_STORE);
  } catch {
    return failCode(503, 'inbox_setup', 'Inbox needs one database update (npm run db:migrate:inbox).');
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const body = await readJson(request, 8192);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Invalid request.');
  const b = body.data;
  if (b.action === 'sync') {
    const last = await env.DB.prepare('SELECT MAX(synced_at) AS s FROM inbox_sync WHERE user_id = ?1').bind(a.userId).first<{ s: number | null }>();
    if (last?.s && last.s > Math.floor(Date.now() / 1000) - 60) return json({ ok: true, fresh: 0, skipped: true }, 200, NO_STORE);
    await markOpened(env, a.userId);
    const r = await syncUser(env, a.userId, false);
    return json({ ok: true, fresh: r.fresh, channels: r.channels }, 200, NO_STORE);
  }
  if (b.action === 'reply') {
    if (typeof b.id !== 'string') return fail(400, 'Which item?');
    const r = await reply(env, a.userId, b.id, b.text);
    return r.ok ? json({ ok: true, url: r.url }) : failCode(r.status, 'inbox_reply', r.error);
  }
  return fail(400, 'Unknown action.');
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const body = await readJson(request, 16384);
  if (!body.ok) return body.response;
  if (!isRecord(body.data) || !Array.isArray(body.data.ids) || (body.data.status !== 'open' && body.data.status !== 'done')) return fail(400, 'Give ids and a status (open or done).');
  const ids = body.data.ids.filter((x): x is string => typeof x === 'string');
  return json({ ok: true, changed: await setStatus(env, a.userId, ids, body.data.status) });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH');
