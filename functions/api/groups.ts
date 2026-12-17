/**
 * GET    /api/groups                              → { groups: [{ id, name, channelIds }] }
 * POST   /api/groups { name, channelIds }         → creates a group
 * PUT    /api/groups { id, name, channelIds }     → changes its name and channels
 * DELETE /api/groups?id=                          → deletes the group (the channels stay)
 * Used by the group switcher of Inbox and Analytics (public/assets/channel-groups.js).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { requireUser } from './lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from './lib/http';
import { deleteGroup, listGroups, saveGroup } from './lib/groups';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  return json({ ok: true, groups: await listGroups(env, a.userId) }, 200, NO_STORE);
};

const write: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const body = await readJson(request, 16 * 1024);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return fail(400, 'Invalid request.');
  const r = await saveGroup(env, a.userId, { id: request.method === 'PUT' ? body.data.id : undefined, name: body.data.name, channelIds: body.data.channelIds });
  return r.ok ? json({ ok: true, group: r.group }, 200, NO_STORE) : failCode(r.status, 'groups', r.error);
};
export const onRequestPost = write;
export const onRequestPut = write;

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const a = await requireUser(request, env);
  if (!a.ok) return a.response;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  return id && (await deleteGroup(env, a.userId, id)) ? json({ ok: true }, 200, NO_STORE) : fail(404, 'No such group.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PUT, DELETE');
