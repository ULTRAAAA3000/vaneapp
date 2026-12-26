/**
 * POST /api/media/once?t=<token>   one upload with a one-time link (lib/uploadticket.ts); the token is the permission, so no session is needed.
 * The body, the checks and the answer are those of POST /api/media/upload. A video is never put in the Library: it is removed after it has been sent.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { activeBan } from '../lib/bans';
import { failCode, methodNotAllowed } from '../lib/http';
import { readTicket, ticketFile } from '../lib/uploadticket';
import { nowSeconds } from '../lib/usage';
import { storeUpload } from './upload';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const t = await readTicket(env, new URL(request.url).searchParams.get('t'));
  if (!t || t.exp <= nowSeconds()) return failCode(403, 'link_expired', 'This upload link is not valid or has expired. Ask for a new one.');
  if (await activeBan(env, t.userId)) return failCode(403, 'banned', 'This account cannot upload files.');
  if (await ticketFile(env, t)) return failCode(409, 'link_used', 'This upload link has already been used. Ask for a new one.');
  return storeUpload(request, env, t.userId, { once: true, fileId: t.fileId });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
