/**
 * Exceptions to the module switches (/admin → Modules → Exceptions): accounts the switches do not apply to, so a module that is off for
 * everybody can still be tried (by the admin, by a tester) before it opens. The admin adds an account by its e-mail; one row per account
 * in module_exceptions.
 *
 * For such an account every module is on: its API is not refused with 503, the pages (the profile, the feed) are not hidden, /api/modules
 * lists nothing as off for it (so the dashboard shows no "Soon" label), and its RSS feeds are still polled while Feeds is off.
 * Everybody else sees the switches exactly as before. What stays: the Beta plan locks (/admin → Beta) are a separate setting and still apply.
 *
 * A database that has no module_exceptions table yet simply has no exceptions (`npm run db:migrate:module-exceptions` adds it):
 * nothing here ever throws on the way of a request, and any doubt means "no exception", so a module that is off stays off.
 */
import type { Env } from '../../../types';
import { hashApiKey, parseApiKey } from './apikeys';
import { requireUser } from './auth';
import { EMAIL_RE } from './http';
import { disabledModules } from './modules';
import { isMissingTable } from './socials';
import { hasLabPass } from './labpass';
import { hasCreatorPass } from './creatorpass';
import { loadSubscription } from './usage';

export interface ModuleException { userId: string; email: string; name: string | null; addedAt: number }

export type AddException = { ok: true; exception: ModuleException; added: boolean } | { ok: false; status: 400 | 404 | 409; error: string };

interface Row { user_id: string; email: string; name: string | null; added_at: number }
const toException = (r: Row): ModuleException => ({ userId: r.user_id, email: r.email, name: r.name, addedAt: r.added_at });

/** Everybody on the list, the newest first. */
export async function moduleExceptions(env: Env): Promise<ModuleException[]> {
  try {
    const { results } = await env.DB
      .prepare('SELECT e.user_id, u.email, u.name, e.added_at FROM module_exceptions e JOIN users u ON u.id = e.user_id ORDER BY e.added_at DESC, u.email')
      .all<Row>();
    return results.map(toException);
  } catch (err) {
    if (isMissingTable(err)) return [];
    throw err;
  }
}

/** Is this account on the list? Never throws: when in doubt the answer is no. */
export async function isModuleExempt(env: Env, userId: string): Promise<boolean> {
  try {
    return Boolean(await env.DB.prepare('SELECT 1 AS x FROM module_exceptions WHERE user_id = ?1').bind(userId).first());
  } catch (err) {
    if (!isMissingTable(err)) console.error('module exception lookup failed:', err instanceof Error ? err.message : 'unknown');
    return false;
  }
}

/** Puts the account with this e-mail on the list (the e-mail is not case sensitive). Adding someone who is already there changes nothing. */
export async function addModuleException(env: Env, email: string, now = Math.floor(Date.now() / 1000)): Promise<AddException> {
  const wanted = email.trim();
  if (!EMAIL_RE.test(wanted) || wanted.length > 254) return { ok: false, status: 400, error: 'Enter a valid e-mail address.' };
  const user = await env.DB.prepare('SELECT id, email, name FROM users WHERE email = ?1').bind(wanted).first<{ id: string; email: string; name: string | null }>();
  if (!user) return { ok: false, status: 404, error: 'There is no account with this e-mail. The person has to sign up first.' };
  try {
    const r = await env.DB.prepare('INSERT INTO module_exceptions (user_id, added_at) VALUES (?1, ?2) ON CONFLICT(user_id) DO NOTHING').bind(user.id, now).run();
    const row = await env.DB.prepare('SELECT added_at FROM module_exceptions WHERE user_id = ?1').bind(user.id).first<{ added_at: number }>();
    return { ok: true, added: Boolean(r.meta.changes), exception: { userId: user.id, email: user.email, name: user.name, addedAt: row?.added_at ?? now } };
  } catch (err) {
    if (isMissingTable(err)) return { ok: false, status: 409, error: 'This database has no module_exceptions table yet. Run schema.sql once (npm run db:remote) or npm run db:migrate:module-exceptions.' };
    throw err;
  }
}

