/**
 * POST /api/admin/inbox-bot { action: 'setup' } → points the Vane Inbox bot's webhook at this site and sets its command menu
 *                           { action: 'info' }  → what Telegram currently has (url, pending updates, last error)
 * Needs INBOX_BOT_TOKEN and INBOX_BOT_SECRET on the Pages project.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { callJson } from '../lib/httpcall';

const MENU: [string, string, string][] = [['status', 'What is waiting in your Inbox', 'Что ждёт ответа'], ['stop', 'Pause the alerts', 'Пауза'], ['resume', 'Turn the alerts on', 'Включить'], ['unlink', 'Disconnect this chat', 'Отключить чат'], ['help', 'All commands', 'Все команды']];

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  if (!env.INBOX_BOT_TOKEN || !env.INBOX_BOT_SECRET) return fail(409, 'Add INBOX_BOT_TOKEN and INBOX_BOT_SECRET to the Pages project first (Settings → Variables and secrets), then deploy again.');
  const parsed = await readJson(request, 512);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  const api = (method: string): string => `https://api.telegram.org/bot${env.INBOX_BOT_TOKEN}/${method}`;
  if (b.action === 'info') {
    const r = await callJson<{ result?: { url?: string; pending_update_count?: number; last_error_message?: string } }>(api('getWebhookInfo'));
    if (!r.ok) return fail(502, 'Telegram did not answer. Check INBOX_BOT_TOKEN.');
    const w = r.data?.result ?? {};
    return json({ ok: true, url: w.url || '', pending: w.pending_update_count ?? 0, lastError: w.last_error_message || '' });
  }
  if (b.action === 'setup') {
    const url = `${new URL(request.url).origin}/api/telegram/inbox`;
    const hook = await callJson<{ ok?: boolean }>(api('setWebhook'), { method: 'POST', json: { url, secret_token: env.INBOX_BOT_SECRET, allowed_updates: ['message'], drop_pending_updates: false } });
    if (!hook.ok) return fail(502, 'Telegram refused the webhook. Check INBOX_BOT_TOKEN.');
    await callJson(api('setMyCommands'), { method: 'POST', json: { commands: MENU.map(([command, description]) => ({ command, description })) } });
    await callJson(api('setMyCommands'), { method: 'POST', json: { commands: MENU.map(([command, , description]) => ({ command, description })), language_code: 'ru' } });
    await audit(env, request, 'inbox_bot.setup', url);
    return json({ ok: true, url });
  }
  return fail(400, 'Unknown action.');
};
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
