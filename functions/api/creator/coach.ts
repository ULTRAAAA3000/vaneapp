/**
 * The Weekly Coach: a plan for the week built from the person's OWN results.
 * GET  /api/creator/coach?week=YYYY-MM-DD&tz=Europe/Kyiv → { week, tz, now, before, best, hints, gaps, deals, plan | null, ai }
 *      `now`/`before` = the last 7 days against the 7 before (posts, views, reactions); `best` = the best hours; `plan` = the saved plan of that week.
 * POST /api/creator/coach { week, tz?, focus? }          → { plan, ai }   writes seven post ideas with the AI tool "plan" (one AI credit of THEIR OWN
 *      account, exactly like /api/ai) and keeps them; errors of the AI (no credits, rate limit) are passed on unchanged.
 * DELETE /api/creator/coach?week=                         → forgets the saved plan of that week
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { requireCreator } from '../lib/creatorpass';
import { getKit, listDeals } from '../lib/creator';
import { loadSuggestions, TEXT_NETWORKS } from '../lib/suggestions';
import { listPostResults } from '../lib/analyticsdata';
import { safeZone, zoned } from '../lib/perfcore';
import { onRequestPost as aiPost } from '../ai/index';

const DAY = 86400;
const NO_STORE = { 'Cache-Control': 'no-store' };
const WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;

interface PlanItem { day: number; text: string; hour: number }
interface Plan { week: string; focus: string; items: PlanItem[]; createdAt: number; runs?: number }
/** Writing a plan costs tokens: the same request twice within this time (a double click) returns the saved plan, and a week can be written at most this many times */
const SAME_WITHIN = 600;
const MAX_RUNS = 4;

/** A week must be a real date near today, so nobody fills the table with far-away weeks. */
function weekOk(w: string | null, at: number): w is string {
  if (!w || !WEEK_RE.test(w)) return false;
  const t = Date.parse(`${w}T00:00:00Z`) / 1000;
  return Number.isFinite(t) && Math.abs(t - at) < 21 * DAY;
}

