/**
 * GET /api/search?q=  — the search in the shared top bar (Ctrl K), on every product host.
 *
 * Looks through what the signed-in person owns or can see, in one call: posts (scheduled and sent), drafts, snippets, Inbox, and the
 * Workspace they belong to (posts, ideas, tasks). Each hit says which product opens it; ws-shell.js turns that into a link on the right host.
 * Read-only, at most 6 hits per kind, the text cut to 160 characters. A table that does not exist yet (a migration not run) is skipped.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { requireUser } from './lib/auth';
import { json, methodNotAllowed } from './lib/http';
import { likeEscape } from './lib/range';

export interface Hit { kind: string; id: string; title: string; sub: string; product: string; path: string; at: number | null }

const cut = (s: string, n = 160): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

async function rows<T>(p: Promise<{ results: T[] }>): Promise<T[]> {
  try { return (await p).results ?? []; } catch { return []; }
}

export async function searchAll(env: Env, userId: string, q: string): Promise<Hit[]> {
  const like = `%${likeEscape(q)}%`;
  const db = env.DB;
  const ws = await db
    .prepare('SELECT w.id FROM workspaces w WHERE w.owner_id = ?1 UNION SELECT m.workspace_id FROM workspace_members m WHERE m.user_id = ?1 LIMIT 1')
    .bind(userId).first<{ id: string }>().catch(() => null);
  const wid = ws?.id ?? null;
  const [posts, drafts, snippets, inbox, items, ideas, tasks] = await Promise.all([
    rows(db.prepare(`SELECT p.id, p.content, p.status, COALESCE(p.sent_at, p.scheduled_at) AS at, c.type FROM posts p JOIN channels c ON c.id = p.channel_id
                      WHERE p.user_id = ?1 AND p.status IN ('scheduled','sent','failed') AND p.content LIKE ?2 ESCAPE '\\' GROUP BY p.group_id ORDER BY at DESC LIMIT 6`).bind(userId, like).all<{ id: string; content: string; status: string; at: number; type: string }>()),
    rows(db.prepare(`SELECT id, content, updated_at AS at FROM post_drafts WHERE user_id = ?1 AND content LIKE ?2 ESCAPE '\\' ORDER BY updated_at DESC LIMIT 6`).bind(userId, like).all<{ id: string; content: string; at: number }>()),
    rows(db.prepare(`SELECT id, title, body, updated_at AS at FROM post_snippets WHERE user_id = ?1 AND (title LIKE ?2 ESCAPE '\\' OR body LIKE ?2 ESCAPE '\\') ORDER BY updated_at DESC LIMIT 6`).bind(userId, like).all<{ id: string; title: string; body: string; at: number }>()),
    rows(db.prepare(`SELECT id, author, author_name, text, network, created_at AS at FROM inbox_items WHERE user_id = ?1 AND (text LIKE ?2 ESCAPE '\\' OR author LIKE ?2 ESCAPE '\\' OR author_name LIKE ?2 ESCAPE '\\') ORDER BY created_at DESC LIMIT 6`).bind(userId, like).all<{ id: string; author: string; author_name: string; text: string; network: string; at: number }>()),
    wid ? rows(db.prepare(`SELECT id, content, status, updated_at AS at FROM workspace_items WHERE workspace_id = ?1 AND content LIKE ?2 ESCAPE '\\' ORDER BY updated_at DESC LIMIT 6`).bind(wid, like).all<{ id: string; content: string; status: string; at: number }>()) : Promise.resolve([]),
    wid ? rows(db.prepare(`SELECT id, title, body, updated_at AS at FROM workspace_ideas WHERE workspace_id = ?1 AND status <> 'archived' AND (title LIKE ?2 ESCAPE '\\' OR body LIKE ?2 ESCAPE '\\') ORDER BY updated_at DESC LIMIT 6`).bind(wid, like).all<{ id: string; title: string; body: string; at: number }>()) : Promise.resolve([]),
    wid ? rows(db.prepare(`SELECT id, title, notes, status, updated_at AS at FROM workspace_tasks WHERE workspace_id = ?1 AND (title LIKE ?2 ESCAPE '\\' OR notes LIKE ?2 ESCAPE '\\') ORDER BY updated_at DESC LIMIT 6`).bind(wid, like).all<{ id: string; title: string; notes: string; status: string; at: number }>()) : Promise.resolve([]),
  ]);
  return [
    ...posts.map((p) => ({ kind: 'Post', id: p.id, title: cut(p.content, 90), sub: `${p.status === 'sent' ? 'Sent' : p.status === 'failed' ? 'Failed' : 'Scheduled'} · ${p.type}`, product: p.status === 'sent' ? 'analytics' : 'post', path: p.status === 'sent' ? '#posts' : '#create', at: p.at })),
    ...drafts.map((d) => ({ kind: 'Draft', id: d.id, title: cut(d.content || 'Empty draft', 90), sub: 'Draft in Vane Post', product: 'post', path: '#drafts', at: d.at })),
    ...snippets.map((s) => ({ kind: 'Snippet', id: s.id, title: cut(s.title, 90), sub: cut(s.body, 80), product: 'post', path: '#snippets', at: s.at })),
    ...inbox.map((i) => ({ kind: 'Inbox', id: i.id, title: cut(i.text, 90), sub: `${i.author_name || i.author} · ${i.network}`, product: 'inbox', path: '', at: i.at })),
    ...items.map((x) => ({ kind: 'Workspace post', id: x.id, title: cut(x.content, 90), sub: `Workspace · ${x.status}`, product: 'workspace', path: `#/posts/${x.id}`, at: x.at })),
    ...ideas.map((x) => ({ kind: 'Idea', id: x.id, title: cut(x.title, 90), sub: cut(x.body || 'Idea in Workspace', 80), product: 'workspace', path: '#/ideas', at: x.at })),
    ...tasks.map((x) => ({ kind: 'Task', id: x.id, title: cut(x.title, 90), sub: `Task · ${x.status}`, product: 'workspace', path: '#/tasks', at: x.at })),
  ];
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 80);
  if (q.length < 2) return json({ ok: true, q, hits: [] });
  return json({ ok: true, q, hits: await searchAll(env, auth.userId, q) }, 200, { 'Cache-Control': 'no-store' });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
