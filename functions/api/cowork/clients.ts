/**
 * Clients inside the workspace (owner only), and the read-only report link for each.
 * GET    /api/cowork/clients                                   → { clients, links, channels }
 * POST   /api/cowork/clients { name, channelIds, logoUrl? }    → creates a client (201)
 * POST   /api/cowork/clients { action: 'report_link', clientId, days?, validDays? } → { link }  (the token only ever appears here, in the #fragment)
 * PATCH  /api/cowork/clients { id, name, channelIds, logoUrl? }
 * DELETE /api/cowork/clients?id=…            removes a client (its links go with it; posts stay)
 * DELETE /api/cowork/clients?linkId=…        revokes a report link
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { teamOnly } from '../lib/coworkaccess';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { ownerChannels } from '../lib/workspaceitems';
import { createClient, createReportLink, deleteClient, listClients, listReportLinks, revokeReportLink, updateClient } from '../lib/workspaceclients';

const fieldsOf = (b: Record<string, unknown>) => ({
  name: typeof b.name === 'string' ? b.name : '',
  logoUrl: typeof b.logoUrl === 'string' && b.logoUrl ? b.logoUrl : null,
  channelIds: Array.isArray(b.channelIds) ? (b.channelIds as unknown[]).filter((c): c is string => typeof c === 'string' && UUID_RE.test(c)) : [],
});

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  try {
    return json({ ok: true, clients: await listClients(env, g.workspace.id), links: await listReportLinks(env, g.workspace.id), channels: await ownerChannels(env, g.workspace.ownerId) });
  } catch {
    return fail(503, 'Clients are not set up yet: run npm run db:migrate:workspace-clients once.');
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Invalid request.');
  const origin = new URL(request.url).origin;
  if (b.action === 'report_link') {
    if (typeof b.clientId !== 'string' || !UUID_RE.test(b.clientId)) return fail(400, 'Which client?');
    const r = await createReportLink(env, g.workspace, g.userId, b.clientId, Number(b.days) || 30, Number(b.validDays) || 30);
    return r.ok ? json({ ok: true, id: r.id, link: `${origin}/client-report#${r.token}`, expiresAt: r.expiresAt }, 201, { 'Cache-Control': 'no-store' }) : fail(r.status, r.error);
  }
  const r = await createClient(env, g.workspace, fieldsOf(b), origin);
  return r.ok ? json({ ok: true, id: r.id }, 201) : fail(r.status, r.error);
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which client?');
  const r = await updateClient(env, g.workspace, b.id, fieldsOf(b), new URL(request.url).origin);
  return r.ok ? json({ ok: true }) : fail(r.status, r.error);
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const solo = await teamOnly(env, g.workspace.ownerId);
  if (solo) return solo;
  const u = new URL(request.url);
  const linkId = u.searchParams.get('linkId'), id = u.searchParams.get('id');
  if (linkId !== null) return linkId && UUID_RE.test(linkId) && (await revokeReportLink(env, g.workspace.id, linkId)) ? json({ ok: true }) : fail(404, 'Not found.');
  return id && UUID_RE.test(id) && (await deleteClient(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH, DELETE');