async function savedPlan(env: Env, userId: string, week: string): Promise<Plan | null> {
  try {
    const r = await env.DB.prepare('SELECT plan FROM creator_weeks WHERE user_id = ?1 AND week_start = ?2').bind(userId, week).first<{ plan: string }>();
    return r ? (JSON.parse(r.plan) as Plan) : null;
  } catch { return null; }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const url = new URL(request.url);
  const at = Math.floor(Date.now() / 1000);
  const week = url.searchParams.get('week');
  if (!weekOk(week, at)) return fail(400, 'Which week?');
  const tz = safeZone(url.searchParams.get('tz'));
  const rows = await listPostResults(env, g.userId, at - 14 * DAY, 400).catch(() => []);
  const sum = (from: number, to: number): { posts: number; views: number; reactions: number } => {
    const part = rows.filter((r) => r.sent_at >= from && r.sent_at < to);
    return { posts: part.length, views: part.reduce((a, r) => a + (r.views ?? 0), 0), reactions: part.reduce((a, r) => a + (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0), 0) };
  };
  let hints: string[] = [], gaps: { name: string; type: string; days: number | null }[] = [], best: { weekday: number; hour: number }[] = [];
  try {
    const s = await loadSuggestions(env, g.userId, at, tz);
    hints = s.plan.hints.slice(0, 4);
    gaps = s.plan.gaps.slice(0, 4).map((x) => ({ name: x.channel.name, type: x.channel.type, days: x.days }));
    best = s.plan.slots.slice(0, 5).map((x) => { const z = zoned(x.at, tz); return { weekday: z.weekday, hour: z.hour }; });
  } catch { /* the plan still works without hints */ }
  const deals = (await listDeals(env, g.userId).catch(() => []))
    .filter((d) => !['paid', 'lost', 'lead'].includes(d.stage))
    .flatMap((d) => d.deliverables.filter((x) => !x.done).map((x) => ({ brand: d.brand, text: x.text, dueAt: d.dueAt })))
    .filter((x) => x.dueAt === null || x.dueAt < at + 9 * DAY)
    .slice(0, 6);
  return json({ ok: true, week, tz, now: sum(at - 7 * DAY, at + 1), before: sum(at - 14 * DAY, at - 7 * DAY), best, hints, gaps, deals, plan: await savedPlan(env, g.userId, week) }, 200, NO_STORE);
};

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx;
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const parsed = await readJson(request.clone(), 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  const at = Math.floor(Date.now() / 1000);
  if (!isRecord(b) || !weekOk(typeof b.week === 'string' ? b.week : null, at)) return fail(400, 'Which week?');
  const week = b.week as string;
  const tz = safeZone(typeof b.tz === 'string' ? b.tz : null);
  const focus = typeof b.focus === 'string' ? b.focus.replace(/\s+/g, ' ').trim().slice(0, 240) : '';

  const saved = await savedPlan(env, g.userId, week);
  if (saved && saved.focus === focus && at - saved.createdAt < SAME_WITHIN) return json({ ok: true, plan: saved, ai: null, cached: true }, 200, NO_STORE);
  if ((saved?.runs ?? (saved ? 1 : 0)) >= MAX_RUNS) return json({ ok: false, code: 'plan_limit', error: `This week's plan has been written ${MAX_RUNS} times already. Edit the ideas you have, or come back next week.` }, 429, NO_STORE);

  const kit = await getKit(env, g.userId).catch(() => null);
  let hints: string[] = [], hour = 10;
  try {
    const s = await loadSuggestions(env, g.userId, at, tz);
    hints = s.plan.hints.slice(0, 2);
    if (s.plan.slots[0]) hour = zoned(s.plan.slots[0].at, tz).hour;
  } catch { /* fine */ }
  const { results: chans } = await env.DB.prepare('SELECT type FROM channels WHERE user_id = ?1 AND is_active = 1').bind(g.userId).all<{ type: string }>();
  const networks = [...new Set(chans.map((c) => c.type).filter((t) => TEXT_NETWORKS.includes(t)))].slice(0, 6);
  const topic = [
    kit?.niche ? `Niche: ${kit.niche}.` : '',
    focus ? `This week the person wants to focus on: ${focus}.` : 'Choose angles that fit a creator who works with brands and an audience.',
    hints.length ? `What has worked for them before: ${hints.join(' ')}` : '',
  ].filter(Boolean).join(' ').slice(0, 700);

  const headers = new Headers(request.headers);
  headers.delete('content-length');
  headers.set('content-type', 'application/json');
  const res = await aiPost({ ...ctx, request: new Request(request.url, { method: 'POST', headers, body: JSON.stringify({ tool: 'plan', text: topic, networks, compact: true }) }) as typeof ctx.request });
  const out = (await res.json().catch(() => null)) as { ok?: boolean; items?: { day: number; text: string }[]; ai?: unknown; error?: string; code?: string } | null;
  if (!res.ok || !out || !Array.isArray(out.items)) {
    const wait = res.headers.get('retry-after');
    return json(out ?? { ok: false, error: 'The AI did not answer. Try again.' }, res.ok ? 502 : res.status, wait ? { 'Retry-After': wait } : {});
  }
  const plan: Plan = { week, focus, items: out.items.filter((x) => Number.isInteger(x.day) && x.day >= 0 && x.day < 7 && typeof x.text === 'string').map((x) => ({ day: x.day, text: x.text, hour })), createdAt: at, runs: (saved?.runs ?? (saved ? 1 : 0)) + 1 };
  await env.DB
    .prepare('INSERT INTO creator_weeks (user_id, week_start, plan, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(user_id, week_start) DO UPDATE SET plan = excluded.plan, created_at = excluded.created_at')
    .bind(g.userId, week, JSON.stringify(plan), at).run();
  // keep only the last 8 weeks
  await env.DB.prepare('DELETE FROM creator_weeks WHERE user_id = ?1 AND week_start NOT IN (SELECT week_start FROM creator_weeks WHERE user_id = ?1 ORDER BY week_start DESC LIMIT 8)').bind(g.userId).run();
  return json({ ok: true, plan, ai: out.ai ?? null });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireCreator(request, env);
  if (!g.ok) return g.response;
  const week = new URL(request.url).searchParams.get('week');
  if (!week || !WEEK_RE.test(week)) return fail(400, 'Which week?');
  await env.DB.prepare('DELETE FROM creator_weeks WHERE user_id = ?1 AND week_start = ?2').bind(g.userId, week).run();
  return json({ ok: true });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, DELETE');
