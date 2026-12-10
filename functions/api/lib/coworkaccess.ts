/**
 * Who may use Cowork. The workspace belongs to its OWNER, so the owner's plan decides:
 *   - an owner on the Cowork plan (active, paid) may make a workspace and use it fully;
 *   - an account on the module exceptions list (the owner of Vane, testers) always may: that is how it was tried before it opened;
 *   - an owner whose plan ended is "frozen": everything stays, members still read, comment and leave, but nothing new is proposed, approved,
 *     scheduled or invited, and a client's link only reads, until the plan is renewed. Posts that were already scheduled go out as usual.
 * Members need no plan of their own.
 */
import type { Env } from '../../../types';
import { isModuleExempt } from './moduleexceptions';
import { loadSubscription } from './usage';

export const COWORK_PLAN = 'cowork';

export async function hasCoworkPlan(env: Env, userId: string): Promise<boolean> {
  return (await loadSubscription(env, userId)).plan === COWORK_PLAN;
}

/** May this account own (make and run) a workspace? */
export async function canOwn(env: Env, userId: string): Promise<boolean> {
  return (await hasCoworkPlan(env, userId)) || (await isModuleExempt(env, userId));
}

/** A workspace whose owner can no longer own one: read-only for the team. */
export async function isFrozen(env: Env, ownerId: string): Promise<boolean> {
  return !(await canOwn(env, ownerId));
}
