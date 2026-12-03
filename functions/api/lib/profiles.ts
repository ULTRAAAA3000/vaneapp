/**
 * Public author profile (vaneapp.dev/@handle). See documentation/future/public-page.md for the design.
 * Shown and indexed only when the row is enabled AND the author has at least one active channel; otherwise the page is a 404.
 */
import type { Env } from '../../../types';
import { networkName } from './postpreview';
import { publicHttpsUrl } from './netsafe';
import { textProblem } from './moderation';
import { type AuthorCard, similarByTopics } from './authors';
import { getPromo, withHiddenFilter } from './profilepromo';
import { isMissingTable } from './socials';

export const HANDLE_RE = /^[a-z0-9_-]{3,30}$/;

const RESERVED = new Set([
  'admin', 'app', 'api', 'studio', 'analytics', 'login', 'signup', 'register', 'logout', 'pricing', 'security',
  'changelog', 'about', 'partners', 'wordpress', 'privacy', 'terms', 'checkout', 'assets', 'static', 'public',
  'p', 'autoposter', 'ru', 'uk', 'sitemap', 'robots', 'favicon', 'vane', 'vaneapp', 'www', 'mail', 'ftp', 'blog',
  'help', 'support', 'status', 'docs', 'media', 'networks', 'developers', 'integrations', 'official', 'team',
  'staff', 'moderator', 'moderation', 'report', 'contact', 'me', 'null', 'undefined', 'copy', 'reset', 'connect',
]);

export interface LinkItem { label: string; url: string }

export interface ProfileRow {
  user_id: string;
  handle: string;
  name: string;
  bio: string;
  avatar_key: string | null;
  background_key: string | null;
  links: string;
  enabled: number;
  created_at: number;
}

/** null = fine, otherwise the message to show. */
export function handleProblem(handle: unknown): string | null {
  if (typeof handle !== 'string') return 'Choose a handle.';
  const h = handle.trim().toLowerCase();
  if (!HANDLE_RE.test(h)) return 'A handle is 3 to 30 characters: lowercase letters, numbers, "_" and "-" only.';
  if (RESERVED.has(h)) return 'This handle is reserved. Please choose another one.';
  return null;
}

export const normalizeHandle = (handle: string): string => handle.trim().toLowerCase();

const MAX_LINKS = 8;
const MAX_LABEL = 40;

/** null = fine, otherwise the message to show. Also returns the cleaned list via `out` when valid. */
export function parseLinks(raw: unknown): { problem: string | null; links: LinkItem[] } {
  if (raw === undefined || raw === null) return { problem: null, links: [] };
  if (!Array.isArray(raw)) return { problem: 'Links must be a list.', links: [] };
  if (raw.length > MAX_LINKS) return { problem: `Up to ${MAX_LINKS} links.`, links: [] };
  const links: LinkItem[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return { problem: 'Each link needs a label and a URL.', links: [] };
    const label = typeof (item as { label?: unknown }).label === 'string' ? (item as { label: string }).label.trim().slice(0, MAX_LABEL) : '';
    const url = publicHttpsUrl((item as { url?: unknown }).url);
    if (!url) return { problem: 'Each link must be a public https address.', links: [] };
    links.push({ label: label || networkGuess(url), url });
  }
  return { problem: null, links };
}

const GUESS: [RegExp, string][] = [
  [/instagram\.com/i, 'Instagram'], [/tiktok\.com/i, 'TikTok'], [/threads\.net/i, 'Threads'],
  [/bsky\.app/i, 'Bluesky'], [/(^|\.)x\.com|twitter\.com/i, 'X'], [/youtube\.com|youtu\.be/i, 'YouTube'],
  [/t\.me|telegram\.(me|org)/i, 'Telegram'], [/mastodon|\.social/i, 'Mastodon'], [/linkedin\.com/i, 'LinkedIn'],
  [/facebook\.com/i, 'Facebook'], [/pinterest\./i, 'Pinterest'], [/dev\.to/i, 'Dev.to'], [/discord\./i, 'Discord'],
];
function networkGuess(url: string): string {
  const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
  return GUESS.find(([re]) => re.test(host))?.[1] ?? 'Link';
}

export { networkName };

export async function getOwnProfile(env: Env, userId: string): Promise<ProfileRow | null> {
  return env.DB.prepare('SELECT * FROM profiles WHERE user_id = ?1').bind(userId).first<ProfileRow>();
}

