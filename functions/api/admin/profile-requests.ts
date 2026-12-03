/**
 * Promotion applications and profile reports, admin side (/admin → Profiles, the two lists above the profiles).
 *
 * GET /api/admin/profile-requests    { applications: { pending, recent }, reports } — pending applications (oldest first), the last decided ones,
 *                                    and the open reports (newest first, with how many open reports that profile has in all)
 * PUT /api/admin/profile-requests
 *   { kind: "application", id, action: "approve", pin?: boolean, pinDays?: number|null, pinRank?: number, verified?: boolean }
 *       approve: the author joins the promotion program (the star), the profile is pinned (unless pin is false; pinDays null = no end) and gets the check mark when verified is true
 *   { kind: "application", id, action: "reject", reply? }      reject: the author sees the reply and may send another application
 *   { kind: "report", id, action: "dismiss" | "hide" }         dismiss: nothing to do · hide: the profile leaves the public pages and every open report about it is closed
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { clean, MAX_REPLY, REPORT_REASONS } from '../lib/applications';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { parsePromoPatch, setPromo, type PromoPatch } from '../lib/profilepromo';

interface AppRow {
  id: string; user_id: string; proof_url: string; screenshot_key: string | null; message: string; status: string; reply: string;
  created_at: number; decided_at: number | null; handle: string | null; name: string | null; email: string;
}
interface ReportRow {
  id: string; profile_user_id: string; reason: string; details: string; created_at: number; handle: string | null; name: string | null; open_for_profile: number;
}

const application = (r: AppRow) => ({
  id: r.id,
  userId: r.user_id,
  handle: r.handle,
  name: r.name,
  email: r.email,
  proofUrl: r.proof_url,
  screenshotUrl: r.screenshot_key ? `/api/media/${r.screenshot_key}` : null,
  message: r.message,
  status: r.status,
  reply: r.reply,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
});

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const appSql = `SELECT a.id, a.user_id, a.proof_url, a.screenshot_key, a.message, a.status, a.reply, a.created_at, a.decided_at, p.handle, p.name, u.email
                    FROM promo_applications a JOIN users u ON u.id = a.user_id LEFT JOIN profiles p ON p.user_id = a.user_id`;
  try {
    const [pending, recent, reports] = await env.DB.batch([
      env.DB.prepare(`${appSql} WHERE a.status = 'pending' ORDER BY a.created_at ASC LIMIT 100`),
      env.DB.prepare(`${appSql} WHERE a.status != 'pending' ORDER BY a.decided_at DESC LIMIT 15`),
      env.DB.prepare(
        `SELECT r.id, r.profile_user_id, r.reason, r.details, r.created_at, p.handle, p.name,
                (SELECT COUNT(*) FROM profile_reports x WHERE x.profile_user_id = r.profile_user_id AND x.status = 'open') AS open_for_profile
           FROM profile_reports r LEFT JOIN profiles p ON p.user_id = r.profile_user_id
          WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 100`,
      ),
    ]);
    return json({
      ok: true,
      applications: { pending: (pending.results as unknown as AppRow[]).map(application), recent: (recent.results as unknown as AppRow[]).map(application) },
      reports: (reports.results as unknown as ReportRow[]).map((r) => ({
        id: r.id,
        userId: r.profile_user_id,
        handle: r.handle,
        name: r.name,
        reason: r.reason,
        reasonLabel: REPORT_REASONS[r.reason] ?? r.reason,
        details: r.details,
        createdAt: r.created_at,
        openForProfile: r.open_for_profile,
      })),
    });
  } catch (err) {
    console.error('admin profile-requests list failed', err instanceof Error ? err.message : 'unknown');
    return fail(503, 'The promotion tables are missing. Run: npm run db:migrate:authors');
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'id is required.');

  if (b.kind === 'application') {
    const row = await env.DB.prepare('SELECT user_id, status FROM promo_applications WHERE id = ?1').bind(b.id).first<{ user_id: string; status: string }>();
    if (!row) return fail(404, 'No such application.');
    if (row.status !== 'pending') return fail(409, 'This application was already decided.');

    if (b.action === 'reject') {
      const reply = clean(b.reply, MAX_REPLY);
      await env.DB.prepare(`UPDATE promo_applications SET status = 'rejected', reply = ?2, decided_at = unixepoch() WHERE id = ?1 AND status = 'pending'`).bind(b.id, reply).run();
      await audit(env, request, 'profile.application.reject', b.id, { userId: row.user_id });
      return json({ ok: true });
    }
    if (b.action === 'approve') {
      const patch: Record<string, unknown> = { participant: true };   // approved = in the promotion program (the star on the Authors page)
      if (b.pin !== false) {
        patch.pinned = true;
        patch.pinDays = b.pinDays === undefined ? null : b.pinDays;
        if (b.pinRank !== undefined) patch.pinRank = b.pinRank;
      }
      if (b.verified === true) patch.verified = true;
      const v = parsePromoPatch(patch);
      if (!v.ok) return fail(400, v.error);
      const promo: PromoPatch = v.patch;
      const res = await env.DB.prepare(`UPDATE promo_applications SET status = 'approved', decided_at = unixepoch() WHERE id = ?1 AND status = 'pending'`).bind(b.id).run();
      if (!res.meta.changes) return fail(409, 'This application was already decided.');
      await setPromo(env, row.user_id, promo);
      await audit(env, request, 'profile.application.approve', b.id, { userId: row.user_id, ...promo });
      return json({ ok: true });
    }
    return fail(400, 'action must be approve or reject.');
  }

  if (b.kind === 'report') {
    const row = await env.DB.prepare('SELECT profile_user_id, status FROM profile_reports WHERE id = ?1').bind(b.id).first<{ profile_user_id: string; status: string }>();
    if (!row) return fail(404, 'No such report.');
    if (b.action === 'dismiss') {
      await env.DB.prepare(`UPDATE profile_reports SET status = 'dismissed', handled_at = unixepoch() WHERE id = ?1 AND status = 'open'`).bind(b.id).run();
      await audit(env, request, 'profile.report.dismiss', b.id, { userId: row.profile_user_id });
      return json({ ok: true });
    }
    if (b.action === 'hide') {
      await setPromo(env, row.profile_user_id, { hidden: true });
      await env.DB.prepare(`UPDATE profile_reports SET status = 'actioned', handled_at = unixepoch() WHERE profile_user_id = ?1 AND status = 'open'`).bind(row.profile_user_id).run();
      await audit(env, request, 'profile.report.hide', b.id, { userId: row.profile_user_id });
      return json({ ok: true });
    }
    return fail(400, 'action must be dismiss or hide.');
  }
  return fail(400, 'kind must be application or report.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
