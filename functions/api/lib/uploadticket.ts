/**
 * One-time upload links: how an assistant connected through the Claude connector (or the person it works for) gets a file into Vane, because a
 * tool call cannot carry a video. The link names the account, works once, for 30 minutes, and can do nothing but upload one picture or video.
 *
 * Nothing is stored for it: the token is signed, and it carries the name the file will have, so "was it used?" is "is that file there?".
 *
 *   POST /api/media/once?t=<token>    the upload (functions/api/media/once.ts)
 *   /send-video#t=<token>             a page to choose the file on any device
 */
import type { Env } from '../../../types';
import { fromB64Url, toB64Url } from './encoding';

export const TICKET_SECONDS = 30 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const enc = new TextEncoder();

export interface Ticket { fileId: string; userId: string; exp: number }

const key = (env: Env): Promise<CryptoKey> | null =>
  env.ENCRYPTION_KEY && env.ENCRYPTION_KEY.length >= 32 ? crypto.subtle.importKey('raw', enc.encode(env.ENCRYPTION_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']) : null;
const signed = (body: string): Uint8Array => enc.encode(`upload-ticket\n${body}`);   // the prefix keeps this signature useless anywhere else

export async function makeTicket(env: Env, userId: string, now: number): Promise<string | null> {
  const k = await key(env);
  if (!k) return null;
  const body = toB64Url(enc.encode(JSON.stringify([crypto.randomUUID(), userId, now + TICKET_SECONDS])));
  return `${body}.${toB64Url(new Uint8Array(await crypto.subtle.sign('HMAC', k, signed(body))))}`;
}

/** The ticket, or null when it is not one of ours. An expired one is returned (its file may still be asked about): check `exp` before an upload. */
export async function readTicket(env: Env, token: unknown): Promise<Ticket | null> {
  if (typeof token !== 'string' || token.length > 600) return null;
  const [body, sig, more] = token.split('.');
  const k = await key(env);
  if (!k || !body || !sig || more !== undefined) return null;
  try {
    if (!(await crypto.subtle.verify('HMAC', k, fromB64Url(sig), signed(body)))) return null;
    const [fileId, userId, exp] = JSON.parse(new TextDecoder().decode(fromB64Url(body))) as unknown[];
    return typeof fileId === 'string' && UUID.test(fileId) && typeof userId === 'string' && typeof exp === 'number' ? { fileId, userId, exp } : null;
  } catch {
    return null;
  }
}

/** The key of the file that was uploaded with this ticket, or null when none was. */
export async function ticketFile(env: Env, t: Ticket): Promise<string | null> {
  if (!env.MEDIA) return null;
  for (const ext of ['mp4', 'mov', 'jpg', 'png', 'webp']) if (await env.MEDIA.head(`${t.fileId}.${ext}`)) return `${t.fileId}.${ext}`;
  return null;
}
