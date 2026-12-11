/**
 * Creator (closed): Media Kit, Deals and Weekly Coach for people who earn from their audience. Sold as an add-on to Pro
 * (or together with it as "Pro + Creator"). Who has it lives in creator_pass, like lab_pass: an admin switches it on
 * (admin → user → Creator) or a paid order writes the same row. A database without the table simply has no Creator accounts.
 */
import type { Env } from '../../../types';
import { requireUser } from './auth';
import { failCode } from './http';

export interface CreatorPassState { active: boolean; endsAt: number | null }

export async function loadCreatorPass(env: Env, userId: string, now = Math.floor(Date.now() / 1000)): Promise<CreatorPassState> {
  try {
    const row = await env.DB.prepare('SELECT status, current_period_end FROM creator_pass WHERE user_id = ?1').bind(userId).first<{ status: string; current_period_end: number | null }>();
    if (!row) return { active: false, endsAt: null };
    return { active: row.status === 'active' && (row.current_period_end === null || row.current_period_end > now), endsAt: row.current_period_end };
  } catch {
    return { active: false, endsAt: null };
  }
}

export const hasCreatorPass = async (env: Env, userId: string): Promise<boolean> => (await loadCreatorPass(env, userId)).active;

/** The gate of every /api/creator route: a signed-in person with an active Creator pass. Anything else is a plain 403. */
export async function requireCreator(request: Request, env: Env): Promise<{ ok: true; userId: string; endsAt: number | null } | { ok: false; response: Response }> {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth;
  const pass = await loadCreatorPass(env, auth.userId);
  if (!pass.active) return { ok: false, response: failCode(403, 'no_creator', 'Creator is not switched on for this account.') };
  return { ok: true, userId: auth.userId, endsAt: pass.endsAt };
}