export async function getProfileByHandle(env: Env, handle: string): Promise<ProfileRow | null> {
  return env.DB.prepare('SELECT * FROM profiles WHERE handle = ?1 COLLATE NOCASE').bind(handle).first<ProfileRow>();
}

export async function handleTaken(env: Env, handle: string, exceptUserId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT 1 AS x FROM profiles WHERE handle = ?1 COLLATE NOCASE AND user_id != ?2').bind(handle, exceptUserId).first();
  return !!row;
}

export async function hasConnectedChannel(env: Env, userId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT 1 AS x FROM channels WHERE user_id = ?1 AND is_active = 1 LIMIT 1').bind(userId).first();
  return !!row;
}

/** The networks (one entry per network, not per channel) the account has connected, for the "Networks" row of the own profile page. */
export async function connectedNetworks(env: Env, userId: string): Promise<{ type: string; name: string }[]> {
  const r = await env.DB.prepare('SELECT DISTINCT type FROM channels WHERE user_id = ?1 AND is_active = 1 ORDER BY type').bind(userId).all<{ type: string }>();
  return r.results.map((x) => ({ type: x.type, name: networkName(x.type) }));
}

/** A profile is live on the public page only when it is switched on, has a connected channel and was not hidden by the admin; checked again at render time, not only on save. */
export async function isPublishable(env: Env, row: Pick<ProfileRow, 'enabled' | 'user_id'>): Promise<boolean> {
  if (row.enabled !== 1 || !(await hasConnectedChannel(env, row.user_id))) return false;
  return (await getPromo(env, row.user_id))?.hidden !== 1;
}

/** The plain list: other live profiles that share at least one network with this author, newest first. Works before the Authors tables exist. */
async function similarByNetwork(env: Env, userId: string, types: string[], limit: number): Promise<AuthorCard[]> {
  if (!types.length) return [];
  // the join itself requires a matching active channel to exist, so every row is already publishable on that count
  const placeholders = types.map((_, i) => `?${i + 3}`).join(', ');
  const { results } = await withHiddenFilter((hidden) => env.DB
    .prepare(
      `SELECT DISTINCT p.handle, p.name, p.avatar_key, p.created_at
         FROM profiles p JOIN channels c ON c.user_id = p.user_id AND c.is_active = 1
        WHERE p.enabled = 1 AND p.user_id != ?1 AND c.type IN (${placeholders}) ${hidden}
        ORDER BY p.created_at DESC LIMIT ?2`,
    )
    .bind(userId, limit, ...types)
    .all<{ handle: string; name: string; avatar_key: string | null }>());
  return results.map((r) => ({ handle: r.handle, name: r.name || r.handle, bio: '', avatarKey: r.avatar_key, verified: false, star: false }));
}

/**
 * "Similar authors" under a public profile: live authors who share a topic with this one (pinned ones first among them) or a network;
 * see similarByTopics. Before the Authors tables are applied it is the plain network list, so public pages never break.
 */
export async function similarAuthors(env: Env, userId: string, limit = 6): Promise<AuthorCard[]> {
  const mine = await env.DB.prepare('SELECT DISTINCT type FROM channels WHERE user_id = ?1 AND is_active = 1').bind(userId).all<{ type: string }>();
  const types = mine.results.map((r) => r.type);
  try {
    return await similarByTopics(env, userId, types, limit);
  } catch (err) {
    if (!isMissingTable(err)) throw err;
    return similarByNetwork(env, userId, types, limit);
  }
}


/** The media key must belong to this user and be an image, or be null to clear the picture. */
export async function ownedImageKey(env: Env, userId: string, key: unknown): Promise<{ ok: true; key: string | null } | { ok: false; error: string }> {
  if (key === null || key === undefined) return { ok: true, key: null };
  if (typeof key !== 'string') return { ok: false, error: 'Invalid picture.' };
  const row = await env.DB.prepare('SELECT 1 AS x FROM media_assets WHERE user_id = ?1 AND r2_key = ?2 AND kind = \'image\'').bind(userId, key).first();
  return row ? { ok: true, key } : { ok: false, error: 'Upload the picture first, then save the profile.' };
}

export const bioProblem = (env: Env, name: string, bio: string): string | null => textProblem(env, name, bio);
