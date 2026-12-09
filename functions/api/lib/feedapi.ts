/** Shared by the feed routes: who is looking (if anybody), and the JSON shape of a post or a comment. */
import type { Env } from '../../../types';
import { requireUser } from './auth';
import type { Comment } from './comments';
import { ROOT_DOMAIN, siteOf } from './hosts';
import type { FeedPost } from './profileposts';

/** The signed-in account that is looking, or null for a visitor. Never an error: the feed is public. */
export async function viewerId(request: Request, env: Env): Promise<string | null> {
  if (!request.headers.get('cookie') && !request.headers.get('authorization')) return null;
  const auth = await requireUser(request, env);
  return auth.ok ? auth.userId : null;
}

export const siteOrigin = (request: Request): string => {
  const url = new URL(request.url);
  return siteOf(url.hostname) === 'other' ? url.origin : `https://${ROOT_DOMAIN}`;
};

export interface PostDto {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  content: string;
  imageUrl: string | null;
  sentAt: number;
  likes: number;
  comments: number;
  reposts: number;
  /** the author has the check mark (given by hand in the admin) */
  verified: boolean;
  /** only present when somebody is signed in */
  liked?: boolean;
  /** only present when somebody is signed in */
  reposted?: boolean;
}

export function toDto(
  p: FeedPost, site: string, liked: Set<string> | null, comments: Record<string, number> | null,
  reposts: Record<string, number> | null = null, reposted: Set<string> | null = null, verified: Set<string> | null = null,
): PostDto {
  const dto: PostDto = {
    id: p.id, handle: p.handle, name: p.name, avatarUrl: p.avatarKey ? `${site}/api/media/${p.avatarKey}` : null,
    content: p.content, imageUrl: p.image, sentAt: p.sentAt, likes: p.likes,
    comments: comments ? (comments[p.id] ?? 0) : 0, reposts: reposts ? (reposts[p.id] ?? 0) : 0, verified: verified ? verified.has(p.handle) : false,
  };
  if (liked) dto.liked = liked.has(p.id);
  if (reposted) dto.reposted = reposted.has(p.id);
  return dto;
}

export interface CommentDto {
  id: string;
  postId: string;
  handle: string | null;
  name: string;
  avatarUrl: string | null;
  body: string;
  createdAt: number;
  /** null for a comment, the id of its top-level comment for a reply */
  parentId: string | null;
  /** top-level comments only: how many replies it has and the first few of them, oldest first */
  replyCount?: number;
  replies?: CommentDto[];
  /** only present when somebody is signed in: whether they may delete it */
  mine?: boolean;
}

export function toCommentDto(c: Comment, site: string, viewer: string | null): CommentDto {
  const dto: CommentDto = {
    id: c.id, postId: c.postId, handle: c.handle, name: c.name, avatarUrl: c.avatarKey ? `${site}/api/media/${c.avatarKey}` : null,
    body: c.body, createdAt: c.createdAt, parentId: c.parentId,
  };
  if (c.replyCount !== undefined) dto.replyCount = c.replyCount;
  if (c.replies) dto.replies = c.replies.map((r) => toCommentDto(r, site, viewer));
  if (viewer) dto.mine = c.userId === viewer;
  return dto;
}
