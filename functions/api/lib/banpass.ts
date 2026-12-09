/**
 * GitHub / Google sign-in ends in a redirect, so the ban cannot ride in the answer, and it must not ride in the address (anybody could write
 * their own text into our sign-in page). A short-lived signed cookie says WHICH account was refused; GET /api/auth/ban reads the ban itself.
 * The subject is "ban:<id>", which is no user id, so this token can never be used to sign in.
 */
import type { Env } from '../../../types';
import { signJWT, verifyJWT } from './auth';
import { cookieDomain } from './hosts';

const COOKIE = 'vane_ban';
const TTL_SECONDS = 600;

function cookie(request: Request, value: string, maxAge: number): string {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/${cookieDomain(url.hostname)}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

export async function banCookie(env: Env, request: Request, userId: string): Promise<string | null> {
  if (!env.JWT_SECRET) return null;
  return cookie(request, await signJWT({ sub: `ban:${userId}`, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS }, env.JWT_SECRET), TTL_SECONDS);
}

export const clearedBanCookie = (request: Request): string => cookie(request, '', 0);

export async function readBanCookie(env: Env, request: Request): Promise<string | null> {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_.-]+)`).exec(request.headers.get('cookie') ?? '');
  const payload = m && env.JWT_SECRET ? await verifyJWT(m[1], env.JWT_SECRET) : null;
  return payload?.sub.startsWith('ban:') ? payload.sub.slice(4) : null;
}
