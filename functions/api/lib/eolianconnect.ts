/**
 * Eolian connect (eolian.app, the CMS for sites made by AI): the dashboard extension "Vane" connects like this.
 *
 *   1. Eolian sends the person to /connect/eolian?state=…&redirect_uri=…   (this site, the consent page)
 *   2. The person signs in or creates an account, presses Allow           → POST /api/connect/eolian  { state, redirect_uri }
 *   3. Back to Eolian with ?code=…&state=…
 *   4. Eolian's server trades the code for a key                          → POST /api/connect/eolian/exchange  { code, redirect_uri }
 *
 * The key is made at step 4 and returned once, so it is never stored in a form that can be read back (only its hash, as for every key).
 * The one-time code is useless without step 4 and lives 10 minutes. Where the person may be sent back to is a short allow-list.
 * This file is NOT a route.
 */
import type { Env } from '../../../types';
import { hashSecret, newSecret } from './oauth';

export const EOLIAN_KEY_NAME = 'Eolian';
export const EOLIAN_CODE_TTL = 600;
const CODE_PREFIX = 'vane_ec_';
export const REDIRECT_PATH = '/dashboard/extensions/vane/callback';
const DEFAULT_HOSTS = 'eolian.app,dash.eolian.app';

export const newEolianCode = (): string => newSecret(CODE_PREFIX);
export const hashEolianCode = (code: string): Promise<string> => hashSecret(code);
export const validCode = (v: unknown): v is string => typeof v === 'string' && v.startsWith(CODE_PREFIX) && v.length < 100;

/** Only Eolian's own callback address, over https (http on the person's own machine for development). */
export function eolianRedirectOk(env: Pick<Env, 'EOLIAN_CONNECT_HOSTS'>, raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 300) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.hash || u.search || u.username || u.password || u.pathname !== REDIRECT_PATH) return false;
  if (u.protocol === 'http:') return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:') return false;
  const hosts = (env.EOLIAN_CONNECT_HOSTS || DEFAULT_HOSTS).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return hosts.includes(u.hostname.toLowerCase());
}
