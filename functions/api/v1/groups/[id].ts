/**
 *   PUT    /api/v1/groups/{id} { name, channelIds }   → { ok, group }   replaces the name and the whole channel list
 *   DELETE /api/v1/groups/{id}                        → { ok }          the channels stay
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { agentLogged } from '../../lib/agentlog';
import { requireApiKey } from '../../lib/apikeys';
import { deleteGroup, saveGroup } from '../../lib/groups';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../../lib/http';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestPut: PagesFunction<Env, 'id'> = agentLogged<'id'>('groups.update', async ({ request, env, params }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Body must be a JSON object');
  const r = await saveGroup(env, auth.userId, { id: String(params.id), name: body.data.name, channelIds: body.data.channelIds });
  return r.ok ? json({ ok: true, group: r.group }, 200, NO_STORE) : failCode(r.status, 'groups', r.error);
});

export const onRequestDelete: PagesFunction<Env, 'id'> = agentLogged<'id'>('groups.delete', async ({ request, env, params }) => {
  const auth = await requireApiKey(request, env, 'post');
  if (!auth.ok) return auth.response;
  return (await deleteGroup(env, auth.userId, String(params.id))) ? json({ ok: true }, 200, NO_STORE) : fail(404, 'No such group.');
});

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('PUT, DELETE');
