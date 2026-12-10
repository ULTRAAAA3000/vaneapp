/**
 * GET   /api/cowork/prefs → { email, telegram, telegramLinked }   how the account is told about its workspace (everybody in it)
 * PATCH /api/cowork/prefs { email?, telegram? }
 * Telegram goes through the Analytics bot: link it in Analytics → Bot first.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { botByUser, type BotEnv } from '../lib/analyticsbot';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';

async function read(env: Env, wsId: string, userId: string): Promise<Response> {
  const m = await env.DB.prepare('SELECT notify_email, notify_telegram FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(wsId, userId).first<{ notify_email: number; notify_telegram: number }>();
  const bot = await botByUser(env as unknown as BotEnv, userId).catch(() => null);
  return json({ ok: true, email: m?.notify_email === 1, telegram: m?.notify_telegram === 1, telegramLinked: Boolean(bot) });
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  return g.ok ? read(env, g.workspace.id, g.userId) : g.response;
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 512);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || (b.email !== undefined && typeof b.email !== 'boolean') || (b.telegram !== undefined && typeof b.telegram !== 'boolean') || (b.email === undefined && b.telegram === undefined)) return fail(400, 'email and telegram are true or false.');
  if (b.email !== undefined) await env.DB.prepare('UPDATE workspace_members SET notify_email = ?3 WHERE workspace_id = ?1 AND user_id = ?2').bind(g.workspace.id, g.userId, b.email ? 1 : 0).run();
  if (b.telegram !== undefined) await env.DB.prepare('UPDATE workspace_members SET notify_telegram = ?3 WHERE workspace_id = ?1 AND user_id = ?2').bind(g.workspace.id, g.userId, b.telegram ? 1 : 0).run();
  return read(env, g.workspace.id, g.userId);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PATCH');
