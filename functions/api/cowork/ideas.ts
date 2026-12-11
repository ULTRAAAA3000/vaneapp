/**
 * The ideas board of the workspace (stickies people move, vote on and comment).
 * GET    /api/cowork/ideas                        → { ideas, me }                      (everybody)
 * GET    /api/cowork/ideas?id=                    → { idea, comments }
 * POST   /api/cowork/ideas { title, body?, color?, x?, y? }        → creates one      (owner, editor)
 * POST   /api/cowork/ideas { action: 'vote' | 'comment' | 'to_post', id, body? }       vote/comment: everybody (also while paused); to_post makes a DRAFT (owner, editor)
 * PATCH  /api/cowork/ideas { id, title?, body?, color?, x?, y?, status? }  text and colour: its author or the owner; position and status: any editor
 * DELETE /api/cowork/ideas?id=                    → its author or the owner
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { requireWorkspace } from '../lib/workspace';
import { commentWait, threadFull } from '../lib/workspacelimits';
import { changedUnder, CONFLICT_TEXT } from '../lib/workspaceconflict';
import { addIdeaComment, colorOf, COMMENT_MAX, createIdea, deleteIdea, getIdea, IDEAS_MAX, ideaComments, ideaToDraft, listIdeas, mayWrite, moveOf, readFields, STATUSES, toggleVote, updateIdea, type Status } from '../lib/workspaceideas';

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id');
  if (id !== null) {
    if (!UUID_RE.test(id)) return fail(400, 'Which idea?');
    const idea = await getIdea(env, g.workspace.id, id, g.userId);
    return idea ? json({ ok: true, idea, comments: await ideaComments(env, id) }, 200, NO_STORE) : fail(404, 'Not found.');
  }
  return json({ ok: true, ideas: await listIdeas(env, g.workspace.id, g.userId), me: g.userId }, 200, NO_STORE);
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Invalid request.');
  const action = typeof b.action === 'string' ? b.action : 'create';
  const g = await requireWorkspace(request, env, action === 'vote' || action === 'comment' ? 'view' : 'edit');
  if (!g.ok) return g.response;
  if (action === 'create') {
    const f = readFields(b);
    if (typeof f === 'string') return failCode(400, 'idea_invalid', f);
    const id = await createIdea(env, g.workspace.id, g.userId, f);
    return id ? json({ ok: true, id }, 201) : failCode(409, 'ideas_limit', `The board keeps up to ${IDEAS_MAX} ideas. Archive or delete some first.`);
  }
  if (typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which idea?');
  const idea = await getIdea(env, g.workspace.id, b.id, g.userId);
  if (!idea) return fail(404, 'Not found.');
  if (action === 'vote') return json({ ok: true, voted: await toggleVote(env, idea.id, g.userId) });
  if (action === 'comment') {
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (!body || body.length > COMMENT_MAX) return fail(400, `A comment is 1 to ${COMMENT_MAX} characters.`);
    if (await threadFull(env, 'workspace_idea_comments', 'idea_id', idea.id)) return failCode(409, 'thread_full', 'This idea has a lot of comments already.');
    const wait = await commentWait(env, g.userId);
    if (wait) return fail(429, 'You are commenting very fast. Please wait a little.', { 'Retry-After': String(wait) });
    await addIdeaComment(env, idea.id, g.userId, body);
    return json({ ok: true }, 201);
  }
  if (action === 'to_post') {
    const r = await ideaToDraft(env, g.workspace.id, g.userId, idea);
    return r.ok ? json({ ok: true, itemId: r.itemId }, 201) : fail(409, r.error);
  }
  return fail(400, 'Unknown action.');
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which idea?');
  const idea = await getIdea(env, g.workspace.id, b.id, g.userId);
  if (!idea) return fail(404, 'Not found.');
  const patch: Parameters<typeof updateIdea>[3] = { ...moveOf(b) };
  if (b.status !== undefined) { if (!(STATUSES as readonly string[]).includes(b.status as string)) return fail(400, 'Unknown status.'); patch.status = b.status as Status; }
  const textual = b.title !== undefined || b.body !== undefined || b.color !== undefined;
  if (textual) {
    if (!mayWrite(idea, g.userId, g.role)) return fail(403, 'Only the author or the owner can change the text of an idea.');
    const f = readFields(b, idea);
    if (typeof f === 'string') return failCode(400, 'idea_invalid', f);
    if (changedUnder({ title: idea.title, body: idea.body, color: idea.color }, b.was, ['title', 'body', 'color'].filter((k) => b[k] !== undefined))) return failCode(409, 'changed', CONFLICT_TEXT);
    patch.title = f.title; patch.body = f.body; patch.color = colorOf(b.color, idea.color);
  }
  return (await updateIdea(env, g.workspace.id, idea.id, patch)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !UUID_RE.test(id)) return fail(400, 'Which idea?');
  const idea = await getIdea(env, g.workspace.id, id, g.userId);
  if (!idea) return fail(404, 'Not found.');
  if (!mayWrite(idea, g.userId, g.role)) return fail(403, 'Only the author or the owner can delete an idea.');
  return (await deleteIdea(env, g.workspace.id, id)) ? json({ ok: true }) : fail(404, 'Not found.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH, DELETE');
