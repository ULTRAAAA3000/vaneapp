/**
 * Public API: channel groups. The same groups as in Vane's Inbox and Analytics (lib/groups.ts).
 *
 *   GET  /api/v1/groups                        → { ok, groups: [{ id, name, channelIds }] }
 *   POST /api/v1/groups { name, channelIds }   → { ok, group }
 *   (change and delete: groups/[id].ts)
 *
 * A group only lists channels; to post to one, send its channelIds to POST /api/v1/posts.
 * Not metered. A test key may manage groups too: nothing is posted anywhere.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { agentLogged } from '../../lib/agentlog';
import { requireApiKey } from '../../lib/apikeys';
import { listGroups, saveGroup } from '../../lib/groups';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../../lib/http';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = agentLogged('groups.list', async ({ request, env }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  return json({ ok: true, groups: await listGroups(env, auth.userId) }, 200, NO_STORE);
});

export const onRequestPost: PagesFunction<Env> = agentLogged('groups.create', async ({ request, env }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Body must be a JSON object');
  const r = await saveGroup(env, auth.userId, { name: body.data.name, channelIds: body.data.channelIds });
  return r.ok ? json({ ok: true, group: r.group }, 201, NO_STORE) : failCode(r.status, 'groups', r.error);
});

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
