/**
 * GET  /api/profile — your own public profile (vaneapp.dev/@handle), whether it is actually publishable, and the networks you have connected (the /profile page).
 * PUT  /api/profile — create or update it. `enabled: true` is refused while no channel is connected.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { ROOT_DOMAIN, siteOf } from '../lib/hosts';
import {
  bioProblem, connectedNetworks, getOwnProfile, handleProblem, handleTaken, hasConnectedChannel, normalizeHandle, parseLinks, type ProfileRow,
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
    links: row ? (JSON.parse(row.links) as unknown[]) : [],
    enabled: row?.enabled === 1,
    publicUrl: row?.enabled === 1 ? `${site}/@${row.handle}` : null,
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const row = await getOwnProfile(env, auth.userId);
  const hasChannel = await hasConnectedChannel(env, auth.userId);
  return json({ ok: true, profile: view(row, request), hasChannel, networks: await connectedNetworks(env, auth.userId) });
};

/** The media key must belong to this user and be an image, or be null to clear the picture. */
async function ownedImageKey(env: Env, userId: string, key: unknown): Promise<{ ok: true; key: string | null } | { ok: false; error: string }> {
  if (key === null || key === undefined) return { ok: true, key: null };
  if (typeof key !== 'string') return { ok: false, error: 'Invalid picture.' };
  const row = await env.DB.prepare('SELECT 1 AS x FROM media_assets WHERE user_id = ?1 AND r2_key = ?2 AND kind = \'image\'').bind(userId, key).first();
  return row ? { ok: true, key } : { ok: false, error: 'Upload the picture first, then save the profile.' };
}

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

  // the rest always saves; "enabled" only takes effect once a channel is connected (the dashboard explains why)
  const enabled = b.enabled === true && (await hasConnectedChannel(env, auth.userId));

  await env.DB
    .prepare(
      `INSERT INTO profiles (user_id, handle, name, bio, avatar_key, background_key, links, enabled, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, unixepoch())
       ON CONFLICT(user_id) DO UPDATE SET handle = ?2, name = ?3, bio = ?4, avatar_key = ?5, background_key = ?6, links = ?7, enabled = ?8, updated_at = unixepoch()`,
    )
    .bind(auth.userId, handle, name, bio, avatar.key, background.key, JSON.stringify(links), enabled ? 1 : 0)
    .run();

  const row = await getOwnProfile(env, auth.userId);
  return json({ ok: true, profile: view(row, request), hasChannel: await hasConnectedChannel(env, auth.userId) });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
