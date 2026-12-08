/**
 * GET  /api/profile — your own public profile (vaneapp.dev/@handle), whether it is actually publishable, the networks you have connected (the /profile page),
 *                      the list of networks a link can point at, and links worth offering from the connected channels.
 * PUT  /api/profile — create or update it. `enabled` is saved as given; the page goes public only while a channel is connected.
 *                      While the profile is live the account also has a 'vane' channel, so a post can be published to the profile (lib/profileposts.ts).
 *                      `showLiked` (boolean) makes the Liked tab public (default) or private.
 *                      `showReposted` (boolean) makes the Reposted tab public (default) or private.
 *                      `showInSearch` (boolean) lets search engines list the page (default) or asks them not to (lib/profilesearch.ts).
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { ROOT_DOMAIN, siteOf } from '../lib/hosts';
import { platformCatalog, platformOf, suggestLinks } from '../lib/profilelinks';
import { setShowLiked, setShowReposted, showLiked, showReposted, syncProfileChannel } from '../lib/profileposts';
import { setShowInSearch, showInSearch } from '../lib/profilesearch';
import {
  bioProblem, connectedNetworks, getOwnProfile, handleProblem, handleTaken, hasConnectedChannel, normalizeHandle, ownedImageKey, parseLinks, type ProfileRow,
} from '../lib/profiles';

const MAX_NAME = 60;
const MAX_BIO = 280;

const origin = (request: Request): string => {
  const url = new URL(request.url);
  return siteOf(url.hostname) === 'other' ? url.origin : `https://${ROOT_DOMAIN}`;
};

function view(row: ProfileRow | null, request: Request) {
  const site = origin(request);
  const mediaUrl = (key: string | null): string | null => (key ? `${site}/api/media/${key}` : null);
  return {
    handle: row?.handle ?? '',
    name: row?.name ?? '',
    bio: row?.bio ?? '',
    avatarUrl: mediaUrl(row?.avatar_key ?? null),
    avatarKey: row?.avatar_key ?? null,
    backgroundUrl: mediaUrl(row?.background_key ?? null),
    backgroundKey: row?.background_key ?? null,
    links: row ? (JSON.parse(row.links) as { label: string; url: string }[]).map((l) => ({ ...l, network: platformOf(l.url).id })) : [],
    enabled: row?.enabled === 1,
    showLiked: true,
    showReposted: true,
    showInSearch: true,
    publicUrl: row?.enabled === 1 ? `${site}/@${row.handle}` : null,
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const row = await getOwnProfile(env, auth.userId);
  const hasChannel = await hasConnectedChannel(env, auth.userId);
  const channels = await env.DB.prepare('SELECT type, name FROM channels WHERE user_id = ?1 AND is_active = 1 AND type != \'vane\' ORDER BY created_at').bind(auth.userId).all<{ type: string; name: string }>();
  const profile = { ...view(row, request), showLiked: await showLiked(env, auth.userId), showReposted: await showReposted(env, auth.userId), showInSearch: await showInSearch(env, auth.userId) };
  return json({
    ok: true, profile, hasChannel, networks: await connectedNetworks(env, auth.userId),
    platforms: platformCatalog(), suggestions: suggestLinks(channels.results),
  });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 8192);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  const handle = normalizeHandle(typeof b.handle === 'string' ? b.handle : '');
  const hp = handleProblem(handle);
  if (hp) return failCode(400, 'bad_handle', hp);
  if (await handleTaken(env, handle, auth.userId)) return failCode(409, 'handle_taken', 'This handle is already taken.');

  const name = typeof b.name === 'string' ? b.name.trim().slice(0, MAX_NAME) : '';
  const bio = typeof b.bio === 'string' ? b.bio.trim().slice(0, MAX_BIO) : '';
  const textBad = bioProblem(env, name, bio);
  if (textBad) return fail(422, textBad);

  const { problem: linksBad, links } = parseLinks(b.links);
  if (linksBad) return failCode(400, 'bad_links', linksBad);

  const avatar = await ownedImageKey(env, auth.userId, b.avatarKey);
  if (!avatar.ok) return failCode(400, 'bad_avatar', avatar.error);
  const background = await ownedImageKey(env, auth.userId, b.backgroundKey);
  if (!background.ok) return failCode(400, 'bad_background', background.error);

  // "enabled" is the person's choice and is saved as given. Whether the page is really public is decided where it is shown, and that needs
  // a connected channel (isPublishable, the sitemap, the authors list, follows), so a profile switched on before the first channel just waits
  // for one ("Waiting for a channel" on /profile). Saving 0 here instead lost the choice silently: the switch came back off after Save.
  const enabled = b.enabled === true;

  // First, before anything is saved. The form sends this switch with every Save, so a database without the column yet must keep accepting
  // saves: "on" is what it means anyway. Only "off" cannot be lost silently (a keep-me-out-of-search that did not stick is worse than a refusal).
  if (typeof b.showInSearch === 'boolean') {
    const stored = await setShowInSearch(env, auth.userId, b.showInSearch);
    if (!stored && b.showInSearch === false) return fail(503, 'The search switch needs one database update first (npm run db:migrate:profile-search). Nothing was saved.');
  }
  await env.DB
    .prepare(
      `INSERT INTO profiles (user_id, handle, name, bio, avatar_key, background_key, links, enabled, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, unixepoch())
       ON CONFLICT(user_id) DO UPDATE SET handle = ?2, name = ?3, bio = ?4, avatar_key = ?5, background_key = ?6, links = ?7, enabled = ?8, updated_at = unixepoch()`,
    )
    .bind(auth.userId, handle, name, bio, avatar.key, background.key, JSON.stringify(links), enabled ? 1 : 0)
    .run();

  // the profile's own channel follows the profile: on while it is live, off otherwise
  await syncProfileChannel(env, auth.userId, handle, enabled);
  if (typeof b.showLiked === 'boolean') await setShowLiked(env, auth.userId, b.showLiked);
  if (typeof b.showReposted === 'boolean') await setShowReposted(env, auth.userId, b.showReposted);

  const row = await getOwnProfile(env, auth.userId);
  return json({
    ok: true,
    profile: { ...view(row, request), showLiked: await showLiked(env, auth.userId), showReposted: await showReposted(env, auth.userId), showInSearch: await showInSearch(env, auth.userId) },
    hasChannel: await hasConnectedChannel(env, auth.userId),
  });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
