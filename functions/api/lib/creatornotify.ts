/**
 * Creator: tell the person when a brand opens their page. Telegram only, and only for people who linked the Analytics bot (linking is the opt-in).
 * At most one message a day per page; best effort, it never fails or slows the page (the first open of the day costs one small write).
 */
import type { Env } from '../../../types';
import { sendText, botByUser, esc, type BotEnv } from './analyticsbot';

const SEEN = new Map<string, number>();   // this isolate has already handled that page today: no query at all

export async function noticeOnce(env: Env, userId: string, what: string, text: string): Promise<boolean> {
  try {
    const day = new Date().toISOString().slice(0, 10), key = `${userId}|${what}|${day}`;
    if (SEEN.has(key)) return false;
    if (SEEN.size >= 500) SEEN.clear();
    SEEN.set(key, 1);
    const r = await env.DB.prepare('INSERT OR IGNORE INTO creator_notice (user_id, what, day) VALUES (?1, ?2, ?3)').bind(userId, what, day).run();
    if (!r.meta || r.meta.changes !== 1) return false;
    const bot = await botByUser(env as unknown as BotEnv, userId);
    if (!bot || !bot.chat_id) return false;
    return (await sendText(env as unknown as BotEnv, bot.chat_id, esc(text))) === 'ok';
  } catch { return false; }   // not migrated, or Telegram is down
}
export const resetNoticeCache = (): void => SEEN.clear();
