/**
 * Notion in a workspace. The OWNER connects one Notion database (an internal integration's secret + the database); after that the people who
 * may edit can bring its pages in as draft posts and send a post to it. The secret is kept encrypted, used only on the server, and never
 * returned. Notion's own API is the only place it is sent to (api.notion.com, no redirects followed).
 *
 * Every Notion page becomes at most one post here and every post goes to Notion at most once: workspace_notion_pages claims the page (or the
 * post) BEFORE the work, so two clicks at once do not double anything.
 */
import type { Env } from '../../../types';
import { decryptToken, encryptToken } from './crypto';
import { createItem, ITEMS_MAX } from './workspaceitems';

const API = 'https://api.notion.com/v1', VERSION = '2022-06-28';
export const IMPORT_MAX = 20;          // pages brought in by one press
export const CONTENT_MAX = 5000;       // a post's limit
export const NEEDS_MIGRATION = 'Notion is not set up yet: run npm run db:migrate:workspace-notion once.';

export interface Conn { workspaceId: string; token: string; databaseId: string; databaseTitle: string; titleProp: string; textProp: string; lastImportAt: number | null; connectedAt: number }
export type Fail = { ok: false; status: number; code: string; error: string };
const no = (status: number, code: string, error: string): Fail => ({ ok: false, status, code, error });

/** A database id from what the owner pasted: the link, the id with or without dashes. */
export function databaseIdOf(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const m = /([0-9a-f]{32})(?![0-9a-f])/i.exec(input.replace(/-/g, ''));
  if (!m) return null;
  const h = m[1].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export const tokenLooksRight = (t: unknown): t is string => typeof t === 'string' && /^(secret_|ntn_)[A-Za-z0-9_-]{20,200}$/.test(t.trim());

type Answer = { ok: true; data: Record<string, unknown> } | Fail;

async function call(token: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Answer> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(9000),
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': VERSION, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { return no(502, 'notion_unreachable', 'Notion did not answer. Please try again in a moment.'); }
  let data: Record<string, unknown> = {};
  try { data = (await res.json()) as Record<string, unknown>; } catch { /* not json */ }
  if (res.ok) return { ok: true, data };
  if (res.status === 401) return no(409, 'notion_token', 'Notion no longer accepts the connection. The owner needs to connect it again.');
  if (res.status === 403 || res.status === 404) return no(409, 'notion_access', 'Notion cannot reach that database. In Notion open the database → ⋯ → Connections, and add your integration.');
  if (res.status === 429) return no(429, 'notion_busy', 'Notion is busy. Please try again in a minute.');
  return no(502, 'notion_error', 'Notion could not do that. Please try again later.');
}

const plain = (rt: unknown): string => (Array.isArray(rt) ? rt.map((x) => (x && typeof (x as { plain_text?: unknown }).plain_text === 'string' ? (x as { plain_text: string }).plain_text : '')).join('') : '');
type Props = Record<string, { type?: string; title?: unknown; rich_text?: unknown }>;
const clean = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, '').replace(/\n{3,}/g, '\n\n').trim();

// ───────────────────────── connect, read, disconnect ─────────────────────────

export async function getConn(env: Env, workspaceId: string, withToken = false): Promise<Conn | null> {
  const r = await env.DB.prepare('SELECT token_enc, database_id, database_title, title_prop, text_prop, connected_at, last_import_at FROM workspace_notion WHERE workspace_id = ?1')
    .bind(workspaceId).first<{ token_enc: string; database_id: string; database_title: string; title_prop: string; text_prop: string; connected_at: number; last_import_at: number | null }>();
  if (!r) return null;
  let token = '';
  if (withToken) { try { token = await decryptToken(r.token_enc, env.ENCRYPTION_KEY ?? ''); } catch { return null; } }
  return { workspaceId, token, databaseId: r.database_id, databaseTitle: r.database_title, titleProp: r.title_prop, textProp: r.text_prop, lastImportAt: r.last_import_at, connectedAt: r.connected_at };
}

