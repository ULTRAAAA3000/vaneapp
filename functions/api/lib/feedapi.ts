/** Shared by the feed routes: who is looking (if anybody), and the JSON shape of a post. */
import type { Env } from '../../../types';
import { requireUser } from './auth';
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
  /** only present when somebody is signed in */
  liked?: boolean;
}

export function toDto(p: FeedPost, site: string, liked: Set<string> | null): PostDto {
  const dto: PostDto = {
    id: p.id, handle: p.handle, name: p.name, avatarUrl: p.avatarKey ? `${site}/api/media/${p.avatarKey}` : null,
    content: p.content, imageUrl: p.image, sentAt: p.sentAt, likes: p.likes,
  };
  if (liked) dto.liked = liked.has(p.id);
  return dto;
}
