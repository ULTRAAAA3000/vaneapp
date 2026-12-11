/**
 * Pro Lab (closed): the solo part of the Cowork workspace, sold as an add-on to Pro (or together with it as "Pro + Lab").
 * Who has it lives in lab_pass, like the AI Pass: an admin switches it on (admin → user → Pro Lab) or a paid order writes the same row.
 * A Lab account has a workspace of ONE person: ideas, mind map, library, Notion, plan, tasks, AI in the editor, its own insights.
 * No team, no invitations, no clients and no approval round; Cowork (the team plan) has all of that.
 * A database without the table simply has no Lab accounts: nothing here throws.
 */
import type { Env } from '../../../types';

export interface LabPassState { active: boolean; endsAt: number | null }

export async function loadLabPass(env: Env, userId: string, now = Math.floor(Date.now() / 1000)): Promise<LabPassState> {
  try {
    const row = await env.DB.prepare('SELECT status, current_period_end FROM lab_pass WHERE user_id = ?1').bind(userId).first<{ status: string; current_period_end: number | null }>();
    if (!row) return { active: false, endsAt: null };
    return { active: row.status === 'active' && (row.current_period_end === null || row.current_period_end > now), endsAt: row.current_period_end };
  } catch {
    return { active: false, endsAt: null };
  }
}

export const hasLabPass = async (env: Env, userId: string): Promise<boolean> => (await loadLabPass(env, userId)).active;
