/**
 * Who may use Cowork. The workspace belongs to its OWNER, so the owner's plan decides:
 *   - an owner on the Cowork plan (active, paid) may make a workspace and use it fully;
 *   - an account on the module exceptions list (the owner of Vane, testers) always may: that is how it was tried before it opened;
 *   - an owner whose plan ended is "frozen": everything stays, members still read, comment and leave, but nothing new is proposed, approved,
 *     scheduled or invited, and a client's link only reads, until the plan is renewed. Posts that were already scheduled go out as usual.
 * Members need no plan of their own.
 */
import type { Env } from '../../../types';
import { failCode } from './http';
import { isModuleExempt } from './moduleexceptions';
import { hasLabPass } from './labpass';
import { loadSubscription } from './usage';

export const COWORK_PLAN = 'cowork';

export async function hasCoworkPlan(env: Env, userId: string): Promise<boolean> {
  return (await loadSubscription(env, userId)).plan === COWORK_PLAN;
}

/** Does the account run a TEAM workspace (the Cowork plan, or on the exceptions list)? */
export async function hasTeamAccess(env: Env, userId: string): Promise<boolean> {
  return (await hasCoworkPlan(env, userId)) || (await isModuleExempt(env, userId));
}

/** May this account own (make and run) a workspace? Cowork for a team, Pro Lab for one person. */
export async function canOwn(env: Env, userId: string): Promise<boolean> {
  return (await hasTeamAccess(env, userId)) || (await hasLabPass(env, userId));
}

/** A workspace of one person (Pro Lab without Cowork): no invitations, no clients, no approval round. */
export async function isSolo(env: Env, ownerId: string): Promise<boolean> {
  return !(await hasTeamAccess(env, ownerId)) && (await hasLabPass(env, ownerId));
}

/** A workspace whose owner can no longer own one: read-only for the team. */
export async function isFrozen(env: Env, ownerId: string): Promise<boolean> {
  return !(await canOwn(env, ownerId));
}

/** The refusal for what only a team workspace does (invitations, clients, client links); null when this workspace may. */
export async function teamOnly(env: Env, ownerId: string): Promise<Response | null> {
  return (await isSolo(env, ownerId)) ? failCode(409, 'team_only', 'Pro Lab is a workspace for one person. Teams, clients and approval are part of Cowork.') : null;
}
