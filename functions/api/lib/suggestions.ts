/**
 * What to DO with the findings (Analytics Pro): the actions that turn "this worked" into the next post. Everything here only SUGGESTS or saves a
 * DRAFT; nothing is published or scheduled without the person, and nothing calls an AI model (no credits): the text is the person's own,
 * shortened to fit where it is meant to go.
 *
 *   repackage   a strong post that went to only some of your networks → a draft for the others, fitted to their limits
 *   evergreen   a strong post from 45+ days ago that was never repeated → a draft to bring it back
 *   plan        next week: the best free slots, what has clearly worked (from the findings) and the networks you have gone quiet on
 *   style card  a short text of what works for this author, for Claude and for writing tools
 */
import type { ChannelType, Env } from '../../../types';
import { measure, limitOf, trimToFit } from './ai';
import { suggestSlots } from './aiplus';
import { findInsights, type Findings } from './insights';
import { loadPerformance, type PerfRow } from './mcppro';
import { baselines, liftOf, median, percent, safeZone } from './perfcore';

/** Networks that take a plain text post; the others need a title, a picture or a different shape, so they are not offered as a target. */
export const TEXT_NETWORKS: string[] = ['telegram', 'x', 'linkedin', 'bluesky', 'mastodon', 'threads', 'discord', 'slack', 'facebook'];
export const STRONG_LIFT = 0.5;       // 50% above the usual result of its network
export const STRONG_MIN_REACTIONS = 3;  // and at least this many, so "+50% on a usual of 1" is not called strong
export const EVERGREEN_AFTER_DAYS = 45;
export const QUIET_AFTER_DAYS = 7;
const DAY = 86400;
export const MAX_PER_KIND = 3;

export interface ChannelLite { id: string; type: string; name: string }
export interface Idea {
  kind: 'repackage' | 'evergreen';
  /** the post it comes from (one delivery of it) */
  postId: string;
  snippet: string;
  network: string;
  lift: number;
  reactions: number;
  sentAt: number;
  /** where the draft would go */
  channels: ChannelLite[];
  /** the text of the draft, fitted to the tightest of those networks */
  text: string;
  trimmed: boolean;
}
export interface Plan {
  slots: { at: number }[];
  personal: boolean;
  /** what has clearly worked, in words (only from findings that passed the checks) */
  hints: string[];
  gaps: { channel: ChannelLite; days: number | null }[];
  timeZone: string;
}
export interface Suggestions { ideas: Idea[]; plan: Plan; styleCard: string; findings: Findings }

export interface SuggestInput {
  rows: PerfRow[];
  /** the person's active channels */
  channels: ChannelLite[];
  now: number;
  tz: string;
  /** was this exact text already sent or queued to this channel? */
  already: (content: string, channelId: string) => boolean;
  /** was this exact text sent or queued anywhere in the last 45 days? */
  recently: (content: string) => boolean;
  /** full text of a post (rows only carry the first 600 characters) */
  fullText: (postId: string) => string | null;
  lastSent: Map<string, number>;
  slots: { slots: number[]; personal: boolean };
}

const reactionsOf = (r: PerfRow): number => (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0);
const hasNumbers = (r: PerfRow): boolean => r.views !== null || r.likes !== null || r.replies !== null || r.reposts !== null;

