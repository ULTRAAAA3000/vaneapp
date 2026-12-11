/**
 * Live presence of the team.
 * POST   /api/cowork/presence { view, item?, node?, typing?, x?, y?, nx?, ny? }  → { peers, rev }   (a heartbeat; every member, even a viewer)
 * GET    /api/cowork/presence                                                    → { peers, rev }   (just look)
 * DELETE /api/cowork/presence                                                    → I have left
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { beat, leave, peersOf, readBeat, revOf } from '../lib/workspacepresence';

const NO = { 'Cache-Control': 'no-store' };
/** `lite`: only who is where. The fingerprint of the content (sixteen small queries) is asked for every few beats, not on every one of the fast ones while somebody drags. */
async function snapshot(env: Env, wid: string, me: string, lite = false) {
  const [peers, rev] = await Promise.all([peersOf(env, wid, me), lite ? Promise.resolve('') : revOf(env, wid)]);
  return json({ ok: true, peers, rev }, 200, NO);
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  try { return await snapshot(env, g.workspace.id, g.userId); } catch { return json({ ok: true, peers: [], rev: '' }, 200, NO); }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  if (new URL(request.url).searchParams.get('leave') === '1') {   // the tab is closing (sendBeacon)
    try { await leave(env, g.workspace.id, g.userId); } catch { /* not migrated */ }
    return json({ ok: true, peers: [], rev: '' }, 200, NO);
  }
  const parsed = await readJson(request, 1024);
  if (!parsed.ok || !isRecord(parsed.data)) return json({ ok: true, peers: [], rev: '' }, 200, NO);
  try {
    await beat(env, g.workspace.id, g.userId, readBeat(parsed.data, g.role));
    return await snapshot(env, g.workspace.id, g.userId, new URL(request.url).searchParams.get('lite') === '1');
  } catch {
    return json({ ok: true, peers: [], rev: '' }, 200, NO);   // not migrated yet: the workspace simply works without live features
  }
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  try { await leave(env, g.workspace.id, g.userId); } catch { /* not migrated */ }
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, DELETE');
