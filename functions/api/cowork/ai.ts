/**
 * The dashboard's AI inside the workspace (the same tools, the same credits as /api/ai: a person spends THEIR OWN credits, the workspace has none).
 *
 * GET  /api/cowork/ai   → what /api/ai says: { available, tools, ai: { remaining … } }       (people who may edit)
 * POST /api/cowork/ai   { tool, text, tone?, networks?, lang? }  → exactly what /api/ai answers
 *
 * Only the tools that work on the text in front of you are open here: clean, hashtags, tone, hook, cta, reformat, generate, review, translate,
 * repurpose, plan. The ones that read the person's own account history (winners, ideas) stay in their own dashboard.
 * For the tools that WRITE new text (generate, hook, cta, plan) the workspace's brand rules (tone, words to avoid, hashtags) are added as instructions.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { inputLimit, isAiTool } from '../lib/ai';
import { failCode, isRecord, readJson } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { getBrand } from '../lib/workspacebrand';
import { onRequestGet as aiGet, onRequestPost as aiPost } from '../ai/index';

export const OPEN_TOOLS = ['clean', 'hashtags', 'tone', 'hook', 'cta', 'reformat', 'generate', 'review', 'translate', 'repurpose', 'plan'];
const WRITING = ['generate', 'hook', 'cta', 'plan'];

export const onRequestGet: PagesFunction<Env> = async (ctx) => {
  const g = await requireWorkspace(ctx.request, ctx.env, 'edit');
  if (!g.ok) return g.response;
  return aiGet(ctx);
};

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const g = await requireWorkspace(ctx.request, ctx.env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(ctx.request.clone(), 16_384);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || !isAiTool(b.tool) || !OPEN_TOOLS.includes(b.tool)) return failCode(400, 'invalid_tool', 'That AI tool is not available in the workspace.');
  let text = typeof b.text === 'string' ? b.text : '';
  if (WRITING.includes(b.tool) && text.trim()) {
    const brand = await getBrand(ctx.env, g.workspace.id);
    const rules = [
      brand.tone ? `tone: ${brand.tone}` : '',
      brand.banned.length ? `never use these words: ${brand.banned.join(', ')}` : '',
      brand.requiredTags.length ? `include these hashtags: ${brand.requiredTags.join(' ')}` : '',
    ].filter(Boolean).join('; ');
    const extra = rules ? `\n\n[House rules of this team, follow them without mentioning them — ${rules}]` : '';
    if (extra && text.trim().length + extra.length <= inputLimit(b.tool)) text = text.trim() + extra;
  }
  const headers = new Headers(ctx.request.headers);
  headers.delete('content-length');
  const next = new Request(ctx.request.url, { method: 'POST', headers, body: JSON.stringify({ ...b, text }) });
  return aiPost({ ...ctx, request: next as typeof ctx.request });
};

export const onRequest: PagesFunction<Env> = async () => new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), { status: 405, headers: { 'Content-Type': 'application/json', Allow: 'GET, POST' } });
