/**
 * The search box of the feed (feed.vaneapp.dev): one box for authors and hashtags.
 *
 *   "@anna"   authors only        "#vane"   hashtags only        "anna"   both: authors whose name or handle contains it, tags that start with it
 *
 * Authors are the ones the Authors page lists (a live public profile: switched on, a connected channel, not hidden by the admin), found by the same
 * search (lib/authors.ts, listAuthors): checked authors first, then names that START with the text, then pinned, then the newest. A hashtag is
 * searched by what it starts with (lib/hashtags.ts, searchTags). The answer is the same for everybody, so it is safe to cache for a minute.
 * An author is searched from 2 characters on (one letter would match half of the page); a tag from 1, as in the composer.
 */
import type { Env } from '../../../types';
import { listAuthors } from './authors';
import { searchTags, type TagCount } from './hashtags';
import { isMissingTable } from './socials';

export const MAX_QUERY = 60;
export const MIN_AUTHOR_QUERY = 2;
export const AUTHORS_SHOWN = 5;
export const TAGS_SHOWN = 5;

export interface SearchQuery {
  /** what was typed without the leading @ or # */
  term: string;
  authors: boolean;
  tags: boolean;
}

export interface FoundAuthor {
  handle: string;
  name: string;
  avatarUrl: string | null;
  verified: boolean;
  /** in the promotion program: the small star */
  star: boolean;
}

/** What the box is asking for, or null when there is nothing to look for. */
export function parseSearch(raw: unknown): SearchQuery | null {
  if (typeof raw !== 'string') return null;
  const t = raw.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
  const first = t.charAt(0);
  const term = first === '#' || first === '@' ? t.slice(1).trim() : t;
  if (!term) return null;
  const authors = first !== '#' && term.length >= MIN_AUTHOR_QUERY;
  const tags = first !== '@';
  return authors || tags ? { term, authors, tags } : null;
}

export async function searchFeed(env: Env, raw: unknown, origin: string): Promise<{ authors: FoundAuthor[]; tags: TagCount[] }> {
  const q = parseSearch(raw);
  if (!q) return { authors: [], tags: [] };
  const [authors, tags] = await Promise.all([
    q.authors
      ? listAuthors(env, { filter: { kind: 'new' }, q: q.term, page: 1, viewerTopics: [], viewerId: null })
        .then((r) => r.authors.slice(0, AUTHORS_SHOWN).map((a): FoundAuthor => ({
          handle: a.handle, name: a.name, avatarUrl: a.avatarKey ? `${origin}/api/media/${a.avatarKey}` : null, verified: a.verified, star: a.star,
        })))
        .catch((err): FoundAuthor[] => { if (isMissingTable(err)) return []; throw err; })
      : Promise.resolve([] as FoundAuthor[]),
    q.tags
      ? searchTags(env, q.term, TAGS_SHOWN).catch((err): TagCount[] => { if (isMissingTable(err)) return []; throw err; })
      : Promise.resolve([] as TagCount[]),
  ]);
  return { authors, tags };
}
