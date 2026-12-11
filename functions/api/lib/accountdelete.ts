/**
 * Deleting an account (POST /api/auth/delete). Everything that belongs to the person goes: the row in `users` takes with it, through
 * ON DELETE CASCADE, the profile, channels, posts, comments, likes, follows, blocks, keys and sessions; the uploaded files in R2 are removed
 * first (they are not reachable from the database any more once the rows are gone). Orders and invoices are part of the cascade too.
 *
 * Two things stop it, both with a message the person can act on:
 *   - a paid plan that is still running (provider other than "manual", period not over): they would lose what they paid for, so it has to be
 *     cancelled or run out first;
 *   - the account is banned right now (a lifted or expired ban does not count): a ban is kept by user id, so deleting the account would wipe it.
 */
import type { Env } from '../../../types';
import { emailConfigured, sendMail } from './mail';

export type DeleteRefusal = 'not_found' | 'wrong_email' | 'subscription_active' | 'banned' | 'workspace_has_members';

const R2_BATCH = 1000;   // one R2 delete call takes up to 1000 keys

/** Why this account cannot be deleted right now, or null. `confirm` is what the person typed (their e-mail). */
export async function deleteRefusal(env: Env, userId: string, confirm: string, teamOk = false): Promise<DeleteRefusal | null> {
  const user = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(userId).first<{ email: string }>();
  if (!user) return 'not_found';
  if (confirm.trim().toLowerCase() !== user.email.toLowerCase()) return 'wrong_email';
  const now = Math.floor(Date.now() / 1000);
  const sub = await env.DB
    .prepare(
      `SELECT 1 AS x FROM subscriptions
        WHERE user_id = ?1 AND plan != 'free' AND provider != 'manual' AND status IN ('active', 'past_due')
          AND (current_period_end IS NULL OR current_period_end > ?2)`,
    )
    .bind(userId, now)
    .first();
  if (sub) return 'subscription_active';
  if (!teamOk && (await ownedTeam(env, userId))) return 'workspace_has_members';   // their team would lose the workspace and everything in it
  try {
    if (await env.DB.prepare('SELECT 1 AS x FROM account_bans WHERE user_id = ?1 AND (until_at IS NULL OR until_at > ?2)').bind(userId, now).first()) return 'banned';
  } catch (err) {
    if (!/no such table/i.test(err instanceof Error ? err.message : String(err))) throw err;   // a database from before bans has none
  }
  return null;
}

/** The owner's workspace, when other people work in it. */
export async function ownedTeam(env: Env, userId: string): Promise<{ id: string; name: string; others: string[] } | null> {
  try {
    const w = await env.DB.prepare('SELECT id, name FROM workspaces WHERE owner_id = ?1').bind(userId).first<{ id: string; name: string }>();
    if (!w) return null;
    const { results } = await env.DB.prepare('SELECT u.email FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?1 AND m.user_id != ?2').bind(w.id, userId).all<{ email: string }>();
    return results.length ? { id: w.id, name: w.name, others: results.map((r) => r.email) } : null;
  } catch { return null; }   // the workspace tables are not there yet
}

/** Remove every uploaded file of the person from R2, then the account itself. Returns how many files were removed. */
export async function deleteAccount(env: Env, userId: string): Promise<number> {
  let files = 0;
  if (env.MEDIA) {
    const { results } = await env.DB
      .prepare('SELECT r2_key, thumb_key FROM media_assets WHERE user_id = ?1')
      .bind(userId)
      .all<{ r2_key: string; thumb_key: string | null }>();
    const keys = results.flatMap((r) => (r.thumb_key ? [r.r2_key, r.thumb_key] : [r.r2_key]));
    for (let i = 0; i < keys.length; i += R2_BATCH) await env.MEDIA.delete(keys.slice(i, i + R2_BATCH));
    files = keys.length;
  }
  await handOverWorkspaceWork(env, userId);
  const team = await ownedTeam(env, userId);
  await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(userId).run();
  if (team) await tellTeam(env, team);
  return files;
}

/**
 * A member who leaves by deleting the account does not take the team's work with them. The posts they wrote, the approval links they made
 * and what clients said through those links pass to the workspace owner; their own team comments go with them. (The owner's own workspace
 * is deleted with the owner: a workspace belongs to the one who pays for it.) Best effort: a missing table must not block the deletion.
 */
export async function handOverWorkspaceWork(env: Env, userId: string): Promise<void> {
  try {
    const w = await env.DB.prepare('SELECT w.id, w.owner_id FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ?1').bind(userId).first<{ id: string; owner_id: string }>();
    if (!w || w.owner_id === userId) return;
    await env.DB.prepare('UPDATE workspace_items SET author_id = ?2 WHERE workspace_id = ?1 AND author_id = ?3').bind(w.id, w.owner_id, userId).run();
    await env.DB.prepare('UPDATE approval_links SET created_by = ?2 WHERE workspace_id = ?1 AND created_by = ?3').bind(w.id, w.owner_id, userId).run();
    await env.DB.prepare('UPDATE workspace_comments SET author_id = ?2 WHERE author_id = ?3 AND client_label IS NOT NULL AND item_id IN (SELECT id FROM workspace_items WHERE workspace_id = ?1)').bind(w.id, w.owner_id, userId).run();
  } catch (err) {
    console.error('vane: handing over workspace work failed:', err instanceof Error ? err.message : 'unknown');
  }
}

/** The team of a workspace that went away with its owner's account is told, so nobody finds an empty screen without knowing why. Best effort. */
async function tellTeam(env: Env, team: { name: string; others: string[] }): Promise<void> {
  if (!emailConfigured(env)) return;
  const text = `The workspace “${team.name}” was closed: its owner deleted their Vane account, and a workspace goes with the account that owns it.\n\nYour own Vane account is not affected. Ask the owner if you need a new workspace.`;
  for (const to of team.others.slice(0, 20)) await sendMail(env, { to, subject: `The workspace “${team.name}” was closed`, text, html: `<p style="font-family:Arial,sans-serif">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n\n/g, '</p><p style="font-family:Arial,sans-serif">')}</p>`, optional: true }).catch(() => undefined);
}
