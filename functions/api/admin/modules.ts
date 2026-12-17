/**
 * GET    /api/admin/modules                  → { modules: [{ id, name, group, about, enforced, preview, enabled }], exceptions: [{ userId, email, name, addedAt }] }
 * PUT    /api/admin/modules  { id, stage: 'closed'|'beta'|'released' } → moves a closed preview between hidden, open with the Beta label, and open without it
 * PUT    /api/admin/modules  { id, enabled } → switches one module on or off for everybody (the cowork module also puts its plan on sale / takes it off)
 * POST   /api/admin/modules  { email }       → puts the account with this e-mail on the exceptions list: the switches do not apply to it (400 not an e-mail, 404 no such account)
 * DELETE /api/admin/modules?userId=          → takes the account off the list
 * The exceptions are for trying a module that is off for everybody else (lib/moduleexceptions.ts).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { disabledModules, isModuleId, isStage, MODULES, setModule, setStage, stagesOf } from '../lib/modules';
import { addModuleException, moduleExceptions, removeModuleException } from '../lib/moduleexceptions';
import { invalidateSettings } from '../lib/settings';
import { COWORK_PLAN } from '../lib/coworkaccess';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  invalidateSettings();
  const off = new Set(await disabledModules(env));
  const stages = await stagesOf(env);
  return json({
    ok: true,
    modules: MODULES.map((m) => ({ id: m.id, name: m.name, group: m.group, about: m.about, enforced: m.api.length > 0, preview: Boolean(m.preview), stage: stages[m.id] ?? null, enabled: !off.has(m.id) })),
    exceptions: await moduleExceptions(env),
  });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || !isModuleId(b.id)) return fail(404, 'Unknown module.');
  if (b.stage !== undefined) {
    if (!isStage(b.stage)) return fail(400, 'stage must be closed, beta or released.');
    const e2 = await setStage(env, b.id, b.stage);
    if (e2) return fail(400, e2);
    await audit(env, request, 'module.stage', b.id, { stage: b.stage });
    return json({ ok: true, id: b.id, stage: b.stage, enabled: b.stage !== 'closed' });
  }
  if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
  const err = await setModule(env, b.id, b.enabled);
  if (err) return fail(500, err);
  if (b.id === 'cowork') {
    // One switch launches Cowork: the plan shows on /pricing and can be bought; closing it hides the plan again (existing subscribers keep it).
    try {
      await env.DB.prepare('UPDATE plans SET is_public = ?, is_active = ?, coming_soon = 0, updated_at = unixepoch() WHERE id = ?')
        .bind(b.enabled ? 1 : 0, b.enabled ? 1 : 0, COWORK_PLAN).run();
    } catch { return fail(500, 'The module switched, but the Cowork plan could not be updated.'); }
  }
  await audit(env, request, b.enabled ? 'module.enable' : 'module.disable', b.id, {});
  return json({ ok: true, id: b.id, enabled: b.enabled });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.email !== 'string') return fail(400, 'Enter the e-mail of the account.');
  const r = await addModuleException(env, b.email);
  if (!r.ok) return fail(r.status, r.error);
  if (r.added) await audit(env, request, 'module.except', r.exception.email, {});
  return json({ ok: true, exception: r.exception, added: r.added });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const userId = new URL(request.url).searchParams.get('userId') ?? '';
  if (!userId || userId.length > 64) return fail(400, 'Which account?');
  const who = (await moduleExceptions(env)).find((e) => e.userId === userId);
  if (!who || !(await removeModuleException(env, userId))) return fail(404, 'This account is not on the list.');
  await audit(env, request, 'module.unexcept', who.email, {});
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT, POST, DELETE');
