/**
 * Anti-flood rules of the team's writing: nobody in a workspace (a viewer included, and also while it is paused) can bury the others
 * in comments, and a burst of comments on one post sends the owner one message, not one per comment.
 */
import type { Env } from '../../../types';
import { bump, retryAfter } from './throttle';

export const COMMENTS_PER_HOUR = 40;      // per person
export const COMMENTS_PER_THREAD = 300;   // on one post or one idea
export const NOTIFY_GAP_SEC = 600;        // one "commented" message per post every 10 minutes

/** Seconds to wait, or 0 when this person may write another comment. Counts the attempt. */
export async function commentWait(env: Env, userId: string): Promise<number> {
  const key = `cowork:comment:${userId}`;
  const wait = await retryAfter(env, key, COMMENTS_PER_HOUR);
  if (!wait) await bump(env, key, 3600);
  return wait;
}

/** True when this post may send a "commented" message now (and the gap starts). Never throws: if in doubt, send. */
export async function mayNotifyComment(env: Env, itemId: string): Promise<boolean> {
  try {
    const key = `cowork:commentnotify:${itemId}`;
    if (await retryAfter(env, key, 1)) return false;
    await bump(env, key, NOTIFY_GAP_SEC);
    return true;
  } catch { return true; }
}

export async function threadFull(env: Env, table: 'workspace_comments' | 'workspace_idea_comments', col: 'item_id' | 'idea_id', id: string): Promise<boolean> {
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?1`).bind(id).first<{ n: number }>();
  return (n?.n ?? 0) >= COMMENTS_PER_THREAD;
}
