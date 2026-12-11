/**
 * Tasks of the workspace: who does what by when.
 * GET    /api/cowork/tasks                                           → { tasks, me }          (everybody)
 * POST   /api/cowork/tasks { title, notes?, assigneeId?, due?, campaignId?, itemId? }  → { id }   (owner, editor)
 * PATCH  /api/cowork/tasks { id, title?, notes?, status?, assigneeId?, due?, campaignId?, itemId? }  owner and editors change anything; anybody (a viewer too) may only move a task assigned to THEM between todo / doing / done
 * DELETE /api/cowork/tasks?id=                                       (owner, editor)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, readJson, UUID_RE } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { isFrozen } from '../lib/coworkaccess';
import { mayRemove, NOT_YOURS } from '../lib/workspacerights';
import { changedUnder, CONFLICT_TEXT } from '../lib/workspaceconflict';
import { createTask, deleteTask, getTask, listTasks, updateTask } from '../lib/workspaceplan';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  return json({ ok: true, tasks: await listTasks(env, g.workspace.id), me: g.userId }, 200, NO_STORE);
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.data)) return fail(400, 'Bad request.');
  const r = await createTask(env, g.workspace.id, g.userId, parsed.data);
  return r.ok ? json({ ok: true, id: r.id }, 201) : fail(400, r.error);
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');   // a viewer may tick off their own task; the rest is checked below
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which task?');
  const task = await getTask(env, g.workspace.id, b.id);
  if (!task) return fail(404, 'Not found.');
  const fullEdit = g.role === 'owner' || g.role === 'editor';
  if (!fullEdit) {
    if (task.assigneeId !== g.userId) return fail(403, 'You can only move tasks that are assigned to you.');
    if (Object.keys(b).some((k) => k !== 'id' && k !== 'status')) return fail(403, 'You can only change the status of your own task.');
  }
  if (await isFrozen(env, g.workspace.ownerId)) return failCode(402, 'workspace_frozen', 'This workspace is paused: its owner’s Cowork plan has ended.');
  if (changedUnder({ title: task.title, notes: task.notes, assigneeId: task.assigneeId, due: task.due, status: task.status, campaignId: task.campaignId, itemId: task.itemId }, b.was, Object.keys(b).filter((k) => k !== 'id' && k !== 'was'))) return failCode(409, 'changed', CONFLICT_TEXT);
  const r = await updateTask(env, g.workspace.id, task.id, b);
  return r === true ? json({ ok: true }) : typeof r === 'string' ? fail(400, r) : fail(404, 'Not found.');
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UUID_RE.test(id)) return fail(400, 'Which task?');
  if (!(await mayRemove(env, 'workspace_tasks', g.workspace.id, id, g.userId, g.role))) return fail(403, NOT_YOURS);
  return (await deleteTask(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};