export function buildSuggestions(i: SuggestInput): Suggestions {
  const tz = safeZone(i.tz);
  const findings = findInsights(i.rows, { tz });
  const measured = i.rows.filter(hasNumbers);
  const usual = baselines(measured, (r) => r.type, reactionsOf);
  const strong = measured
    .filter((r) => usual.has(r.type) && reactionsOf(r) >= STRONG_MIN_REACTIONS && liftOf(reactionsOf(r), usual.get(r.type)!) >= STRONG_LIFT)
    .map((r) => ({ r, lift: liftOf(reactionsOf(r), usual.get(r.type)!) }))
    .sort((a, b) => b.lift - a.lift || b.r.sent_at - a.r.sent_at);

  const text = i.channels.filter((c) => TEXT_NETWORKS.includes(c.type));
  const byId = new Map(i.channels.map((c) => [c.id, c]));
  const sentTo = new Map<string, Set<string>>();            // post group → channels it went to
  for (const r of i.rows) if (r.group_id && r.channel_id) sentTo.set(r.group_id, (sentTo.get(r.group_id) ?? new Set()).add(r.channel_id));

  const seen = new Set<string>();
  const repackage: Idea[] = [], evergreen: Idea[] = [];
  for (const { r, lift } of strong) {
    const group = r.group_id ?? r.id;
    if (seen.has(group)) continue;                           // the best delivery of a group speaks for the group
    const full = i.fullText(r.id) ?? r.content ?? r.snippet;
    const age = i.now - r.sent_at;
    const went = sentTo.get(group) ?? new Set<string>();
    const base = { postId: r.id, snippet: r.snippet, network: r.type, lift, reactions: reactionsOf(r), sentAt: r.sent_at };

    const missing = text.filter((c) => !went.has(c.id) && !i.already(full, c.id));
    if (age <= 90 * DAY && missing.length && repackage.length < MAX_PER_KIND) {
      const { platform, limit } = tighter(missing.map((c) => c.type as ChannelType));
      const fitted = fit(platform, full, limit);
      repackage.push({ kind: 'repackage', ...base, channels: missing, text: fitted, trimmed: fitted !== full });
      seen.add(group); continue;
    }
    if (age >= EVERGREEN_AFTER_DAYS * DAY && age <= 180 * DAY && evergreen.length < MAX_PER_KIND && !i.recently(full)) {
      const back = [...went].map((id) => byId.get(id)).filter((c): c is ChannelLite => !!c && TEXT_NETWORKS.includes(c.type));
      if (!back.length) continue;
      const { platform, limit } = tighter(back.map((c) => c.type as ChannelType));
      const fitted = fit(platform, full, limit);
      evergreen.push({ kind: 'evergreen', ...base, channels: back, text: fitted, trimmed: fitted !== full });
      seen.add(group);
    }
  }

  const hints = findings.insights.filter((x) => x.lift > x.restLift).map((x) => `${x.title.replace(/ do better$/, '')}: ${percent(x.lift)} against your usual (${x.n} posts, ${x.confidence} trust)`);
  const gaps = text
    .map((c) => { const last = i.lastSent.get(c.id); return { channel: c, days: last ? Math.floor((i.now - last) / DAY) : null }; })
    .filter((g) => g.days === null || g.days >= QUIET_AFTER_DAYS)
    .sort((a, b) => (b.days ?? 1e9) - (a.days ?? 1e9));
  return {
    ideas: [...repackage, ...evergreen],
    plan: { slots: i.slots.slots.map((at) => ({ at })), personal: i.slots.personal, hints, gaps, timeZone: tz },
    styleCard: styleCard(findings, i.rows),
    findings,
  };
}

/** Text shortened to a network's limit; a text with no spaces at all is cut hard, because trimToFit only cuts between words. */
function fit(platform: ChannelType, text: string, limit: number): string {
  if (measure(platform, text) <= limit) return text;
  const cut = trimToFit(platform, text, limit);
  return measure(platform, cut) <= limit ? cut : Array.from(text).slice(0, Math.max(0, limit - 1)).join('') + '…';
}

function tighter(types: ChannelType[]): { platform: ChannelType; limit: number } {
  let best = { platform: types[0], limit: limitOf(types[0]) };
  for (const t of types) if (limitOf(t) < best.limit) best = { platform: t, limit: limitOf(t) };
  return best;
}

const STYLE_MAX = 600;
/** A short, plain text of what has worked for this author, or '' when nothing is clear yet. Facts with their sizes, never rules. */
export function styleCard(f: Findings, rows: PerfRow[]): string {
  if (!f.enough) return '';
  const lines: string[] = [];
  for (const x of f.insights) lines.push(`- ${x.title.replace(/ do (better|worse)$/, (_, w: string) => (w === 'better' ? ': works better' : ': works worse'))} (${percent(x.lift)} against the usual, ${x.n} posts, ${x.confidence} trust)`);
  const measured = rows.filter(hasNumbers);
  const usual = baselines(measured, (r) => r.type, reactionsOf);
  const best = measured.filter((r) => usual.has(r.type)).sort((a, b) => liftOf(reactionsOf(b), usual.get(b.type)!) - liftOf(reactionsOf(a), usual.get(a.type)!)).slice(0, Math.max(3, Math.floor(measured.length / 4)));
  if (best.length >= 3) lines.push(`- Their strongest posts are about ${Math.round(median(best.map((r) => r.len)) / 10) * 10} characters long`);
  if (!lines.length) return '';
  const head = `What has worked for this author so far (${f.measured} posts with results; correlations from their own data, not rules):`;
  let out = head;
  for (const l of lines) { if ((out + '\n' + l).length > STYLE_MAX) break; out += '\n' + l; }
  return out === head ? '' : out;
}

