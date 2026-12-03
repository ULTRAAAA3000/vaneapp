/**
 * Chat reports, admin side (/admin → Chats).
 *
 * GET /api/admin/chat-reports               the reports, open ones first, each with the LAST 30 MESSAGES of that chat and who is who.
 *                                           That is all the admin ever sees of a conversation: only chats somebody reported.
 *                                           → { ok, open, reports: [{ id, chatId, reason, note, createdAt, resolvedAt, reporter, reported, reportedHandle, messages }] }
 * PUT /api/admin/chat-reports { id, resolved } mark a report as dealt with (or open it again)
 *
 * To act on a person, hide their profile in /admin → Profiles, or switch the Messages module off in /admin → Modules.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { listReports, NEEDS_MIGRATION, setReportResolved } from '../lib/chat';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { isMissingTable } from '../lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  try {
    const reports = await listReports(env);
    return json({ ok: true, open: reports.filter((r) => r.resolvedAt === null).length, reports });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id) || typeof b.resolved !== 'boolean') return fail(400, 'Send id and resolved: true or false.');
  try {
    if (!(await setReportResolved(env, b.id, b.resolved))) return fail(404, 'No such report.');
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
  await audit(env, request, b.resolved ? 'chat-report.resolve' : 'chat-report.reopen', b.id);
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
