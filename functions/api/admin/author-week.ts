/**
 * "Author of the week" (/admin → Profiles, the card at the top).
 *
 * GET /api/admin/author-week   → { enabled, userId, since, author: { handle, name } | null, live, liveAuthors }
 *                                 `live` = the picked author would be shown right now; `liveAuthors` = how many authors the Authors page has
 * PUT /api/admin/author-week { enabled?: boolean, userId?: string | null }
 *                                 switch the feature on or off, and / or pick the author (null = nobody). The author must have a public profile.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { cardOf, countLiveAuthors } from '../lib/authors';
import { getAuthorWeek, saveAuthorWeek } from '../lib/authorweek';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { isMissingTable } from '../lib/socials';

async function view(env: Env) {
  const w = await getAuthorWeek(env);
  const row = w.userId ? await env.DB.prepare('SELECT handle, name FROM profiles WHERE user_id = ?1').bind(w.userId).first<{ handle: string; name: string }>() : null;
  const live = w.userId ? (await cardOf(env, w.userId)) !== null : false;
  return { ok: true, enabled: w.enabled, userId: w.userId, since: w.since, author: row ? { handle: row.handle, name: row.name || row.handle } : null, live, liveAuthors: await countLiveAuthors(env) };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  try {
    return json(await view(env));
  } catch (err) {
    if (isMissingTable(err)) return fail(503, 'The Authors tables are missing. Run: npm run db:migrate:authors');
    throw err;
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');
  const patch: { enabled?: boolean; userId?: string | null } = {};
  if (b.enabled !== undefined) {
    if (typeof b.enabled !== 'boolean') return fail(400, 'enabled must be true or false.');
    patch.enabled = b.enabled;
  }
  if (b.userId !== undefined) {
    if (b.userId !== null && !(typeof b.userId === 'string' && UUID_RE.test(b.userId))) return fail(400, 'userId must be a user id or null.');
    if (typeof b.userId === 'string' && !(await env.DB.prepare('SELECT 1 AS x FROM profiles WHERE user_id = ?1').bind(b.userId).first())) return fail(404, 'That person has no public profile.');
    patch.userId = b.userId;
  }
  if (!Object.keys(patch).length) return fail(400, 'Send enabled and / or userId.');
  await saveAuthorWeek(env, patch);
  await audit(env, request, 'profile.authorweek', typeof patch.userId === 'string' ? patch.userId : null, patch);
  try {
    return json(await view(env));
  } catch (err) {
    if (isMissingTable(err)) return fail(503, 'The Authors tables are missing. Run: npm run db:migrate:authors');
    throw err;
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