/** Takes the account off the list. false = it was not there. */
export async function removeModuleException(env: Env, userId: string): Promise<boolean> {
  try {
    const r = await env.DB.prepare('DELETE FROM module_exceptions WHERE user_id = ?1').bind(userId).run();
    return Boolean(r.meta.changes);
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

/**
 * Who is behind this request: the owner of the API key (cpost_ / cvid_, a key that was not revoked), else the signed-in account (session cookie).
 * Only the module gate asks, to let the request through; the route itself still authenticates it in full.
 */
async function accountOf(env: Env, request: Request): Promise<string | null> {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '');
  if (bearer && parseApiKey(bearer[1])) {
    const row = await env.DB.prepare('SELECT user_id FROM api_keys WHERE key_hash = ?1 AND revoked_at IS NULL').bind(await hashApiKey(bearer[1])).first<{ user_id: string }>();
    return row?.user_id ?? null;
  }
  const auth = await requireUser(request, env);
  return auth.ok ? auth.userId : null;
}

/**
 * Cowork is a plan people pay for and a workspace other people were invited to. Closing its switch in /admin → Modules hides it from
 * everybody who has no part in it, but never locks out a member of a workspace or an owner whose plan is the Cowork plan: they keep their
 * team, and the paused-workspace rules (lib/coworkaccess.ts) say what they may still do. Never throws; any doubt means "no".
 */
async function inCowork(env: Env, userId: string): Promise<boolean> {
  try {
    if (await env.DB.prepare('SELECT 1 AS x FROM workspace_members WHERE user_id = ?1').bind(userId).first()) return true;
    return (await loadSubscription(env, userId)).plan === 'cowork' || (await hasLabPass(env, userId));
  } catch {
    return false;
  }
}

/** Which of these off modules stay off for this account: the exceptions list switches them all on, Cowork also for its members and owners. */
export async function modulesOffFor(env: Env, userId: string | null, off: string[]): Promise<string[]> {
  if (off.length === 0 || userId === null) return off;
  if (await isModuleExempt(env, userId)) return [];
  let out = off.includes('cowork') && (await inCowork(env, userId)) ? off.filter((m) => m !== 'cowork') : off;
  if (out.includes('creator') && (await hasCreatorPass(env, userId))) out = out.filter((m) => m !== 'creator');   // a Creator pass opens its own module
  if (out.length) {
    const granted = new Set(await grantsOf(env, userId));   // one closed preview given to this account in /admin → Users
    out = out.filter((m) => !granted.has(m));
  }
  return out;
}

const GRANTS_TABLE = `CREATE TABLE IF NOT EXISTS module_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, module TEXT NOT NULL, added_at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (user_id, module))`;

/** The closed previews given to this one account (/admin → Users → Closed previews). Never throws: no table yet means none. */
export async function grantsOf(env: Env, userId: string): Promise<string[]> {
  try {
    const r = await env.DB.prepare('SELECT module FROM module_grants WHERE user_id = ?1').bind(userId).all<{ module: string }>();
    return (r.results ?? []).map((x) => x.module);
  } catch {
    return [];
  }
}

/** Give or take one closed preview to one account. The table is created on first use, so this works before db:migrate:module-grants runs. */
export async function setGrant(env: Env, userId: string, module: string, enabled: boolean): Promise<void> {
  await env.DB.prepare(GRANTS_TABLE).run();
  if (enabled) await env.DB.prepare('INSERT INTO module_grants (user_id, module) VALUES (?1, ?2) ON CONFLICT(user_id, module) DO NOTHING').bind(userId, module).run();
  else await env.DB.prepare('DELETE FROM module_grants WHERE user_id = ?1 AND module = ?2').bind(userId, module).run();
}

/** Is the person behind this request on the list? Never throws. */
export async function isRequestExempt(env: Env, request: Request): Promise<boolean> {
  try {
    const userId = await accountOf(env, request);
    return userId ? await isModuleExempt(env, userId) : false;
  } catch (err) {
    console.error('module exception check failed:', err instanceof Error ? err.message : 'unknown');
    return false;
  }
}

/**
 * Is module `id` off for the person behind `request`? Off in /admin → Modules, unless the account is on the exceptions list
 * (or, for Cowork, belongs to a workspace or owns the Cowork plan). Nobody is looked up while the module is on, so the common case costs nothing.
 */
export async function moduleOffFor(env: Env, request: Request, id: string): Promise<boolean> {
  if (!(await disabledModules(env)).includes(id)) return false;
  try {
    const userId = await accountOf(env, request);
    return (await modulesOffFor(env, userId, [id])).length > 0;
  } catch (err) {
    console.error('module exception check failed:', err instanceof Error ? err.message : 'unknown');
    return true;
  }
}
