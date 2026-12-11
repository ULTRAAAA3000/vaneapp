/**
 * Brand rules of a workspace: the tone to write in, words to stay away from, hashtags every post should carry.
 * They only WARN the people writing and reviewing. A rule never blocks a post and never rewrites it.
 */
import type { Env } from '../../../types';

export const TONE_MAX = 400, WORDS_MAX = 40, WORD_LEN = 40, TAGS_MAX = 10, TAG_LEN = 40, TEXT_MAX = 5000;
export interface Brand { tone: string; banned: string[]; requiredTags: string[] }
export type Issue = { type: 'banned'; word: string } | { type: 'missing_tag'; tag: string };

export async function getBrand(env: Env, ws: string): Promise<Brand> {
  try {
    const r = await env.DB.prepare('SELECT tone, banned, required_tags FROM workspace_brand WHERE workspace_id = ?1').bind(ws).first<{ tone: string; banned: string; required_tags: string }>();
    return r ? { tone: r.tone, banned: JSON.parse(r.banned) as string[], requiredTags: JSON.parse(r.required_tags) as string[] } : { tone: '', banned: [], requiredTags: [] };
  } catch { return { tone: '', banned: [], requiredTags: [] }; }   // table not created yet
}

/** Accepts arrays or text split by commas and new lines; trims, drops empties and repeats. */
const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\n]/) : []).filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean);
const uniq = (xs: string[]): string[] => [...new Map(xs.map((x) => [x.toLowerCase(), x])).values()];

export function readBrand(b: Record<string, unknown>): Brand | string {
  const tone = typeof b.tone === 'string' ? b.tone.trim() : '';
  if (tone.length > TONE_MAX) return `The tone can be up to ${TONE_MAX} characters.`;
  const banned = uniq(list(b.banned)), tags = uniq(list(b.requiredTags).map((t) => (t.startsWith('#') ? t : `#${t}`)));
  if (banned.length > WORDS_MAX || banned.some((w) => w.length > WORD_LEN)) return `Up to ${WORDS_MAX} words to avoid, each up to ${WORD_LEN} characters.`;
  if (tags.length > TAGS_MAX || tags.some((t) => t.length > TAG_LEN || /\s/.test(t) || t === '#')) return `Up to ${TAGS_MAX} hashtags, each a single word.`;
  return { tone, banned, requiredTags: tags };
}
export async function saveBrand(env: Env, ws: string, b: Brand): Promise<void> {
  await env.DB.prepare('INSERT INTO workspace_brand (workspace_id, tone, banned, required_tags) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(workspace_id) DO UPDATE SET tone = excluded.tone, banned = excluded.banned, required_tags = excluded.required_tags, updated_at = unixepoch()').bind(ws, b.tone, JSON.stringify(b.banned), JSON.stringify(b.requiredTags)).run();
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function checkText(brand: Brand, text: string): Issue[] {
  const out: Issue[] = [];
  for (const w of brand.banned) if (new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRe(w)}(?=$|[^\\p{L}\\p{N}_])`, 'iu').test(text)) out.push({ type: 'banned', word: w });
  const lower = text.toLowerCase();
  for (const t of brand.requiredTags) if (!new RegExp(`${escapeRe(t.toLowerCase())}(?=$|[^\\p{L}\\p{N}_])`, 'u').test(lower)) out.push({ type: 'missing_tag', tag: t });
  return out;
}
