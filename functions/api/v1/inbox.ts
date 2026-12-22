/**
 * Public API: inbox. Replies, mentions and quotes from the person's channels (the same module as Vane's Inbox page).
 *
 *   GET   /api/v1/inbox?status=open|done|all    → { ok, items, counts }   &group=<id>: only that channel group's channels
 *   POST  /api/v1/inbox { action: 'reply', id, text }   answers on the network; the item is marked done
 *   POST  /api/v1/inbox { action: 'sync' }              looks for new replies now (at most once a minute)
 *   PATCH /api/v1/inbox { ids: [...], status: 'open'|'done' }
 *
 * A test key reads for real but never answers on a network: a reply is checked and answered with "test": true.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { agentLogged } from '../lib/agentlog';
import { requireApiKey } from '../lib/apikeys';
import { groupChannels } from '../lib/groups';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { counts, listInbox, markOpened, reply, setStatus, syncUser } from '../lib/inbox';

const NO_STORE = { 'Cache-Control': 'no-store' };
const SETUP = () => failCode(503, 'inbox_setup', 'Inbox needs one database update (npm run db:migrate:inbox).');

export const onRequestGet: PagesFunction<Env> = agentLogged('inbox.list', async ({ request, env }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  const query = new URL(request.url).searchParams;
  const st = query.get('status');
  const groupId = query.get('group');
  const only = await groupChannels(env, auth.userId, groupId);
  if (groupId && !only) return fail(404, 'No such group.');
  const status = st === 'done' || st === 'all' ? st : 'open';
  try {
    await markOpened(env, auth.userId);   // the first visit also turns the cron sync on for this person, as the Inbox page does
    return json({ ok: true, items: await listInbox(env, auth.userId, status, 50, only), counts: await counts(env, auth.userId, only) }, 200, NO_STORE);
  } catch {
    return SETUP();
  }
});

export const onRequestPost: PagesFunction<Env> = agentLogged('inbox.act', async ({ request, env }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  const body = await readJson(request, 8192);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Body must be a JSON object');
  const b = body.data;
  try {
    if (b.action === 'sync') {
      const last = await env.DB.prepare('SELECT MAX(synced_at) AS s FROM inbox_sync WHERE user_id = ?1').bind(auth.userId).first<{ s: number | null }>();
      if (last?.s && last.s > Math.floor(Date.now() / 1000) - 60) return json({ ok: true, fresh: 0, skipped: true }, 200, NO_STORE);
      await markOpened(env, auth.userId);
      const r = await syncUser(env, auth.userId, false);
      return json({ ok: true, fresh: r.fresh }, 200, NO_STORE);
    }
    if (b.action === 'reply') {
      if (typeof b.id !== 'string') return fail(400, 'Which item?');
      if (auth.key.mode === 'test') {
        return typeof b.text === 'string' && b.text.trim() ? json({ ok: true, test: true }) : failCode(400, 'inbox_reply', 'Write the reply first.');
      }
      const r = await reply(env, auth.userId, b.id, b.text);
      return r.ok ? json({ ok: true, url: r.url }) : failCode(r.status, 'inbox_reply', r.error);
    }
  } catch {
    return SETUP();
  }
  return fail(400, 'Unknown action.');
});

export const onRequestPatch: PagesFunction<Env> = agentLogged('inbox.mark', async ({ request, env }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  const body = await readJson(request, 16384);
  if (!body.ok) return body.response;
  if (!isRecord(body.data) || !Array.isArray(body.data.ids) || (body.data.status !== 'open' && body.data.status !== 'done')) return fail(400, 'Give ids and a status (open or done).');
  const ids = body.data.ids.filter((x): x is string => typeof x === 'string');
  try {
    return json({ ok: true, changed: await setStatus(env, auth.userId, ids, body.data.status) });
  } catch {
    return SETUP();
  }
});

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH');
