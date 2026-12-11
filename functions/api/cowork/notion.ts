/**
 * Notion in the workspace (lib/workspacenotion.ts). Connecting is the OWNER's alone; the secret is stored encrypted and never returned.
 *
 * GET    /api/cowork/notion                    → { connected, canManage, databaseTitle?, lastImportAt?, imported?, sent: { itemId: url } }   (everybody in the workspace)
 * PUT    /api/cowork/notion { token, database } → connect or change the database (owner)            → { ok, databaseTitle }
 * DELETE /api/cowork/notion                    → disconnect and forget the secret (owner)
 * POST   /api/cowork/notion { action: 'import' }                → bring new Notion pages in as draft posts (people who may edit)
 * POST   /api/cowork/notion { action: 'send', itemId }          → put a post in the Notion database (people who may edit, and can see the post)
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { isMissingTable } from '../lib/socials';
import { giveBack, take } from '../lib/throttle';
import { allowedChannels, requireWorkspace } from '../lib/workspace';
import { canSee, getItem, listItems } from '../lib/workspaceitems';
import { connect, disconnect, getConn, importPages, NEEDS_MIGRATION, sendPost, summary } from '../lib/workspacenotion';

const IMPORTS_PER_HOUR = 10, SENDS_PER_HOUR = 60, CONNECTS_PER_HOUR = 10;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');
  if (!g.ok) return g.response;
  try {
    const c = await getConn(env, g.workspace.id);
    if (!c) return json({ ok: true, connected: false, canManage: g.role === 'owner', sent: {} });
    const s = await summary(env, g.workspace.id);
    // links (their titles carry the first line of a post) only for posts this person may see
    const allowed = await allowedChannels(env, g.workspace.id, g.userId, g.role), sent: Record<string, string> = {};
    if (Object.keys(s.sent).length) for (const it of await listItems(env, g.workspace.id)) if (s.sent[it.id] !== undefined && canSee(it, g.userId, allowed)) sent[it.id] = s.sent[it.id];
    return json({ ok: true, connected: true, canManage: g.role === 'owner', databaseTitle: c.databaseTitle, lastImportAt: c.lastImportAt, imported: s.imported, sent });
  } catch (err) {
    if (isMissingTable(err)) return json({ ok: true, connected: false, canManage: g.role === 'owner', sent: {}, setup: NEEDS_MIGRATION });
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'manage');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 4096);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.data)) return fail(400, 'Bad request.');
  const key = `cowork:notion-connect:${g.workspace.id}`;
  const wait = await take(env, key, CONNECTS_PER_HOUR, 3600);
  if (wait) return failCode(429, 'rate_limited', 'Too many tries. Please wait a little.', {}, { 'Retry-After': String(wait) });
  try {
    const r = await connect(env, g.workspace.id, g.userId, String(parsed.data.token ?? ''), String(parsed.data.database ?? ''));
    return r.ok ? json({ ok: true, databaseTitle: r.title }) : failCode(r.status, r.code, r.error);
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'view');   // a paused workspace may still forget the secret: forgetting is not working
  if (!g.ok) return g.response;
  if (g.role !== 'owner') return fail(403, 'Only the owner can disconnect Notion.');
  try { await disconnect(env, g.workspace.id); } catch (err) { if (!isMissingTable(err)) throw err; }
  return json({ ok: true });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const g = await requireWorkspace(request, env, 'edit');
  if (!g.ok) return g.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || (b.action !== 'import' && b.action !== 'send')) return fail(400, 'Send action: import or send.');
  try {
    const c = await getConn(env, g.workspace.id, true);
    if (!c) return failCode(409, 'not_connected', 'Notion is not connected. Ask the owner to connect it.');
    const key = `cowork:notion-${b.action}:${g.workspace.id}`;
    const wait = await take(env, key, b.action === 'import' ? IMPORTS_PER_HOUR : SENDS_PER_HOUR, 3600);
    if (wait) return failCode(429, 'rate_limited', 'Too many Notion calls. Please wait a little.', {}, { 'Retry-After': String(wait) });
    if (b.action === 'import') {
      const r = await importPages(env, c, g.userId);
      if (!r.ok) { await giveBack(env, key); return failCode(r.status, r.code, r.error); }
      return json({ ok: true, added: r.added, skipped: r.skipped, more: r.more, limit: r.limit });
    }
    if (typeof b.itemId !== 'string' || !UUID_RE.test(b.itemId)) return fail(400, 'Which post?');
    const item = await getItem(env, g.workspace.id, b.itemId);
    if (!item || !canSee(item, g.userId, await allowedChannels(env, g.workspace.id, g.userId, g.role))) { await giveBack(env, key); return fail(404, 'Not found.'); }
    const r = await sendPost(env, c, item);
    if (!r.ok) { await giveBack(env, key); return failCode(r.status, r.code, r.error); }
    return json({ ok: true, url: r.url });
  } catch (err) {
    if (isMissingTable(err)) return fail(503, NEEDS_MIGRATION);
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT, POST, DELETE');
