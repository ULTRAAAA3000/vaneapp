/**
 * Cowork workspace: tasks (who does what by when), campaigns (a named stretch of the calendar) and goals (a number to reach).
 * They belong to the workspace, not to a person. Nothing here posts anything.
 */
import type { Env } from '../../../types';
import { COLORS, type Color } from './workspaceideas';

export const TASKS_MAX = 500, CAMPAIGNS_MAX = 60, GOALS_MAX = 60, TASK_TITLE_MAX = 140, NOTES_MAX = 2000, NAME_MAX = 80;
export const TASK_STATUSES = ['todo', 'doing', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const dateOf = (v: unknown): string | null => {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
};
const colorOf = (v: unknown, d: Color = 'violet'): Color => ((COLORS as readonly string[]).includes(v as string) ? (v as Color) : d);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim().length <= max ? v.trim() : null);

export interface Task { id: string; title: string; notes: string; status: TaskStatus; assigneeId: string | null; assigneeEmail: string | null; due: string | null; itemId: string | null; campaignId: string | null; createdAt: number; updatedAt: number }
type TaskRow = { id: string; title: string; notes: string; status: TaskStatus; assignee_id: string | null; email: string | null; due: string | null; item_id: string | null; campaign_id: string | null; created_at: number; updated_at: number };
const toTask = (r: TaskRow): Task => ({ id: r.id, title: r.title, notes: r.notes, status: r.status, assigneeId: r.assignee_id, assigneeEmail: r.email, due: r.due, itemId: r.item_id, campaignId: r.campaign_id, createdAt: r.created_at, updatedAt: r.updated_at });
const T_SELECT = 'SELECT t.id, t.title, t.notes, t.status, t.assignee_id, u.email, t.due, t.item_id, t.campaign_id, t.created_at, t.updated_at FROM workspace_tasks t LEFT JOIN users u ON u.id = t.assignee_id';

