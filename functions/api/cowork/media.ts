/**
 * GET /api/cowork/media?kind=&q=&cursor= → { assets: [{ id, url, kind, name, size }], nextCursor }
 * The OWNER'S media Library, read-only, for the team to attach a file to a proposed post. Nothing here uploads or deletes.
 * A member limited to some channels gets an empty list and restricted: true (the Library is not split by channel).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, methodNotAllowed } from '../lib/http';
import { listAssets } from '../lib/library';
import { allowedChannels, requireWorkspace } from '../lib/workspace';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  // The Library is the owner's and is not split by channel: a member limited to some channels does not browse it.
  if ((await allowedChannels(env, g.workspace.id, g.userId, g.role)) !== null) return json({ ok: true, assets: [], nextCursor: null, restricted: true });
  const u = new URL(request.url);
  const kind = u.searchParams.get('kind');
  const r = await listAssets(env, g.workspace.ownerId, { kind: kind === 'image' || kind === 'video' ? kind : undefined, q: u.searchParams.get('q') ?? '', cursor: u.searchParams.get('cursor'), origin: u.origin });
  return json({ ok: true, assets: r.assets.map((a) => ({ id: a.id, url: a.url, kind: a.kind, name: a.name, size: a.size })), nextCursor: r.nextCursor });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
