/**
 * The posts a team proposes (closed preview, lib/workspaceitems.ts).
 * GET    /api/cowork/items            → { items, role, channels }                (everybody in the workspace)
 * GET    /api/cowork/items?id=        → { item, comments, log }
 * POST   /api/cowork/items { content, channelIds, mediaUrl?, scheduledAt? }       → creates a draft (owner, editor)
 * POST   /api/cowork/items { id, action: submit|withdraw|approve|return|schedule, comment? }   → moves it (approve, return, schedule: owner only)
 * PATCH  /api/cowork/items { id, content, channelIds, mediaUrl?, scheduledAt? }   → edits a draft or a returned post (its author, or the owner)
 * DELETE /api/cowork/items?id=        → removes it unless it is scheduled (its author, or the owner)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { isSolo } from '../lib/coworkaccess';
import { failCode, fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { isValidMediaUrl } from '../channels/telegram';
import { parseScheduledAt } from '../posts/create';
import { ownerOwnsMedia } from '../lib/library';
import { getClient, itemBelongs } from '../lib/workspaceclients';
import { allowedChannels, requireWorkspace, type Gate } from '../lib/workspace';
import { notify, type Event } from '../lib/workspacenotify';
import { CONFLICT_TEXT } from '../lib/workspaceconflict';
import { ACTIONS, BODY_MAX, canSee, createItem, deleteItem, editItem, type Action, type Fields, getItem, listComments, listItems, listLog, mayTouch, move, ownerChannels, repairStuck } from '../lib/workspaceitems';

/** Runs a side job after the answer when the platform allows it, else waits for it. It never throws. */
async function later(ctx: { waitUntil?: (p: Promise<unknown>) => void }, job: Promise<unknown>): Promise<void> {
  if (typeof ctx.waitUntil === 'function') ctx.waitUntil(job.catch(() => undefined)); else await job.catch(() => undefined);
}
const emailOf = async (env: Env, id: string): Promise<string> => (await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(id).first<{ email: string }>())?.email ?? 'Someone';

function fields(b: Record<string, unknown>): Fields | Response {
  const content = typeof b.content === 'string' ? b.content.trim() : '';
  if (!content) return failCode(400, 'content_required', 'Write the text of the post.');
  if (content.length > BODY_MAX) return failCode(400, 'content_too_long', `The text can be at most ${BODY_MAX} characters.`);
  const ids = Array.isArray(b.channelIds) ? [...new Set(b.channelIds)] : [];
  if (ids.length > 10 || !ids.every((x): x is string => typeof x === 'string' && UUID_RE.test(x))) return failCode(400, 'channels_invalid', 'Choose channels from the list.');
  let mediaUrl: string | null = null;
  if (b.mediaUrl !== undefined && b.mediaUrl !== null && b.mediaUrl !== '') {
    if (!isValidMediaUrl(b.mediaUrl)) return failCode(400, 'media_invalid', 'mediaUrl must be a public https URL.');
    mediaUrl = b.mediaUrl as string;
  }
  let scheduledAt: number | null = null;
  if (b.scheduledAt !== undefined && b.scheduledAt !== null && b.scheduledAt !== '') {
    scheduledAt = parseScheduledAt(b.scheduledAt);
    if (scheduledAt === null) return failCode(400, 'time_invalid', 'scheduledAt must be an ISO-8601 time with a timezone or unix seconds.');
  }
  return { content, channelIds: ids, mediaUrl, scheduledAt };
}

async function visibleChannels(env: Env, g: Extract<Gate, { ok: true }>): Promise<{ id: string; type: string; name: string }[]> {
  const all = await ownerChannels(env, g.workspace.ownerId), allowed = await allowedChannels(env, g.workspace.id, g.userId, g.role);
  return allowed === null ? all : all.filter((c) => allowed.includes(c.id));
}

