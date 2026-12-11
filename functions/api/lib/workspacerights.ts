/**
 * Who may delete a shared thing. The owner: anything. An editor: only what they made themselves (the same rule the Ideas board and the
 * Library already follow), so one editor cannot wipe out what the owner or a colleague built. A row whose maker's account is gone belongs to the owner.
 */
import type { Env } from '../../../types';
import type { Role } from './workspace';

type Table = 'workspace_tasks' | 'workspace_map_nodes' | 'workspace_experiments' | 'workspace_campaigns' | 'workspace_goals' | 'workspace_playbook';
const OWNER_COL: Record<Table, string> = { workspace_tasks: 'created_by', workspace_map_nodes: 'created_by', workspace_experiments: 'created_by', workspace_campaigns: 'created_by', workspace_goals: 'created_by', workspace_playbook: 'saved_by' };

/** true = go ahead (or the row is not there: the delete itself answers 404). */
export async function mayRemove(env: Env, table: Table, workspaceId: string, id: string, userId: string, role: Role): Promise<boolean> {
  if (role === 'owner') return true;
  const r = await env.DB.prepare(`SELECT ${OWNER_COL[table]} AS by FROM ${table} WHERE id = ?1 AND workspace_id = ?2`).bind(id, workspaceId).first<{ by: string | null }>();
  return !r || r.by === userId;
}
export const NOT_YOURS = 'Only its author or the workspace owner can delete this.';
