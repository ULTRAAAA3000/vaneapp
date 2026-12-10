/**
 * The team's shared snippets and hashtag sets (closed preview, lib/workspacelibrary.ts).
 * GET    /api/cowork/library                              → { entries, limit }              (everybody in the workspace)
 * POST   /api/cowork/library { kind, title, body }        → adds one                        (owner, editor)
 * PATCH  /api/cowork/library { id, title, body }          → changes one                     (its author, or the owner)
 * DELETE /api/cowork/library?id=                          → removes one                     (its author, or the owner)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { addEntry, BODY_MAX, changeEntry, getEntry, KINDS, LIBRARY_MAX, listEntries, mayChange, removeEntry, TITLE_MAX, type Kind } from '../lib/workspacelibrary';

function text(b: Record<string, unknown>): { title: string; body: string } | Response {
  const title = typeof b.title === 'string' ? b.title.trim() : '', body = typeof b.body === 'string' ? b.body.trim() : '';
  if (!title) return failCode(400, 'title_required', 'Give it a short name.');
  if (!body) return failCode(400, 'body_required', 'The text is empty.');
  if (title.length > TITLE_MAX) return failCode(400, 'title_too_long', `The name can be at most ${TITLE_MAX} characters.`);
  if (body.length > BODY_MAX) return failCode(400, 'body_too_long', `The text can be at most ${BODY_MAX} characters.`);
  return { title, body };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  return json({ ok: true, limit: LIBRARY_MAX, userId: g.userId, entries: await listEntries(env, g.workspace.id) });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || !KINDS.includes(b.kind as Kind)) return fail(400, 'The kind is snippet or hashtags.');
  const t = text(b);
  if (t instanceof Response) return t;
  const id = await addEntry(env, g.workspace.id, g.userId, b.kind as Kind, t.title, t.body);
  return id ? json({ ok: true, id }, 201) : failCode(402, 'library_limit', `The shared library keeps up to ${LIBRARY_MAX} entries. Delete one first.`);
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which entry?');
  const e = await getEntry(env, g.workspace.id, b.id);
  if (!e) return fail(404, 'Not found.');
  if (!mayChange(e, g.userId, g.role)) return fail(403, 'Only its author or the owner can change it.');
  const t = text(b);
  if (t instanceof Response) return t;
  return (await changeEntry(env, g.workspace.id, b.id, t.title, t.body)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'Which entry?');
  const e = await getEntry(env, g.workspace.id, id);
  if (!e) return fail(404, 'Not found.');
  if (!mayChange(e, g.userId, g.role)) return fail(403, 'Only its author or the owner can delete it.');
  return (await removeEntry(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH, DELETE');
