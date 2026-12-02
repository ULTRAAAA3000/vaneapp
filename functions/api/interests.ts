/**
 * GET /api/interests — what the person picked on the screen after sign-up, and the fixed list of topics to pick from.
 * PUT /api/interests { topics: ["tech", "music"] } — save the choice (1 to 3 topics).
 * PUT /api/interests { skip: true } — "Skip": remembers that the person was asked, and changes nothing if they already answered.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { requireUser } from './lib/auth';
import { fail, isRecord, json, methodNotAllowed, readJson } from './lib/http';
import { cleanTopics, getInterests, MAX_TOPICS, saveInterests, skipInterests, TOPICS } from './lib/interests';
import { isMissingTable } from './lib/socials';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  return json({ ok: true, ...(await getInterests(env, auth.userId)), options: TOPICS, max: MAX_TOPICS });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b)) return fail(400, 'Body must be a JSON object.');

  try {
    if (b.skip === true) {
      await skipInterests(env, auth.userId);
    } else {
      const v = cleanTopics(b.topics);
      if (!v.ok) return fail(400, v.error);
      await saveInterests(env, auth.userId, v.topics);
    }
  } catch (err) {
    if (isMissingTable(err)) return fail(503, 'The interests table is missing. Run: npm run db:migrate:authors');
    throw err;
  }
  return json({ ok: true, ...(await getInterests(env, auth.userId)) });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
