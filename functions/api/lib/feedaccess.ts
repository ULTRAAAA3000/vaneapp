/**
 * Who may touch a post of the feed, beyond "it is public": a person the author has blocked (the chat's block list, chat_blocks) cannot see
 * the author's posts, like them, repost them or comment under them. Every answer is the same "This post is not available." as for a post that
 * does not exist, so nothing tells the blocked person that they are blocked.
 *
 * The other way round: a person you blocked disappears from YOUR feed (their posts in every list, their comments, their post pages), because
 * that is what "block" means in an app. You can still open their page to unblock them. Nothing changes for them, they are not told.
 */
import type { Env } from '../../../types';
import { isMissingTable } from './socials';

/** true when the author of `postId` has blocked `viewerId`. A database without the table has no blocks. */
export async function blockedFromPost(env: Pick<Env, 'DB'>, viewerId: string | null, postId: string): Promise<boolean> {
  if (!viewerId) return false;
  try {
    return !!(await env.DB
      .prepare('SELECT 1 AS x FROM posts po JOIN chat_blocks b ON b.blocker_id = po.user_id AND b.blocked_id = ?2 WHERE po.id = ?1')
      .bind(postId, viewerId)
      .first());
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

/** The handles of the authors who have blocked this person (to leave their posts out of a list). */
export async function blockerHandles(env: Pick<Env, 'DB'>, viewerId: string | null): Promise<Set<string>> {
  if (!viewerId) return new Set();
  try {
    const { results } = await env.DB
      .prepare('SELECT p.handle FROM chat_blocks b JOIN profiles p ON p.user_id = b.blocker_id WHERE b.blocked_id = ?1')
      .bind(viewerId)
      .all<{ handle: string }>();
    return new Set(results.map((r) => r.handle));
  } catch (err) {
    if (isMissingTable(err)) return new Set();
    throw err;
  }
}

/** The handles of the authors this person has blocked (their posts and comments are left out of what this person reads). */
export async function blockedHandles(env: Pick<Env, 'DB'>, viewerId: string | null): Promise<Set<string>> {
  if (!viewerId) return new Set();
  try {
    const { results } = await env.DB
      .prepare('SELECT p.handle FROM chat_blocks b JOIN profiles p ON p.user_id = b.blocked_id WHERE b.blocker_id = ?1')
      .bind(viewerId)
      .all<{ handle: string }>();
    return new Set(results.map((r) => r.handle));
  } catch (err) {
    if (isMissingTable(err)) return new Set();
    throw err;
  }
}

/** Every author whose posts must not be shown to this person, whichever of the two blocked the other. */
export async function hiddenAuthors(env: Pick<Env, 'DB'>, viewerId: string | null): Promise<Set<string>> {
  if (!viewerId) return new Set();
  const [a, b] = await Promise.all([blockerHandles(env, viewerId), blockedHandles(env, viewerId)]);
  return new Set([...a, ...b]);
}

/** true when `viewerId` has blocked the author of `postId` (the page of such a post is not shown to them). */
export async function viewerBlockedAuthor(env: Pick<Env, 'DB'>, viewerId: string | null, postId: string): Promise<boolean> {
  if (!viewerId) return false;
  try {
    return !!(await env.DB
      .prepare('SELECT 1 AS x FROM posts po JOIN chat_blocks b ON b.blocker_id = ?2 AND b.blocked_id = po.user_id WHERE po.id = ?1')
      .bind(postId, viewerId)
      .first());
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}
