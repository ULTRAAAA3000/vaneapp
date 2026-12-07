/**
 * Quick Connect without a code in the channel (the logic is in ../lib/tglink.ts):
 *
 *   POST /api/channels/quick/link      → { url, expiresAt }   a t.me link: pressing Start in the bot links the Telegram account
 *   GET  /api/channels/quick/detected  → { linked, account, channels[], bot, addUrl }   the dashboard polls this
 *
 * The channels it lists are chats the shared bot was added to by this person's linked Telegram account (who is an administrator
 * there). Connecting one is POST /api/channels/add { method:'quick', credentials:{ verificationId } }, which checks the bot's rights again.
 *
 * Route files: ./quick/link.ts and ./quick/detected.ts.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { betaNetworkBlock } from '../lib/beta';
import { networkOff } from '../lib/networks';
import { requireUser } from '../lib/auth';
import { fail, json } from '../lib/http';
import { bump, retryAfter } from '../lib/throttle';
import { addToChannelLink, detectedChannels, linkedAccount, newLinkCode, startLink } from '../lib/tglink';
import { connectedTelegramChatIds } from './credentials';
import { quickConnectAvailable, systemBotHandle } from './quick';

const NOT_AVAILABLE = 'Quick Connect is not available on this server yet. Connect with your own bot instead.';
const LINKS_PER_HOUR = 10;

export const handleQuickLink: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  if (!quickConnectAvailable(env)) return fail(503, NOT_AVAILABLE);
  const paused = await networkOff(env, 'telegram');   // switched off in /admin → Networks
  if (paused) return paused;
  const betaLocked = await betaNetworkBlock(env, auth.userId, 'telegram');   // locked for Beta accounts in /admin → Beta
  if (betaLocked) return betaLocked;

  const rlKey = `tglink:${auth.userId}`;
  const wait = await retryAfter(env, rlKey, LINKS_PER_HOUR);
  if (wait) return fail(429, 'Too many attempts. Try again in a few minutes.', { 'Retry-After': String(wait) });
  await bump(env, rlKey, 3600);

  const { code, expiresAt } = await newLinkCode(env, auth.userId, Math.floor(Date.now() / 1000));
  return json({ ok: true, url: startLink(systemBotHandle(env), code), expiresAt });
};

export const handleQuickDetected: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  if (!quickConnectAvailable(env)) return fail(503, NOT_AVAILABLE);

  const now = Math.floor(Date.now() / 1000);
  const account = await linkedAccount(env, auth.userId);
  const bot = systemBotHandle(env);
  const base = { ok: true, bot, addUrl: addToChannelLink(bot) };
  if (!account) return json({ ...base, linked: false, account: null, channels: [] });

  const connected = await connectedTelegramChatIds(env.DB, env.ENCRYPTION_KEY, auth.userId);
  const channels = await detectedChannels(env, auth.userId, connected, now);
  return json({
    ...base,
    linked: true,
    account: { username: account.username, linkedAt: account.linkedAt },
    channels: channels.map((c) => ({ verificationId: c.id, title: c.title, type: c.type, detectedAt: c.at })),
  });
};
