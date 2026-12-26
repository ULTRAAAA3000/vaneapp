/**
 * Edit a post that is still scheduled: its text, its time, its picture. Used by the connector's vane_update_post.
 *
 * The posts of one group are separate rows (one per channel), so the change is made on every row of the group that is still
 * 'scheduled', in one batch. A row the sender has already taken ('processing') or finished is left alone. The new values go through
 * the same checks as a new post (validateCreatePost): text limits per network, moderation, pictures, a time in the future, channels
 * that are still mine and active, networks switched off. Changing a post never uses quota: the unit was taken when it was accepted.
 *
 * A test key (dryRun) runs every check and changes nothing, like the rest of the test mode.
 */
import type { Env } from '../../../types';
import { validateCreatePost } from '../posts/create';
import { UUID_RE } from './http';
import { altOf, mediaKeysOf } from './media';
import { indexPosts } from './hashtags';
import { isMissingTable } from './socials';

export interface EditPatch {
  /** new text; undefined = keep */
  content?: string;
  /** new picture (an https URL); null = remove it; undefined = keep */
  mediaUrl?: string | null;
  /** new description of the picture or video; '' = remove it; undefined = keep (a new picture starts without one) */
  mediaAlt?: string;
  /** new time, unix seconds; undefined = keep */
  scheduledAt?: number;
}

export type EditResult =
  | { ok: true; test: boolean; channels: { name: string; platform: string }[]; skipped: number; scheduledAt: number; content: string; mediaUrl: string | null }
  | { ok: false; status: number; code: string; error: string };

interface Row { id: string; channel_id: string; channel_name: string; channel_type: string; content: string; media_keys: string; scheduled_at: number; status: string }

const firstMedia = (json: string): string | null => {
  try { const a = JSON.parse(json); return Array.isArray(a) && typeof a[0] === 'string' ? a[0] : null; } catch { return null; }
};
const refuse = (status: number, code: string, error: string): EditResult => ({ ok: false, status, code, error });

export async function editScheduledGroup(env: Env, userId: string, groupId: string, patch: EditPatch, dryRun: boolean): Promise<EditResult> {
  if (!UUID_RE.test(groupId)) return refuse(404, 'not_found', 'No post has that group id.');
  const { results: rows } = await env.DB
    .prepare(`SELECT p.id, p.channel_id, c.name AS channel_name, c.type AS channel_type, p.content, p.media_keys, p.scheduled_at, p.status
                FROM posts p JOIN channels c ON c.id = p.channel_id
               WHERE p.user_id = ?1 AND (p.group_id = ?2 OR (p.group_id IS NULL AND p.id = ?2)) ORDER BY c.name, p.id`)
    .bind(userId, groupId)
    .all<Row>();
  if (!rows.length) return refuse(404, 'not_found', 'No post has that group id.');
  const open = rows.filter((r) => r.status === 'scheduled');
  if (!open.length) {
    const states = [...new Set(rows.map((r) => r.status))].join(', ');
    return refuse(409, 'not_scheduled', `That post can no longer be edited: it is ${states}. Only a post that is still scheduled can be changed.`);
  }

  const now = Math.floor(Date.now() / 1000);
  const base = open[0];
  const scheduledAt = patch.scheduledAt ?? base.scheduled_at;
  if (patch.scheduledAt === undefined && base.scheduled_at <= now) {
    return refuse(409, 'due_now', 'That post is due right now and is about to be sent, so its text can no longer be changed. Give a new scheduled_at in the future to move it.');
  }
  const content = patch.content ?? base.content;
  const mediaUrl = patch.mediaUrl === undefined ? firstMedia(base.media_keys) : patch.mediaUrl;
  const mediaAlt = patch.mediaAlt ?? (patch.mediaUrl === undefined ? altOf(base.media_keys) : '');
  if (patch.mediaAlt && !mediaUrl) return refuse(400, 'no_media', 'This post has no picture or video to describe.');

  // The same rules as a new post, for the values the post will have after the change.
  const checked = await validateCreatePost(env, userId, { content, mediaUrl, mediaAlt, channelIds: open.map((r) => r.channel_id), scheduledAt });
  if (!checked.ok) {
    const d = (await checked.response.json().catch(() => null)) as { error?: string; code?: string } | null;
    return refuse(checked.response.status, d?.code ?? 'invalid', d?.error ?? 'The change is not valid.');
  }
  const v = checked.v;
  const channels = open.map((r) => ({ name: r.channel_name, platform: r.channel_type }));
  const done: EditResult = { ok: true, test: dryRun, channels, skipped: rows.length - open.length, scheduledAt: v.scheduledAt, content: v.content, mediaUrl: v.mediaUrl };
  if (dryRun) return done;

  const update = env.DB.prepare(`UPDATE posts SET content = ?3, media_keys = ?4, scheduled_at = ?5, updated_at = ?6 WHERE id = ?1 AND user_id = ?2 AND status = 'scheduled'`);
  const stmts = open.map((r) => update.bind(
    r.id, userId,
    patch.content !== undefined ? v.content : r.content,
    patch.mediaUrl === undefined && patch.mediaAlt === undefined ? r.media_keys : mediaKeysOf(v.mediaUrl, v.mediaAlt),
    v.scheduledAt, now,
  ));
  let changed = open.length;
  try {
    const res = (await env.DB.batch(stmts)) as unknown;
    if (Array.isArray(res)) changed = res.reduce((n: number, r: { meta?: { changes?: number } } | undefined) => n + (r?.meta?.changes ?? 0), 0);
  } catch (err) {
    console.error('post edit failed', err instanceof Error ? err.message : 'unknown');
    return refuse(500, 'edit_failed', 'Could not change the post. Please try again.');
  }
  // The sender took it between the check and the change: nothing was edited.
  if (changed === 0) return refuse(409, 'not_scheduled', 'That post was just taken by the sender, so it can no longer be changed.');

  // The tags of a post on the author's own page follow its text.
  if (patch.content !== undefined) {
    const own = open.filter((r) => r.channel_type === 'vane');
    if (own.length) {
      try {
        const ids = own.map((r) => r.id);
        await env.DB.prepare(`DELETE FROM post_hashtags WHERE post_id IN (${ids.map((_, i) => `?${i + 1}`).join(',')})`).bind(...ids).run();
        await indexPosts(env, own.map((r) => ({ id: r.id, content: v.content, at: v.scheduledAt })));
      } catch (err) {
        if (!isMissingTable(err)) console.error('hashtags not re-indexed', err instanceof Error ? err.message : 'unknown');
      }
    }
  }
  return done;
}
