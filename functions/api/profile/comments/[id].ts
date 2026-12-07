/** DELETE /api/profile/comments/:id — the comment's own author removes it. Answer: { ok, count }. */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { requireUser } from '../../lib/auth';
import { deleteComment, featureMissing } from '../../lib/comments';
import { fail, json, methodNotAllowed, UUID_RE } from '../../lib/http';

export const onRequestDelete: PagesFunction<Env, 'id'> = async ({ request, env, params }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const id = String(params.id);
  if (!UUID_RE.test(id)) return fail(400, 'No such comment.');
  try {
    const r = await deleteComment(env, auth.userId, id);
    return r.ok ? json({ ok: true, count: r.count }) : fail(r.status, r.error);
  } catch (err) {
    if (featureMissing(err)) return fail(404, 'No such comment.');
    throw err;
  }
};

export const onRequest: PagesFunction<Env, 'id'> = async () => methodNotAllowed('DELETE');