export async function listTasks(env: Env, ws: string): Promise<Task[]> {
  const r = await env.DB.prepare(`${T_SELECT} WHERE t.workspace_id = ?1 ORDER BY CASE t.status WHEN 'done' THEN 1 ELSE 0 END, t.due IS NULL, t.due, t.created_at LIMIT ${TASKS_MAX}`).bind(ws).all<TaskRow>();
  return r.results.map(toTask);
}
export async function getTask(env: Env, ws: string, id: string): Promise<Task | null> {
  const r = await env.DB.prepare(`${T_SELECT} WHERE t.workspace_id = ?1 AND t.id = ?2`).bind(ws, id).first<TaskRow>();
  return r ? toTask(r) : null;
}
const isMember = async (env: Env, ws: string, userId: string): Promise<boolean> => !!(await env.DB.prepare('SELECT 1 AS x FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(ws, userId).first());
const campaignOk = async (env: Env, ws: string, id: string): Promise<boolean> => !!(await env.DB.prepare('SELECT 1 AS x FROM workspace_campaigns WHERE id = ?1 AND workspace_id = ?2').bind(id, ws).first());
const itemOk = async (env: Env, ws: string, id: string): Promise<boolean> => !!(await env.DB.prepare('SELECT 1 AS x FROM workspace_items WHERE id = ?1 AND workspace_id = ?2').bind(id, ws).first());

/** Reads the fields a task may carry. A string is an error text; null/'' for assignee, due, campaign, item clears them. */
async function readTask(env: Env, ws: string, b: Record<string, unknown>, partial: boolean): Promise<string | Partial<Record<'title' | 'notes' | 'status' | 'assignee_id' | 'due' | 'campaign_id' | 'item_id', string | null>>> {
  const out: Partial<Record<'title' | 'notes' | 'status' | 'assignee_id' | 'due' | 'campaign_id' | 'item_id', string | null>> = {};
  if (!partial || b.title !== undefined) { const t = text(b.title, TASK_TITLE_MAX); if (!t) return `Give the task a title of up to ${TASK_TITLE_MAX} characters.`; out.title = t; }
  if (b.notes !== undefined) { const n = text(b.notes, NOTES_MAX); if (n === null) return `Notes can be up to ${NOTES_MAX} characters.`; out.notes = n; }
  if (b.status !== undefined) { if (!(TASK_STATUSES as readonly string[]).includes(b.status as string)) return 'Unknown status.'; out.status = b.status as string; }
  if (b.due !== undefined) { if (b.due === null || b.due === '') out.due = null; else { const d = dateOf(b.due); if (!d) return 'The due date must look like 2026-12-31.'; out.due = d; } }
  if (b.assigneeId !== undefined) { if (b.assigneeId === null || b.assigneeId === '') out.assignee_id = null; else if (typeof b.assigneeId === 'string' && (await isMember(env, ws, b.assigneeId))) out.assignee_id = b.assigneeId; else return 'That person is not in the workspace.'; }
  if (b.campaignId !== undefined) { if (b.campaignId === null || b.campaignId === '') out.campaign_id = null; else if (typeof b.campaignId === 'string' && (await campaignOk(env, ws, b.campaignId))) out.campaign_id = b.campaignId; else return 'That campaign was not found.'; }
  if (b.itemId !== undefined) { if (b.itemId === null || b.itemId === '') out.item_id = null; else if (typeof b.itemId === 'string' && (await itemOk(env, ws, b.itemId))) out.item_id = b.itemId; else return 'That post was not found.'; }
  return out;
}

export async function createTask(env: Env, ws: string, by: string, b: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_tasks WHERE workspace_id = ?1').bind(ws).first<{ n: number }>();
  if ((n?.n ?? 0) >= TASKS_MAX) return { ok: false, error: `A workspace keeps up to ${TASKS_MAX} tasks. Delete finished ones first.` };
  const f = await readTask(env, ws, b, false);
  if (typeof f === 'string') return { ok: false, error: f };
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO workspace_tasks (id, workspace_id, title, notes, status, assignee_id, due, item_id, campaign_id, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(id, ws, f.title, f.notes ?? '', f.status ?? 'todo', f.assignee_id ?? null, f.due ?? null, f.item_id ?? null, f.campaign_id ?? null, by).run();
  return { ok: true, id };
}
export async function updateTask(env: Env, ws: string, id: string, b: Record<string, unknown>): Promise<boolean | string> {
  const f = await readTask(env, ws, b, true);
  if (typeof f === 'string') return f;
  const keys = Object.keys(f) as (keyof typeof f)[];
  if (!keys.length) return true;
  const sets = keys.map((k, i) => `${k} = ?${i + 3}`).join(', ');
  const r = await env.DB.prepare(`UPDATE workspace_tasks SET ${sets}, updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2`).bind(id, ws, ...keys.map((k) => f[k])).run();
  return (r.meta?.changes ?? 0) > 0;
}
export async function deleteTask(env: Env, ws: string, id: string): Promise<boolean> {
  return ((await env.DB.prepare('DELETE FROM workspace_tasks WHERE id = ?1 AND workspace_id = ?2').bind(id, ws).run()).meta?.changes ?? 0) > 0;
}

// ── campaigns and goals
export interface Campaign { id: string; name: string; color: Color; starts: string; ends: string; note: string }
export interface Goal { id: string; title: string; target: number; current: number; unit: string; due: string | null; campaignId: string | null }

export async function loadPlan(env: Env, ws: string): Promise<{ campaigns: Campaign[]; goals: Goal[] }> {
  const c = await env.DB.prepare(`SELECT id, name, color, starts, ends, note FROM workspace_campaigns WHERE workspace_id = ?1 ORDER BY starts LIMIT ${CAMPAIGNS_MAX}`).bind(ws).all<Campaign>();
  const g = await env.DB.prepare(`SELECT id, title, target, current, unit, due, campaign_id FROM workspace_goals WHERE workspace_id = ?1 ORDER BY created_at LIMIT ${GOALS_MAX}`).bind(ws).all<{ id: string; title: string; target: number; current: number; unit: string; due: string | null; campaign_id: string | null }>();
  return { campaigns: c.results, goals: g.results.map((r) => ({ id: r.id, title: r.title, target: r.target, current: r.current, unit: r.unit, due: r.due, campaignId: r.campaign_id })) };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9 ? Math.round(v) : null);

export async function saveCampaign(env: Env, ws: string, by: string, b: Record<string, unknown>, id?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const cur = id ? await env.DB.prepare('SELECT name, color, starts, ends, note FROM workspace_campaigns WHERE id = ?1 AND workspace_id = ?2').bind(id, ws).first<{ name: string; color: Color; starts: string; ends: string; note: string }>() : null;
  if (id && !cur) return { ok: false, error: 'Not found.' };
  const name = b.name === undefined && cur ? cur.name : text(b.name, NAME_MAX);
  if (!name) return { ok: false, error: `Give the campaign a name of up to ${NAME_MAX} characters.` };
  const starts = b.starts === undefined && cur ? cur.starts : dateOf(b.starts), ends = b.ends === undefined && cur ? cur.ends : dateOf(b.ends);
  if (!starts || !ends) return { ok: false, error: 'Dates must look like 2026-12-31.' };
  if (ends < starts) return { ok: false, error: 'A campaign cannot end before it starts.' };
  const note = b.note === undefined && cur ? cur.note : text(b.note ?? '', NOTES_MAX);
  if (note === null) return { ok: false, error: `Notes can be up to ${NOTES_MAX} characters.` };
  const color = colorOf(b.color, cur?.color ?? 'violet');
  if (id) { await env.DB.prepare('UPDATE workspace_campaigns SET name = ?3, color = ?4, starts = ?5, ends = ?6, note = ?7 WHERE id = ?1 AND workspace_id = ?2').bind(id, ws, name, color, starts, ends, note).run(); return { ok: true, id }; }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_campaigns WHERE workspace_id = ?1').bind(ws).first<{ n: number }>();
  if ((n?.n ?? 0) >= CAMPAIGNS_MAX) return { ok: false, error: `A workspace keeps up to ${CAMPAIGNS_MAX} campaigns.` };
  const nid = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO workspace_campaigns (id, workspace_id, name, color, starts, ends, note, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(nid, ws, name, color, starts, ends, note, by).run();
  return { ok: true, id: nid };
}

export async function saveGoal(env: Env, ws: string, by: string, b: Record<string, unknown>, id?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const cur = id ? await env.DB.prepare('SELECT title, target, current, unit, due, campaign_id FROM workspace_goals WHERE id = ?1 AND workspace_id = ?2').bind(id, ws).first<{ title: string; target: number; current: number; unit: string; due: string | null; campaign_id: string | null }>() : null;
  if (id && !cur) return { ok: false, error: 'Not found.' };
  const title = b.title === undefined && cur ? cur.title : text(b.title, NAME_MAX);
  if (!title) return { ok: false, error: `Give the goal a title of up to ${NAME_MAX} characters.` };
  const target = b.target === undefined && cur ? cur.target : num(b.target), current = b.current === undefined ? (cur?.current ?? 0) : num(b.current);
  if (target === null || current === null) return { ok: false, error: 'Target and progress must be whole numbers from 0.' };
  const unit = b.unit === undefined && cur ? cur.unit : text(b.unit ?? '', 24);
  if (unit === null) return { ok: false, error: 'The unit can be up to 24 characters.' };
  let due = cur?.due ?? null;
  if (b.due !== undefined) { if (b.due === null || b.due === '') due = null; else { due = dateOf(b.due); if (!due) return { ok: false, error: 'The date must look like 2026-12-31.' }; } }
  let campaign = cur?.campaign_id ?? null;
  if (b.campaignId !== undefined) { if (b.campaignId === null || b.campaignId === '') campaign = null; else if (typeof b.campaignId === 'string' && (await campaignOk(env, ws, b.campaignId))) campaign = b.campaignId; else return { ok: false, error: 'That campaign was not found.' }; }
  if (id) { await env.DB.prepare('UPDATE workspace_goals SET title = ?3, target = ?4, current = ?5, unit = ?6, due = ?7, campaign_id = ?8 WHERE id = ?1 AND workspace_id = ?2').bind(id, ws, title, target, current, unit, due, campaign).run(); return { ok: true, id }; }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_goals WHERE workspace_id = ?1').bind(ws).first<{ n: number }>();
  if ((n?.n ?? 0) >= GOALS_MAX) return { ok: false, error: `A workspace keeps up to ${GOALS_MAX} goals.` };
  const nid = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO workspace_goals (id, workspace_id, title, target, current, unit, due, campaign_id, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)').bind(nid, ws, title, target, current, unit, due, campaign, by).run();
  return { ok: true, id: nid };
}

export async function deletePlanRow(env: Env, ws: string, kind: 'campaign' | 'goal', id: string): Promise<boolean> {
  const t = kind === 'campaign' ? 'workspace_campaigns' : 'workspace_goals';
  return ((await env.DB.prepare(`DELETE FROM ${t} WHERE id = ?1 AND workspace_id = ?2`).bind(id, ws).run()).meta?.changes ?? 0) > 0;
}
