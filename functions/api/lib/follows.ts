/**
 * Follows between public profiles: a signed-in author follows another author from vaneapp.dev/@handle.
 * Rules: you need a profile of your own to follow (so everybody in a list can be opened), you cannot follow yourself, and a person shows
 * in a list or in a count only while their own public page is live (enabled, a real connected channel (the 'vane' channel that publishes to the page itself does not count), not hidden by the admin).
 * Nobody ever sees how many people someone follows: only the followers are counted and listed, and only the owner sees the lists.
 */
import type { Env } from '../../../types';
import { withHiddenFilter } from './profilepromo';
import { isMissingTable } from './socials';
import { FEED_ONLY } from './feedonly';

export const MAX_FOLLOWING = 1000;
export const PAGE_SIZE = 30;

/** SQL for "the profile `p` is live on its public page"; the admin's hidden filter is added by withHiddenFilter. */
const LIVE = `p.enabled = 1 AND (EXISTS (SELECT 1 FROM channels c WHERE c.user_id = p.user_id AND c.is_active = 1 AND c.type != 'vane') OR ${FEED_ONLY})`;

export interface FollowPerson { handle: string; name: string; avatarKey: string | null; youFollow: boolean }
interface PersonRow { handle: string; name: string; avatar_key: string | null; you_follow: number }

const toPerson = (r: PersonRow): FollowPerson => ({ handle: r.handle, name: r.name, avatarKey: r.avatar_key, youFollow: r.you_follow === 1 });

/** How many live profiles follow this person. A database without the table yet counts 0, so the public page keeps working. */
export async function followerCount(env: Env, userId: string): Promise<number> {
  try {
    const row = await withHiddenFilter((hidden) => env.DB
      .prepare(`SELECT COUNT(*) AS n FROM profile_follows f JOIN profiles p ON p.user_id = f.follower_id WHERE f.followee_id = ?1 AND ${LIVE} ${hidden}`)
      .bind(userId)
      .first<{ n: number }>());
    return row?.n ?? 0;
  } catch (err) {
    if (isMissingTable(err)) return 0;
    throw err;
  }
}

export async function isFollowing(env: Env, followerId: string, followeeId: string): Promise<boolean> {
  try {
    const row = await env.DB.prepare('SELECT 1 AS x FROM profile_follows WHERE follower_id = ?1 AND followee_id = ?2').bind(followerId, followeeId).first();
    return !!row;
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

/** One page of the people you follow (newest first). `more` says there is a next page; the total is deliberately not returned. */
export async function listFollowing(env: Env, userId: string, page: number): Promise<{ people: FollowPerson[]; more: boolean }> {
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `SELECT p.handle, p.name, p.avatar_key, 1 AS you_follow
         FROM profile_follows f JOIN profiles p ON p.user_id = f.followee_id
        WHERE f.follower_id = ?1 AND ${LIVE} ${hidden}
        ORDER BY f.created_at DESC, p.handle LIMIT ?2 OFFSET ?3`,
    )
    .bind(userId, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE)
    .all<PersonRow>());
  return { people: results.slice(0, PAGE_SIZE).map(toPerson), more: results.length > PAGE_SIZE };
}

/** One page of the people who follow you (newest first), each with whether you follow them back. */
export async function listFollowers(env: Env, userId: string, page: number): Promise<{ people: FollowPerson[]; more: boolean }> {
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `SELECT p.handle, p.name, p.avatar_key,
              EXISTS (SELECT 1 FROM profile_follows b WHERE b.follower_id = ?1 AND b.followee_id = p.user_id) AS you_follow
         FROM profile_follows f JOIN profiles p ON p.user_id = f.follower_id
        WHERE f.followee_id = ?1 AND ${LIVE} ${hidden}
        ORDER BY f.created_at DESC, p.handle LIMIT ?2 OFFSET ?3`,
    )
    .bind(userId, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE)
    .all<PersonRow>());
  return { people: results.slice(0, PAGE_SIZE).map(toPerson), more: results.length > PAGE_SIZE };
}

/** Follows (again is fine). false = the person already follows the limit of MAX_FOLLOWING people. */
export async function follow(env: Env, followerId: string, followeeId: string): Promise<boolean> {
  if (await isFollowing(env, followerId, followeeId)) return true;
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_follows WHERE follower_id = ?1').bind(followerId).first<{ n: number }>();
  if ((row?.n ?? 0) >= MAX_FOLLOWING) return false;
  await env.DB.prepare('INSERT OR IGNORE INTO profile_follows (follower_id, followee_id) VALUES (?1, ?2)').bind(followerId, followeeId).run();
  return true;
}

export async function unfollow(env: Env, followerId: string, followeeId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM profile_follows WHERE follower_id = ?1 AND followee_id = ?2').bind(followerId, followeeId).run();
}
