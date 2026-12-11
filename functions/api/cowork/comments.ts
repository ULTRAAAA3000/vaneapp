/**
 * POST /api/cowork/comments { itemId, body } → adds a comment (everybody in the workspace, a viewer too)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { allowedChannels, requireWorkspace } from '../lib/workspace';
import { commentWait, mayNotifyComment, threadFull } from '../lib/workspacelimits';
import { notify } from '../lib/workspacenotify';
import { addComment, canSee, COMMENT_MAX, getItem } from '../lib/workspaceitems';

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx;
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.itemId !== 'string' || !UUID_RE.test(b.itemId)) return fail(400, 'Which post?');
  const body = typeof b.body === 'string' ? b.body.trim() : '';
  if (!body) return failCode(400, 'body_required', 'Write a comment.');
  if (body.length > COMMENT_MAX) return failCode(400, 'body_too_long', `A comment can be at most ${COMMENT_MAX} characters.`);
  const item = await getItem(env, g.workspace.id, b.itemId);
  if (!item || !canSee(item, g.userId, await allowedChannels(env, g.workspace.id, g.userId, g.role))) return fail(404, 'Not found.');
  if (await threadFull(env, 'workspace_comments', 'item_id', b.itemId)) return failCode(409, 'thread_full', 'This post has a lot of comments already. Start a new thread in a task or an idea.');
  const wait = await commentWait(env, g.userId);
  if (wait) return fail(429, 'You are commenting very fast. Please wait a little.', { 'Retry-After': String(wait) });
  await addComment(env, g.workspace.id, b.itemId, g.userId, body);
  if (!(await mayNotifyComment(env, b.itemId))) return json({ ok: true }, 201);   // the owner already got a message about this post a moment ago
  const job = (async () => notify(env, { workspaceId: g.workspace.id, ownerId: g.workspace.ownerId, itemId: b.itemId as string, event: 'commented', actorId: g.userId, actor: (await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(g.userId).first<{ email: string }>())?.email ?? 'Someone', origin: new URL(request.url).origin }))();
  if (typeof ctx.waitUntil === 'function') ctx.waitUntil(job.catch(() => undefined)); else await job.catch(() => undefined);
  return json({ ok: true }, 201);
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
