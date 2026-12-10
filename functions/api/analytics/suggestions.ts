/**
 * GET  /api/analytics/suggestions            → { ideas, plan, styleCard, findings }      Analytics Pro
 * POST /api/analytics/suggestions { kind: 'repackage' | 'evergreen', postId }
 *      → { ok, draftId, already? }            saves the idea as a DRAFT (nothing is scheduled or published)
 *        409 drafts_full when the 5 draft slots are taken (an older draft is never deleted to make room)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { isAnalyticsPro } from '../lib/analyticsdata';
import { crossOriginViolation, fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { DRAFTS_MAX, listDrafts, saveDraft } from '../lib/postdrafts';
import { loadSuggestions } from '../lib/suggestions';
import { nowSeconds } from '../lib/usage';
import { safeZone } from '../lib/perfcore';

async function zoneOf(env: Env, userId: string): Promise<string> {
  const row = await env.DB.prepare('SELECT timezone FROM users WHERE id = ?1').bind(userId).first<{ timezone: string | null }>().catch(() => null);
  return safeZone(row?.timezone);
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const now = nowSeconds();
  if (!(await isAnalyticsPro(env, auth.userId, now))) return failCode(402, 'pro_required', 'Ideas for what to post next are part of Analytics Pro.');
  try {
    const s = await loadSuggestions(env, auth.userId, now, await zoneOf(env, auth.userId));
    return json({ ok: true, ideas: s.ideas, plan: s.plan, styleCard: s.styleCard, findings: { enough: s.findings.enough, measured: s.findings.measured, need: s.findings.need } });
  } catch {
    return json({ ok: true, ideas: [], plan: { slots: [], personal: false, hints: [], gaps: [], timeZone: 'UTC' }, styleCard: '', findings: { enough: false, measured: 0, need: 8 } });
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const xo = crossOriginViolation(request);
  if (xo) return xo;
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const now = nowSeconds();
  if (!(await isAnalyticsPro(env, auth.userId, now))) return failCode(402, 'pro_required', 'Ideas for what to post next are part of Analytics Pro.');
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || (b.kind !== 'repackage' && b.kind !== 'evergreen') || typeof b.postId !== 'string' || b.postId.length > 64) return fail(400, 'kind and postId are required.');
  // The text comes from the server's own idea, never from the browser: the person can only pick one of the ideas that were offered.
  const s = await loadSuggestions(env, auth.userId, now, await zoneOf(env, auth.userId));
  const idea = s.ideas.find((x) => x.kind === b.kind && x.postId === b.postId);
  if (!idea) return failCode(404, 'idea_gone', 'This idea is no longer available. Reload the page.');
  const drafts = await listDrafts(env, auth.userId);
  const same = drafts.find((d) => d.content === idea.text);
  if (same) return json({ ok: true, draftId: same.id, already: true });
  if (drafts.length >= DRAFTS_MAX) return failCode(409, 'drafts_full', `You already have ${DRAFTS_MAX} drafts. Delete or post one first; no draft is removed for you.`);
  const id = await saveDraft(env, auth.userId, null, idea.text, idea.channels.map((c) => c.id), null);
  return json({ ok: true, draftId: id, trimmed: idea.trimmed }, 201);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
