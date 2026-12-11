/**
 * GET /api/cowork/presence-ws (WebSocket) → the live presence room of your workspace (worker/src/presence.ts).
 * Checks the sign-in and the membership here, then tells the room who you are. Without the PRESENCE binding: 501, and the browser keeps
 * using the polling presence (presence.ts).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.PRESENCE) return fail(501, 'Live presence is not switched on here.');
  if (request.headers.get('Upgrade') !== 'websocket') return fail(426, 'Expected a WebSocket.');
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const m = await env.DB.prepare(
    `SELECT COALESCE(NULLIF(m.display_name, ''), NULLIF(u.name, ''), u.email) AS label,
            CASE WHEN m.role = 'editor' AND m.team_role = 'manager' THEN 'manager' WHEN m.role = 'viewer' AND m.team_role = 'analyst' THEN 'analyst' ELSE m.role END AS role
       FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?1 AND m.user_id = ?2`,
  ).bind(g.workspace.id, g.userId).first<{ label: string; role: string }>();
  const u = new URL('https://presence.internal/room');
  u.searchParams.set('u', g.userId); u.searchParams.set('label', m?.label ?? ''); u.searchParams.set('role', m?.role ?? g.role);
  const stub = env.PRESENCE.get(env.PRESENCE.idFromName(g.workspace.id));
  return stub.fetch(new Request(u.toString(), { headers: request.headers })) as unknown as Response;
};