/** The owner connects: the secret and the database are checked against Notion before anything is saved. */
export async function connect(env: Env, workspaceId: string, userId: string, tokenIn: string, databaseIn: string): Promise<{ ok: true; title: string } | Fail> {
  const token = tokenIn.trim(), dbId = databaseIdOf(databaseIn);
  if (!tokenLooksRight(token)) return no(400, 'token', 'That does not look like a Notion integration secret. It starts with secret_ or ntn_.');
  if (!dbId) return no(400, 'database', 'Paste the link of the Notion database (or its id).');
  const me = await call(token, 'GET', '/users/me');
  if (!me.ok) return me.code === 'notion_token' || me.code === 'notion_access' ? no(400, 'token', 'Notion does not accept that secret. Copy it again from notion.so/my-integrations.') : me;
  const db = await call(token, 'GET', `/databases/${dbId}`);
  if (!db.ok) return db.code === 'notion_token' ? no(400, 'token', 'Notion does not accept that secret.') : db;
  const props = (db.data.properties ?? {}) as Record<string, { type?: string }>;
  const titleProp = Object.keys(props).find((k) => props[k]?.type === 'title');
  if (!titleProp) return no(400, 'database', 'That is not a database (it has no title column). Open a database, not a page.');
  const textProp = Object.keys(props).find((k) => props[k]?.type === 'rich_text' && /^(text|content|post|body|caption|copy)$/i.test(k)) ?? '';
  const title = clean(plain(db.data.title)).slice(0, 120) || 'Notion database';
  let enc: string;
  try { enc = await encryptToken(token, env.ENCRYPTION_KEY ?? ''); } catch { return no(503, 'not_configured', 'The server cannot keep the secret safely yet (no encryption key is set). Please tell the Vane team.'); }
  const before = await env.DB.prepare('SELECT database_id FROM workspace_notion WHERE workspace_id = ?1').bind(workspaceId).first<{ database_id: string }>();
  await env.DB.prepare(
    `INSERT INTO workspace_notion (workspace_id, token_enc, database_id, database_title, title_prop, text_prop, connected_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(workspace_id) DO UPDATE SET token_enc = excluded.token_enc, database_id = excluded.database_id, database_title = excluded.database_title,
       title_prop = excluded.title_prop, text_prop = excluded.text_prop, connected_by = excluded.connected_by, connected_at = unixepoch(), last_import_at = NULL`,
  ).bind(workspaceId, enc, dbId, title, titleProp, textProp, userId).run();
  if (before && before.database_id !== dbId) await env.DB.prepare('DELETE FROM workspace_notion_pages WHERE workspace_id = ?1').bind(workspaceId).run();   // another database: the old links mean nothing
  return { ok: true, title };
}

export async function disconnect(env: Env, workspaceId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM workspace_notion WHERE workspace_id = ?1').bind(workspaceId).run();
  await env.DB.prepare('DELETE FROM workspace_notion_pages WHERE workspace_id = ?1').bind(workspaceId).run();
}

/** What the workspace page shows: where each post that went to Notion lives, and how many came in. */
export async function summary(env: Env, workspaceId: string): Promise<{ sent: Record<string, string>; imported: number }> {
  const { results } = await env.DB.prepare("SELECT item_id, url, direction FROM workspace_notion_pages WHERE workspace_id = ?1 AND notion_page_id NOT LIKE 'pending:%'").bind(workspaceId).all<{ item_id: string; url: string; direction: string }>();
  const sent: Record<string, string> = {};
  let imported = 0;
  for (const r of results) { if (r.direction === 'out') sent[r.item_id] = r.url; else imported++; }
  return { sent, imported };
}

// ───────────────────────── Notion → drafts ─────────────────────────