/**
 * A picture or video can only come from the owner's own Library: the owner sees and approves what it is, and nothing from elsewhere goes out under their name.
 * The Library is not split by channel, so a member limited to some channels cannot browse it or attach from it (`attaching`): the owner adds the picture.
 * An existing attachment never blocks sending the post to review.
 */
async function mediaRefused(env: Env, g: Extract<Gate, { ok: true }>, request: Request, url: string | null, attaching = true): Promise<Response | null> {
  if (url === null) return null;
  if (attaching && (await allowedChannels(env, g.workspace.id, g.userId, g.role)) !== null) return failCode(403, 'media_restricted', 'Your access is limited to some channels, so the owner attaches the picture or video for you.');
  if (await ownerOwnsMedia(env, g.workspace.ownerId, url, new URL(request.url).origin)) return null;
  return failCode(400, 'media_not_allowed', 'Attach a file from the owner’s Library (pick it in the list).');
}

/** A member limited to some of the owner's channels cannot propose a post for the others. */
async function channelsRefused(env: Env, g: Extract<Gate, { ok: true }>, ids: string[]): Promise<Response | null> {
  const allowed = await allowedChannels(env, g.workspace.id, g.userId, g.role);
  return allowed === null || ids.every((x) => allowed.includes(x)) ? null : failCode(403, 'channel_not_allowed', 'You may post only to the channels the owner gave you.');
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  const allowed = await allowedChannels(env, g.workspace.id, g.userId, g.role);
  await repairStuck(env, g.workspace).catch(() => 0);
  const id = new URL(request.url).searchParams.get('id');
  if (id !== null) {
    if (!UUID_RE.test(id)) return fail(400, 'Which post?');
    const item = await getItem(env, g.workspace.id, id);
    if (!item || !canSee(item, g.userId, allowed)) return fail(404, 'Not found.');   // the same answer for "not there" and "not yours to see"
    return json({ ok: true, item, comments: await listComments(env, id), log: (await listLog(env, g.workspace.id, 100)).filter((l) => l.itemId === id) });
  }
  let items = (await listItems(env, g.workspace.id)).filter((i) => canSee(i, g.userId, allowed));
  const cid = new URL(request.url).searchParams.get('client');
  if (cid) {   // one client's posts: those whose channels are all the client's (clients exist after migrations/0030-workspace-clients.sql)
    const c = UUID_RE.test(cid) ? await getClient(env, g.workspace.id, cid).catch(() => null) : null;
    if (!c) return fail(404, 'Not found.');
    items = items.filter((i) => itemBelongs(i.channelIds, c));
  }
  const seen = new Set(items.map((i) => i.id));
  const log = await listLog(env, g.workspace.id, 15);
  return json({ ok: true, role: g.role, userId: g.userId, items, channels: await visibleChannels(env, g), log: allowed === null ? log : log.filter((l) => l.itemId !== null && seen.has(l.itemId)) });
};

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx;
  const parsed = await readJson(request, 16384);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  if (b.id === undefined) {
    const g = await requireWorkspace(request, env, 'edit');
    if (!g.ok) return g.response;
    const f = fields(b);
    if (f instanceof Response) return f;
    const no = (await channelsRefused(env, g, f.channelIds)) ?? (await mediaRefused(env, g, request, f.mediaUrl));
    if (no) return no;
    const id = await createItem(env, g.workspace.id, g.userId, f);
    return id ? json({ ok: true, id }, 201) : failCode(409, 'items_limit', 'The workspace keeps up to 200 posts. Delete some first.');
  }

  if (typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which post?');
  if (typeof b.action !== 'string' || !ACTIONS.includes(b.action as Action)) return fail(400, 'Unknown action.');
  const action = b.action as Action;
  const need = action === 'submit' || action === 'withdraw' ? 'review' : action === 'schedule' ? 'schedule' : 'approve';   // the owner and managers approve and return; only the owner schedules
  const g = await requireWorkspace(request, env, need);
  if (!g.ok) return g.response;
  const item = await getItem(env, g.workspace.id, b.id);
  if (!item || !canSee(item, g.userId, await allowedChannels(env, g.workspace.id, g.userId, g.role))) return fail(404, 'Not found.');
  if ((action === 'submit' || action === 'withdraw') && !mayTouch(item, g.userId, g.role)) return fail(403, 'Only the author or the owner can do that.');
  if (action === 'approve' && g.role !== 'owner' && item.authorId === g.userId) return fail(403, 'Somebody else has to approve your own post.');
  if (action === 'submit' && item.mediaUrl) { const no = await mediaRefused(env, g, request, item.mediaUrl, false); if (no) return no; }   // an old proposal with a file from elsewhere cannot go to review
  if (action === 'submit' && g.role !== 'owner') { const no = await channelsRefused(env, g, item.channelIds); if (no) return no; }
  const comment = typeof b.comment === 'string' ? b.comment.trim().slice(0, 1000) : '';
  // Pro Lab (a workspace of one person) has nobody to ask: scheduling a draft goes through the same steps on its own, so the history stays whole
  if (action === 'schedule' && g.role === 'owner' && (item.status === 'draft' || item.status === 'returned') && (await isSolo(env, g.workspace.ownerId))) {
    if (item.scheduledAt === null) return failCode(400, 'cannot_move', 'Choose the time of the post first.');
    const s1 = await move(env, g.workspace, item, 'submit', g.userId, '');
    if (!s1.ok) return failCode(s1.status, 'cannot_move', s1.error);
    const s2 = await move(env, g.workspace, { ...item, status: 'review' }, 'approve', g.userId, '');
    if (!s2.ok) return failCode(s2.status, 'cannot_move', s2.error);
    item.status = 'approved';
  }
  const r = await move(env, g.workspace, item, action, g.userId, comment);
  if (r.ok) {
    const event: Event | null = { submit: 'submitted', approve: 'approved', return: 'returned', schedule: 'scheduled', withdraw: null }[action] as Event | null;
    if (event) await later(ctx, notify(env, { workspaceId: g.workspace.id, ownerId: g.workspace.ownerId, itemId: item.id, event, actorId: g.userId, actor: await emailOf(env, g.userId), origin: new URL(request.url).origin }));
  }
  return r.ok ? json({ ok: true, status: r.status, groupId: r.groupId ?? null }) : failCode(r.status, 'cannot_move', r.error);
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 16384);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.id !== 'string' || !UUID_RE.test(b.id)) return fail(400, 'Which post?');
  const item = await getItem(env, g.workspace.id, b.id);
  if (!item) return fail(404, 'Not found.');
  if (!mayTouch(item, g.userId, g.role)) return fail(403, 'Only the author or the owner can change it.');
  const f = fields(b);
  if (f instanceof Response) return f;
  if (typeof b.ifUpdated === 'number' && b.ifUpdated !== item.updatedAt) return failCode(409, 'changed', CONFLICT_TEXT);
  const no = (await channelsRefused(env, g, f.channelIds)) ?? (await mediaRefused(env, g, request, f.mediaUrl));
  if (no) return no;
  return (await editItem(env, g.workspace.id, b.id, g.userId, f)) ? json({ ok: true }) : failCode(409, 'locked', 'A post that is in review, approved or scheduled cannot be edited. Withdraw it first.');
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id)) return fail(400, 'Which post?');
  const item = await getItem(env, g.workspace.id, id);
  if (!item) return fail(404, 'Not found.');
  if (!mayTouch(item, g.userId, g.role)) return fail(403, 'Only the author or the owner can delete it.');
  return (await deleteItem(env, g.workspace.id, id, g.userId)) ? json({ ok: true }) : failCode(409, 'scheduled', 'A scheduled post is deleted from the schedule, not from here.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST, PATCH, DELETE');
