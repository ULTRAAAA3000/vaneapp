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

/** The size of a picture or video in pixels, when the library knows it (an upload of a picture records it; a video does not). */
export type MediaSizes = Record<string, { width: number; height: number }>;

export interface PostMedia {
  type: 'image' | 'video';
  url: string;
  /** null when not known: the page then takes the shape from the file once it has loaded */
  width: number | null;
  height: number | null;
}

export interface PostDto {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  content: string;
  /** the picture (kept for older pages); `media` is the same picture or a video, with its size */
  imageUrl: string | null;
  media: PostMedia | null;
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
  /** only present when somebody is signed in: they wrote it */
  mine?: boolean;
}

/** The library key of a media address: `https://host/api/media/<key>` → `<key>`. */
const mediaKey = (url: string | null | undefined): string | null => {
  const m = typeof url === 'string' ? /\/api\/media\/([^/?#]+)$/.exec(url.split(/[?#]/)[0] as string) : null;
  return m ? (m[1] as string) : null;
};

/**
 * The sizes of the pictures of these posts, one query, so the page can keep the right shape for a picture before it has loaded (nothing jumps).
 * Only decoration: when the table is missing or the query fails the answer is just empty and the page measures the file itself.
 */
export async function mediaSizes(env: Env, posts: FeedPost[]): Promise<MediaSizes> {
  const keys = [...new Set(posts.map((p) => mediaKey(p.image ?? p.video ?? null)).filter((k): k is string => !!k))].slice(0, 90);
  if (!keys.length) return {};
  try {
    const { results } = await env.DB.prepare(`SELECT r2_key, width, height FROM media_assets WHERE r2_key IN (${keys.map(() => '?').join(',')}) AND width > 0 AND height > 0`)
      .bind(...keys).all<{ r2_key: string; width: number; height: number }>();
    const out: MediaSizes = {};
    for (const r of results) out[r.r2_key] = { width: r.width, height: r.height };
    return out;
  } catch {
    return {};
  }
}

export function toDto(
  p: FeedPost, site: string, liked: Set<string> | null, comments: Record<string, number> | null,
  reposts: Record<string, number> | null = null, reposted: Set<string> | null = null, verified: Set<string> | null = null,
  sizes: MediaSizes | null = null, own: Set<string> | null = null,
): PostDto {
  const url = p.image ?? p.video ?? null;
  const size = url ? sizes?.[mediaKey(url) ?? ''] : undefined;
  const dto: PostDto = {
    id: p.id, handle: p.handle, name: p.name, avatarUrl: p.avatarKey ? `${site}/api/media/${p.avatarKey}` : null,
    content: p.content, imageUrl: p.image,
    media: url ? { type: p.image ? 'image' : 'video', url, width: size?.width ?? null, height: size?.height ?? null } : null,
    sentAt: p.sentAt, likes: p.likes,
    comments: comments ? (comments[p.id] ?? 0) : 0, reposts: reposts ? (reposts[p.id] ?? 0) : 0, verified: verified ? verified.has(p.handle) : false,
  };
  if (liked) dto.liked = liked.has(p.id);
  if (reposted) dto.reposted = reposted.has(p.id);
  if (own) dto.mine = own.has(p.id);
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
