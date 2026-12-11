/**
 * Brand rules (lib/workspacebrand.ts): tone, words to avoid, hashtags every post needs. They warn; they never block.
 * GET   /api/cowork/brand                         → { brand }                (everybody)
 * PATCH /api/cowork/brand { tone?, banned?, requiredTags? }   → owner only   (banned / requiredTags: an array, or text split by commas and new lines)
 * POST  /api/cowork/brand { text }                → { issues }               (everybody who can see the workspace): what in this text breaks a rule
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { checkText, getBrand, readBrand, saveBrand, TEXT_MAX } from '../lib/workspacebrand';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  return json({ ok: true, brand: await getBrand(env, g.workspace.id) }, 200, { 'Cache-Control': 'no-store' });
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.data)) return fail(400, 'Bad request.');
  const b = readBrand(parsed.data);
  if (typeof b === 'string') return fail(400, b);
  try { await saveBrand(env, g.workspace.id, b); } catch { return fail(503, 'Brand rules are not set up yet: run npm run db:migrate:workspace-brand once.'); }
  return json({ ok: true, brand: b });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, TEXT_MAX + 512);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.data) || typeof parsed.data.text !== 'string' || parsed.data.text.length > TEXT_MAX) return fail(400, 'Send the text to check.');
  return json({ ok: true, issues: checkText(await getBrand(env, g.workspace.id), parsed.data.text) }, 200, { 'Cache-Control': 'no-store' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PATCH, POST');
