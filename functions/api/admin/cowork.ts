/**
 * GET /api/admin/cowork                          → { launch: {...checklist}, workspaces: [{ id, name, owner, plan, members, invites, seats, extraSeats, frozen, createdAt }] }
 * PUT /api/admin/cowork { workspaceId, extraSeats } → grants 0–5 seats on top of the 5 included (404 no such workspace, 400 out of range)
 * Opening Cowork for everybody is the "Cowork" switch in Modules (it also puts the plan on sale); this page shows whether everything else is ready.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { billingEnabled } from '../lib/billing';
import { COWORK_PLAN, isFrozen } from '../lib/coworkaccess';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { emailStatus } from '../lib/mail';
import { disabledModules } from '../lib/modules';
import { invalidateSettings } from '../lib/settings';
import { seatLimit, SEATS_INCLUDED, SEATS_MAX } from '../lib/workspace';

interface Row { id: string; name: string; extra_seats: number; created_at: number; owner_id: string; email: string; members: number; invites: number }

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  invalidateSettings();
  const open = !(await disabledModules(env)).includes('cowork');
  const plan = await env.DB.prepare('SELECT is_public, is_active, coming_soon, price_cents FROM plans WHERE id = ?1').bind(COWORK_PLAN)
    .first<{ is_public: number; is_active: number; coming_soon: number; price_cents: number }>().catch(() => null);
  const rows = await env.DB.prepare(
    `SELECT w.id, w.name, w.extra_seats, w.created_at, w.owner_id, u.email,
            (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = w.id) AS members,
            (SELECT COUNT(*) FROM workspace_invites i WHERE i.workspace_id = w.id AND i.expires_at > unixepoch()) AS invites
       FROM workspaces w JOIN users u ON u.id = w.owner_id ORDER BY w.created_at DESC LIMIT 200`,
  ).all<Row>().then((r) => r.results ?? []).catch(() => [] as Row[]);
  const workspaces = [];
  for (const w of rows) {
    workspaces.push({ id: w.id, name: w.name, owner: w.email, members: w.members, invites: w.invites, seats: seatLimit(w.extra_seats), extraSeats: w.extra_seats, frozen: await isFrozen(env, w.owner_id), createdAt: w.created_at });
  }
  return json({
    ok: true,
    launch: {
      moduleOpen: open,
      planOnSale: Boolean(plan && plan.is_public && plan.is_active && !plan.coming_soon && plan.price_cents > 0),
      priceCents: plan?.price_cents ?? 0,
      billing: billingEnabled(env),
      email: emailStatus(env).enabled,
      seatsIncluded: SEATS_INCLUDED,
      seatsMax: SEATS_MAX,
    },
    workspaces,
  });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.workspaceId !== 'string' || b.workspaceId.length > 64) return fail(400, 'Which workspace?');
  if (typeof b.extraSeats !== 'number' || !Number.isInteger(b.extraSeats) || b.extraSeats < 0 || b.extraSeats > SEATS_MAX - SEATS_INCLUDED) return fail(400, `Extra seats: a whole number from 0 to ${SEATS_MAX - SEATS_INCLUDED}.`);
  const members = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = ?1').bind(b.workspaceId).first<{ n: number }>();
  if (b.extraSeats + SEATS_INCLUDED < (members?.n ?? 0)) return fail(409, 'There are more members than that. Remove members first.');
  const r = await env.DB.prepare('UPDATE workspaces SET extra_seats = ?1 WHERE id = ?2').bind(b.extraSeats, b.workspaceId).run();
  if (!r.meta.changes) return fail(404, 'No such workspace.');
  await audit(env, request, 'cowork.seats', b.workspaceId, { extraSeats: b.extraSeats });
  return json({ ok: true, seats: seatLimit(b.extraSeats) });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
