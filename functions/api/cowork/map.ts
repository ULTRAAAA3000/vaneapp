/**
 * The mind map of the workspace: nodes on a free canvas, linked with lines.
 * GET    /api/cowork/map                                   → { nodes, edges }     (everybody)
 * POST   /api/cowork/map { action: 'node', label, x, y, color?, note?, parentId?, ideaId? }  → { id }     (owner, editor; parentId links it to a node, ideaId takes the title of an idea)
 * POST   /api/cowork/map { action: 'edge', from, to }       → joins two nodes
 * PATCH  /api/cowork/map { id, label?, note?, color?, x?, y? }
 * DELETE /api/cowork/map?id=       removes a node and its lines      DELETE /api/cowork/map?edgeId=   removes one line
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { mayRemove, NOT_YOURS } from '../lib/workspacerights';
import { changedUnder, CONFLICT_TEXT } from '../lib/workspaceconflict';
import { addEdge, addNode, deleteEdge, deleteNode, EDGES_MAX, getNode, loadMap, updateNode } from '../lib/workspaceideas';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  return g.ok ? json({ ok: true, ...(await loadMap(env, g.workspace.id)) }, 200, { 'Cache-Control': 'no-store' }) : g.response;
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Invalid request.');
  if (b.action === 'node') {
    const r = await addNode(env, g.workspace.id, g.userId, b);
    return r.ok ? json({ ok: true, id: r.id }, 201) : fail(400, r.error);
  }
  if (b.action === 'edge') {
    if (typeof b.from !== 'string' || typeof b.to !== 'string' || !UUID_RE.test(b.from) || !UUID_RE.test(b.to)) return fail(400, 'Which nodes?');
    const r = await addEdge(env, g.workspace.id, b.from, b.to);
    if (r === 'ok') return json({ ok: true }, 201);
    return fail(r === 'missing' ? 404 : r === 'full' ? 409 : 400, r === 'same' ? 'A node cannot link to itself.' : r === 'exists' ? 'These nodes are already linked.' : r === 'full' ? `The map keeps up to ${EDGES_MAX} lines.` : 'Not found.');
  }
  return fail(400, 'Unknown action.');
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which node?');
  if (b.was !== undefined) {
    const cur = await getNode(env, g.workspace.id, b.id);
    if (cur && changedUnder({ label: cur.label, note: cur.note, color: cur.color }, b.was, ['label', 'note', 'color'].filter((k) => b[k] !== undefined))) return failCode(409, 'changed', CONFLICT_TEXT);
  }
  const r = await updateNode(env, g.workspace.id, b.id, b);
  return r === true ? json({ ok: true }) : typeof r === 'string' ? fail(400, r) : fail(404, 'Not found.');
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const u = new URL(request.url), id = u.searchParams.get('id'), edgeId = u.searchParams.get('edgeId');
  if (edgeId !== null) return edgeId && UUID_RE.test(edgeId) && (await deleteEdge(env, g.workspace.id, edgeId)) ? json({ ok: true }) : fail(404, 'Not found.');
  if (id && UUID_RE.test(id) && !(await mayRemove(env, 'workspace_map_nodes', g.workspace.id, id, g.userId, g.role))) return fail(403, NOT_YOURS);
  return id && UUID_RE.test(id) && (await deleteNode(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH, DELETE');
