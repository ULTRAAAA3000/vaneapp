/**
 * GET /api/admin/profile-preview?handle=anna   (admin → Profiles → Preview)
 *
 * The public page of a profile, rendered exactly as visitors get it, for the admin's preview frame. It also works for a profile that visitors
 * cannot see (switched off, no channel, hidden): then a strip at the bottom of the page says why. The page is never cached, always noindex,
 * and the browser lets only the admin itself put it in a frame.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireAdmin } from '../lib/admin';
import { fail, methodNotAllowed } from '../lib/http';
import { visibility } from '../lib/profileindex';
import { getPromo } from '../lib/profilepromo';
import { getProfileByHandle, HANDLE_RE, hasConnectedChannel } from '../lib/profiles';
import { profilePreview } from '../lib/publicprofile';
import { showInSearch } from '../lib/profilesearch';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const handle = (new URL(request.url).searchParams.get('handle') ?? '').trim().toLowerCase();
  if (!HANDLE_RE.test(handle)) return fail(400, 'handle is required.');
  const row = await getProfileByHandle(env, handle);
  if (!row) return fail(404, 'No such profile.');
  const vis = visibility({
    enabled: row.enabled === 1,
    channels: (await hasConnectedChannel(env, row.user_id)) ? 1 : 0,
    hidden: (await getPromo(env, row.user_id))?.hidden === 1,
    searchable: await showInSearch(env, row.user_id),
  });
  const reasons = { off: 'the author switched the page off', 'no-channel': 'no connected channel', hidden: 'an admin hid it' };
  const ribbon = !vis.visible ? `Preview only. Visitors get “Not found” right now: ${vis.why.map((w) => reasons[w]).join(', ')}.`
    : vis.searchOff ? 'Visible to visitors, but search engines are told not to list it (the author switched search off).' : null;
  const res = await profilePreview(env, handle, ribbon);
  return res ?? fail(404, 'No such profile.');
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