async function bodyOf(token: string, pageId: string): Promise<string> {
  const r = await call(token, 'GET', `/blocks/${pageId}/children?page_size=50`);
  if (!r.ok) return '';
  const lines: string[] = [];
  for (const b of (r.data.results as Record<string, unknown>[]) ?? []) {
    const t = String(b.type ?? ''), inner = b[t] as { rich_text?: unknown } | undefined;
    if (['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'quote', 'callout'].includes(t) && inner) {
      const line = plain(inner.rich_text);
      lines.push(t === 'bulleted_list_item' ? `• ${line}` : line);
    }
  }
  return lines.join('\n');
}

/** Bring up to IMPORT_MAX pages that are not here yet in as draft posts written by `userId`. */
export async function importPages(env: Env, c: Conn, userId: string): Promise<{ ok: true; added: number; skipped: number; more: boolean; limit: boolean } | Fail> {
  let added = 0, skipped = 0, limit = false, cursor: string | undefined, more = false;
  const fresh: Record<string, unknown>[] = [];
  // newest first; pages that are already here are passed over, so older pages arrive on later presses (up to 200 looked through in one press)
  for (let round = 0; round < 4 && fresh.length < 30; round++) {
    const q = await call(c.token, 'POST', `/databases/${c.databaseId}/query`, { page_size: 50, sorts: [{ timestamp: 'created_time', direction: 'descending' }], ...(cursor ? { start_cursor: cursor } : {}) });
    if (!q.ok) return q;
    for (const p of (q.data.results as Record<string, unknown>[]) ?? []) {
      const id = typeof p.id === 'string' ? p.id : '';
      if (!id || p.archived === true || p.in_trash === true) continue;
      const seen = await env.DB.prepare('SELECT 1 AS x FROM workspace_notion_pages WHERE workspace_id = ?1 AND notion_page_id = ?2').bind(c.workspaceId, id).first();
      if (!seen) fresh.push(p);
    }
    cursor = q.data.has_more === true && typeof q.data.next_cursor === 'string' ? q.data.next_cursor : undefined;
    if (!cursor) break;
  }
  more = Boolean(cursor);
  const todo = fresh.slice(0, 30);   // looked at in one press (every page without a text property costs one more Notion call)
  for (const p of todo) {
    if (added >= IMPORT_MAX) break;
    const id = p.id as string, props = (p.properties ?? {}) as Props;
    const title = clean(plain(props[c.titleProp]?.title));
    const text = clean(c.textProp && props[c.textProp] ? plain(props[c.textProp].rich_text) : await bodyOf(c.token, id));
    const content = [title, text].filter(Boolean).join('\n\n').slice(0, CONTENT_MAX);
    if (!content) { skipped++; continue; }   // an empty page: nothing to bring
    const itemId = await createItem(env, c.workspaceId, userId, { content, channelIds: [], mediaUrl: null, scheduledAt: null });
    if (!itemId) { limit = true; break; }
    const done = await env.DB.prepare("INSERT OR IGNORE INTO workspace_notion_pages (workspace_id, notion_page_id, item_id, direction, url) VALUES (?1, ?2, ?3, 'in', ?4)")
      .bind(c.workspaceId, id, itemId, typeof p.url === 'string' ? p.url : '').run();
    if (done.meta.changes) added++;
    else await env.DB.prepare('DELETE FROM workspace_items WHERE id = ?1').bind(itemId).run();   // another press got this page first
  }
  await env.DB.prepare('UPDATE workspace_notion SET last_import_at = unixepoch() WHERE workspace_id = ?1').bind(c.workspaceId).run();
  return { ok: true, added, skipped, more: more || fresh.length > added + skipped || limit, limit };
}

// ───────────────────────── a post → Notion ─────────────────────────

export async function sendPost(env: Env, c: Conn, item: { id: string; content: string }): Promise<{ ok: true; url: string } | Fail> {
  // a claim older than two minutes belongs to a send that never finished (the server stopped): it is let go so the post can be sent again
  await env.DB.prepare("DELETE FROM workspace_notion_pages WHERE workspace_id = ?1 AND notion_page_id = ?2 AND created_at < unixepoch() - 120").bind(c.workspaceId, `pending:${item.id}`).run();
  // claimed in ONE statement: not if this post already went (or is going) to Notion, and the placeholder row is unique, so a second press at the same moment gets nothing
  const claimed = await env.DB
    .prepare("INSERT OR IGNORE INTO workspace_notion_pages (workspace_id, notion_page_id, item_id, direction) SELECT ?1, ?2, ?3, 'out' WHERE NOT EXISTS (SELECT 1 FROM workspace_notion_pages WHERE workspace_id = ?1 AND item_id = ?3 AND direction = 'out')")
    .bind(c.workspaceId, `pending:${item.id}`, item.id).run();
  if (!claimed.meta.changes) {
    const old = await env.DB.prepare("SELECT url FROM workspace_notion_pages WHERE workspace_id = ?1 AND item_id = ?2 AND direction = 'out' LIMIT 1").bind(c.workspaceId, item.id).first<{ url: string }>();
    return no(409, 'already_sent', old?.url ? 'This post is already in Notion.' : 'This post is being sent to Notion right now.');
  }
  const text = clean(item.content);
  const firstLine = (text.split('\n')[0] || 'Post').slice(0, 100);
  const chunks: string[] = [];
  for (let i = 0; i < text.length && chunks.length < 90; i += 1900) chunks.push(text.slice(i, i + 1900));
  const res = await call(c.token, 'POST', '/pages', {
    parent: { database_id: c.databaseId },
    properties: { [c.titleProp]: { title: [{ type: 'text', text: { content: firstLine } }] } },
    children: chunks.map((t) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: t } }] } })),
  });
  if (!res.ok) { await env.DB.prepare('DELETE FROM workspace_notion_pages WHERE workspace_id = ?1 AND notion_page_id = ?2').bind(c.workspaceId, `pending:${item.id}`).run(); return res; }
  const pageId = typeof res.data.id === 'string' ? res.data.id : `sent:${item.id}`, url = typeof res.data.url === 'string' && res.data.url.startsWith('https://') ? res.data.url : '';
  await env.DB.prepare("UPDATE workspace_notion_pages SET notion_page_id = ?3, url = ?4 WHERE workspace_id = ?1 AND notion_page_id = ?2").bind(c.workspaceId, `pending:${item.id}`, pageId, url).run();
  return { ok: true, url };
}

export { ITEMS_MAX };
