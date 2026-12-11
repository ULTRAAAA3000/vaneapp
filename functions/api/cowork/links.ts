/**
 * The owner's links for a client (closed preview, lib/clientlinks.ts).
 * GET    /api/cowork/links                                  → { links }
 * POST   /api/cowork/links { itemIds, label?, days? }       → { id, link, expiresAt }: the link is shown once (posts must be in review)
 * DELETE /api/cowork/links?id=                              → revokes it at once
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { teamOnly } from '../lib/coworkaccess';
import { createLink, LABEL_MAX, LINK_DAYS, listLinks, revokeLink } from '../lib/clientlinks';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  return json({ ok: true, links: await listLinks(env, g.workspace.id) });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || !Array.isArray(b.itemIds) || !b.itemIds.every((x): x is string => typeof x === 'string' && UUID_RE.test(x))) return fail(400, 'Choose the posts.');
  const label = typeof b.label === 'string' ? b.label.trim().slice(0, LABEL_MAX) : '';
  const days = typeof b.days === 'number' && Number.isFinite(b.days) ? b.days : LINK_DAYS;
  const r = await createLink(env, g.workspace, g.userId, label, b.itemIds, days);
  if (!r.ok) return failCode(r.status, 'link_failed', r.error);
  return json({ ok: true, id: r.id, link: `${new URL(request.url).origin}/approve#${r.token}`, expiresAt: r.expiresAt }, 201);
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'Which link?');
  return (await revokeLink(env, g.workspace.id, id, g.userId)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, DELETE');
