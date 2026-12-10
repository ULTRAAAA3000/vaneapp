/**
 * Cowork shared library (closed preview): texts the whole team reuses. Snippets (a signature, a call to action) and hashtag sets belong to the
 * workspace, not to a person. Everybody reads them; the owner and editors add; the author or the owner changes or removes one.
 * The team's media are the owner's own Library, read-only for the team (/api/cowork/media): an editor attaches a file but cannot upload or delete.
 */
import type { Env } from '../../../types';
import type { Role } from './workspace';

export type Kind = 'snippet' | 'hashtags';
export const KINDS: Kind[] = ['snippet', 'hashtags'];
export const TITLE_MAX = 60;
export const BODY_MAX = 2000;
export const LIBRARY_MAX = 100;

export interface Entry { id: string; kind: Kind; title: string; body: string; createdBy: string | null; updatedAt: number }
interface Row { id: string; kind: Kind; title: string; body: string; created_by: string | null; updated_at: number }
const toEntry = (r: Row): Entry => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, createdBy: r.created_by, updatedAt: r.updated_at });

export async function listEntries(env: Env, workspaceId: string): Promise<Entry[]> {
  const { results } = await env.DB.prepare('SELECT id, kind, title, body, created_by, updated_at FROM workspace_snippets WHERE workspace_id = ?1 ORDER BY kind, updated_at DESC, rowid DESC LIMIT ?2').bind(workspaceId, LIBRARY_MAX).all<Row>();
  return results.map(toEntry);
}

export async function getEntry(env: Env, workspaceId: string, id: string): Promise<Entry | null> {
  const r = await env.DB.prepare('SELECT id, kind, title, body, created_by, updated_at FROM workspace_snippets WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).first<Row>();
  return r ? toEntry(r) : null;
}

/** null = the library is full. */
export async function addEntry(env: Env, workspaceId: string, by: string, kind: Kind, title: string, body: string): Promise<string | null> {
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_snippets WHERE workspace_id = ?1').bind(workspaceId).first<{ n: number }>();
  if ((n?.n ?? 0) >= LIBRARY_MAX) return null;
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO workspace_snippets (id, workspace_id, kind, title, body, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(id, workspaceId, kind, title, body, by).run();
  return id;
}

export const mayChange = (e: Entry, userId: string, role: Role): boolean => role === 'owner' || (role === 'editor' && e.createdBy === userId);

export async function changeEntry(env: Env, workspaceId: string, id: string, title: string, body: string): Promise<boolean> {
  const r = await env.DB.prepare('UPDATE workspace_snippets SET title = ?3, body = ?4, updated_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId, title, body).run();
  return r.meta.changes > 0;
}

export async function removeEntry(env: Env, workspaceId: string, id: string): Promise<boolean> {
  const r = await env.DB.prepare('DELETE FROM workspace_snippets WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).run();
  return r.meta.changes > 0;
}