// ───────────────────────── the database side

export async function loadSuggestions(env: Env, userId: string, now: number, tz: string): Promise<Suggestions> {
  const rows = await loadPerformance(env, userId, now - 180 * DAY, 300);
  const { results: chans } = await env.DB.prepare('SELECT id, type, name FROM channels WHERE user_id = ?1 AND is_active = 1').bind(userId).all<ChannelLite>();
  const { results: last } = await env.DB.prepare(`SELECT channel_id, MAX(sent_at) AS at FROM posts WHERE user_id = ?1 AND status = 'sent' GROUP BY channel_id`).bind(userId).all<{ channel_id: string; at: number }>();
  const { results: recent } = await env.DB
    .prepare(`SELECT channel_id, content FROM posts WHERE user_id = ?1 AND status IN ('sent', 'scheduled', 'processing') AND (sent_at >= ?2 OR scheduled_at >= ?2) ORDER BY created_at DESC LIMIT 600`)
    .bind(userId, now - EVERGREEN_AFTER_DAYS * DAY)
    .all<{ channel_id: string; content: string }>();
  const { results: all } = await env.DB
    .prepare(`SELECT channel_id, content FROM posts WHERE user_id = ?1 AND status IN ('sent', 'scheduled', 'processing') ORDER BY created_at DESC LIMIT 1500`)
    .bind(userId)
    .all<{ channel_id: string; content: string }>();
  const there = new Set(all.map((p) => `${p.channel_id}\u0000${p.content}`));
  const lately = new Set(recent.map((p) => p.content));
  const slots = await suggestSlots(env, userId, 5, now, tz);
  // the full text is only needed for the few strong posts, but rows carry just the first 600 characters: read those in one go
  const full = new Map<string, string>();
  const ids = rows.filter((r) => r.len > 600).map((r) => r.id).slice(0, 60);
  if (ids.length) {
    const { results } = await env.DB.prepare(`SELECT id, content FROM posts WHERE user_id = ?1 AND id IN (${ids.map((_, k) => `?${k + 2}`).join(',')})`).bind(userId, ...ids).all<{ id: string; content: string }>();
    for (const r of results) full.set(r.id, r.content);
  }
  return buildSuggestions({
    rows, channels: chans, now, tz,
    already: (content, channelId) => there.has(`${channelId}\u0000${content}`),
    recently: (content) => lately.has(content),
    fullText: (id) => full.get(id) ?? null,
    lastSent: new Map(last.map((l) => [l.channel_id, l.at])),
    slots,
  });
}

export function renderSuggestions(s: Suggestions): string {
  const out: string[] = ['Ideas (each only becomes a draft the person saves; nothing is published by itself):'];
  for (const d of s.ideas.slice(0, 4)) {
    out.push(d.kind === 'repackage'
      ? `  - Share again on ${d.channels.map((c) => `${c.type} (${c.name})`).join(', ')}: a ${d.network} post that got ${percent(d.lift)} against the usual never went there: "${d.snippet.replace(/\s+/g, ' ').trim().slice(0, 80)}"`
      : `  - Bring back (from ${Math.floor((Date.now() / 1000 - d.sentAt) / DAY)} days ago, ${percent(d.lift)} against the usual): "${d.snippet.replace(/\s+/g, ' ').trim().slice(0, 80)}"`);
  }
  if (!s.ideas.length) out.push('  - No strong post is waiting to be reused yet.');
  for (const g of s.plan.gaps.slice(0, 3)) out.push(`  - ${g.channel.type} (${g.channel.name}) ${g.days === null ? 'has had no post through Vane yet' : `has been quiet for ${g.days} days`}`);
  if (s.plan.hints.length) out.push('Plan for next week, what has clearly worked:', ...s.plan.hints.map((h) => `  - ${h}`));
  return out.join('\n');
}
