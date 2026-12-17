/**
 * Channel groups: the person's own named sets of channels (one per product, say), used to switch Inbox and Analytics between them.
 * A group only lists channels; it changes nothing about posting. At most MAX_GROUPS groups of any size; a channel may sit in several.
 * Tables: channel_groups, channel_group_members (migration 0053). Until it is applied every call just sees "no groups".
 */
import type { Env } from '../../../types';

export const MAX_GROUPS = 20;
export interface Group { id: string; name: string; channelIds: string[] }
type Db = Pick<Env, 'DB'>;

const cleanName = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 40) : '');

export async function listGroups(env: Db, userId: string): Promise<Group[]> {
  try {
    const g = (await env.DB.prepare('SELECT id, name FROM channel_groups WHERE user_id = ?1 ORDER BY position, created_at').bind(userId).all<{ id: string; name: string }>()).results ?? [];
    if (!g.length) return [];
    const m = (await env.DB.prepare('SELECT m.group_id AS g, m.channel_id AS c FROM channel_group_members m JOIN channel_groups x ON x.id = m.group_id JOIN channels c ON c.id = m.channel_id AND c.user_id = x.user_id WHERE x.user_id = ?1').bind(userId).all<{ g: string; c: string }>()).results ?? [];
    return g.map((x) => ({ id: x.id, name: x.name, channelIds: m.filter((r) => r.g === x.id).map((r) => r.c) }));
  } catch { return []; }
}

/** the ids of `ids` that are this person's own channels */
async function ownChannels(env: Db, userId: string, ids: unknown): Promise<string[]> {
  if (!Array.isArray(ids)) return [];
  const asked = [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.length <= 64))].slice(0, 200);
  if (!asked.length) return [];
  const { results } = await env.DB.prepare(`SELECT id FROM channels WHERE user_id = ?1 AND id IN (${asked.map((_, i) => `?${i + 2}`).join(',')})`).bind(userId, ...asked).all<{ id: string }>();
  return (results ?? []).map((r) => r.id);
}

export type SaveResult = { ok: true; group: Group } | { ok: false; status: number; error: string };

/** creates the group (no id) or changes it (id): the name and the whole list of channels */
export async function saveGroup(env: Db, userId: string, input: { id?: unknown; name?: unknown; channelIds?: unknown }): Promise<SaveResult> {
  const name = cleanName(input.name);
  if (!name) return { ok: false, status: 400, error: 'Give the group a name.' };
  const channelIds = await ownChannels(env, userId, input.channelIds);
  if (!channelIds.length) return { ok: false, status: 400, error: 'Pick at least one channel.' };
  try {
    let id: string;
    if (typeof input.id === 'string' && input.id) {
      const own = await env.DB.prepare('SELECT id FROM channel_groups WHERE id = ?1 AND user_id = ?2').bind(input.id, userId).first();
      if (!own) return { ok: false, status: 404, error: 'No such group.' };
      id = input.id;
      await env.DB.prepare('UPDATE channel_groups SET name = ?1 WHERE id = ?2').bind(name, id).run();
    } else {
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM channel_groups WHERE user_id = ?1').bind(userId).first<{ n: number }>();
      if ((n?.n ?? 0) >= MAX_GROUPS) return { ok: false, status: 409, error: `You can have up to ${MAX_GROUPS} groups.` };
      id = crypto.randomUUID();
      await env.DB.prepare('INSERT INTO channel_groups (id, user_id, name, position) VALUES (?1, ?2, ?3, ?4)').bind(id, userId, name, n?.n ?? 0).run();
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM channel_group_members WHERE group_id = ?1').bind(id),
      ...channelIds.map((c) => env.DB.prepare('INSERT INTO channel_group_members (group_id, channel_id) VALUES (?1, ?2)').bind(id, c)),
    ]);
    return { ok: true, group: { id, name, channelIds } };
  } catch { return { ok: false, status: 503, error: 'Groups need one database update (npm run db:migrate:channel-groups).' }; }
}

export async function deleteGroup(env: Db, userId: string, id: string): Promise<boolean> {
  try { return Boolean((await env.DB.prepare('DELETE FROM channel_groups WHERE id = ?1 AND user_id = ?2').bind(id, userId).run()).meta?.changes); } catch { return false; }
}

/** the channel ids of one of this person's groups, or null when the id is not theirs / not given */
export async function groupChannels(env: Db, userId: string, id: string | null): Promise<string[] | null> {
  if (!id) return null;
  return (await listGroups(env, userId)).find((g) => g.id === id)?.channelIds ?? null;
}
