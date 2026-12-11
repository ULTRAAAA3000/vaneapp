/**
 * Experiments: one idea, two versions, compared by day-one reactions once both are out (lib/workspaceexperiments.ts).
 * GET    /api/cowork/experiments                                              → { experiments }       (everybody; only posts the member may see are listed)
 * POST   /api/cowork/experiments { name, aLabel, bLabel, question? }          → { id }                (owner, editor)
 * POST   /api/cowork/experiments { action: 'add', experimentId, itemId, variant: 'a'|'b' }             puts a workspace post in a side (its author or the owner)
 * POST   /api/cowork/experiments { action: 'remove', itemId }                 takes a post out
 * DELETE /api/cowork/experiments?id=                                          (owner, editor)
 * The posts stay ordinary workspace posts: nothing here posts or schedules anything.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { allowedChannels, requireWorkspace } from '../lib/workspace';
import { mayOpenAnalytics } from '../lib/workspaceanalytics';
import { mayRemove, NOT_YOURS } from '../lib/workspacerights';
import { canSee, getItem, mayTouch } from '../lib/workspaceitems';
import { createExperiment, deleteExperiment, linkItem, listExperiments, unlinkItem } from '../lib/workspaceexperiments';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  try {
    const allowed = await allowedChannels(env, g.workspace.id, g.userId, g.role);
    const all = await listExperiments(env, g.workspace.id);
    // a member limited to some channels never sees the text of a post on others
    const visible = allowed === null ? null : new Set((await Promise.all(all.flatMap((e) => e.items).map(async (it) => ((await getItem(env, g.workspace.id, it.id).then((x) => x && canSee(x, g.userId, allowed))) ? it.id : null)))).filter((x): x is string => !!x));
    // The reactions are the owner's numbers (Analytics). They are shown only to a role that may open Analytics, and (for a member limited to some channels)
    // only where every post of the experiment is one they may see: a median must never be made of posts the person is not allowed to know about.
    const numbers = await mayOpenAnalytics(env, g.workspace.id, g.role);
    const shown = all.map((e) => {
      const mine = visible ? { ...e, items: e.items.filter((i) => visible.has(i.id)) } : e;
      const whole = !visible || e.items.every((i) => visible.has(i.id));
      if (numbers && whole) return mine;
      const hide = (s: typeof e.a) => ({ label: s.label, posts: s.posts, measured: 0, median: null });
      return { ...mine, a: hide(e.a), b: hide(e.b), items: mine.items.map((i) => ({ ...i, measured: false })), verdict: { state: 'hidden' as const, winner: null, gap: null, text: 'The results of an experiment come from Analytics, which is not open to your role or covers posts you cannot see. Ask the owner.' } };
    });
    return json({ ok: true, experiments: shown }, 200, { 'Cache-Control': 'no-store' });
  } catch { return fail(503, 'Experiments are not set up yet: run npm run db:migrate:workspace-experiments once.'); }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Bad request.');
  if (b.action === 'add' || b.action === 'remove') {
    if (typeof b.itemId !== 'string' || !UUID_RE.test(b.itemId)) return fail(400, 'Which post?');
    const item = await getItem(env, g.workspace.id, b.itemId);
    const allowed = await allowedChannels(env, g.workspace.id, g.userId, g.role);
    if (!item || !canSee(item, g.userId, allowed)) return fail(404, 'Post not found.');
    if (!mayTouch(item, g.userId, g.role)) return fail(403, 'Only the author of a post or the owner can put it in an experiment.');
    if (b.action === 'remove') return (await unlinkItem(env, g.workspace.id, item.id)) ? json({ ok: true }) : fail(404, 'It is not in an experiment.');
    if (typeof b.experimentId !== 'string' || !UUID_RE.test(b.experimentId)) return fail(400, 'Which experiment?');
    const r = await linkItem(env, g.workspace.id, b.experimentId, item.id, b.variant);
    if (r === 'ok') return json({ ok: true });
    return r === 'taken' ? fail(409, 'That post is already in another experiment.') : r === 'bad_variant' ? fail(400, 'Version A or B?') : fail(404, 'Experiment not found.');
  }
  const r = await createExperiment(env, g.workspace.id, g.userId, b);
  return r.ok ? json({ ok: true, id: r.id }, 201) : fail(400, r.error);
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UUID_RE.test(id)) return fail(400, 'Which experiment?');
  if (!(await mayRemove(env, 'workspace_experiments', g.workspace.id, id, g.userId, g.role))) return fail(403, NOT_YOURS);
  return (await deleteExperiment(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, DELETE');
