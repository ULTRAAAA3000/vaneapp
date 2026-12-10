/**
 * GET /api/cowork/media?kind=&q=&cursor= → { assets: [{ id, url, kind, name, size }], nextCursor }
 * The OWNER'S media Library, read-only, for the team to attach a file to a proposed post. Nothing here uploads or deletes.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed } from '../lib/http';
import { listAssets } from '../lib/library';
import { requireWorkspace } from '../lib/workspace';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const u = new URL(request.url);
  const kind = u.searchParams.get('kind');
  const r = await listAssets(env, g.workspace.ownerId, { kind: kind === 'image' || kind === 'video' ? kind : undefined, q: u.searchParams.get('q') ?? '', cursor: u.searchParams.get('cursor'), origin: u.origin });
  return json({ ok: true, assets: r.assets.map((a) => ({ id: a.id, url: a.url, kind: a.kind, name: a.name, size: a.size })), nextCursor: r.nextCursor });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
