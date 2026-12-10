/**
 * The insight engine: from a person's own posts and their results to a few clear, checkable findings.
 * Pure (no clock, no database), deterministic (same posts in, same findings out), and no AI: arithmetic only, so it spends no AI credits.
 *
 * What it does, and the honesty built into it:
 *  - Each post is judged against the usual result of its own network (perfcore: median, same age), so a post is "+40% on usual", not "40 likes".
 *  - For every trait (time, weekday, media, length, link, hashtags, question, opening, topics) it compares the posts WITH the trait to the REST.
 *  - A difference is kept only if it is clear after resampling the posts (the interval around the difference does not include "no difference") and big enough to matter.
 *    Looking at many traits finds the odd "pattern" in pure noise, so the interval is widened with the number of comparisons made (about one chance finding
 *    in ten datasets at most), the number of comparisons is reported, and at most 3 findings are shown.
 *  - Too few posts: no findings, but how many are measured and how many are needed, instead of a weak guess.
 */
import { baselines, confidenceFor, liftOf, median, percent, safeZone, zoned, type Confidence } from './perfcore';
import type { PerfRow } from './mcppro';

/** Measured posts with a usual result to compare against, needed before any finding is made. */
export const MIN_POSTS = 8;
/** Posts in each of the two groups that are compared. */
export const MIN_GROUP = 4;
/** A difference smaller than this (in lift, 0.15 = 15 points) is not worth acting on, however clear. */
export const MIN_EFFECT = 0.15;
export const MAX_FINDINGS = 3;
const RESAMPLES = 400;

export type InsightKind = 'timing' | 'format' | 'topic';

export interface Evidence { id: string; type: string; snippet: string; reactions: number }
export interface Insight {
  id: string;
  kind: InsightKind;
  trait: string;
  value: string;
  title: string;
  claim: string;
  /** typical result of the posts with this trait against the usual (0.4 = 40% above) and of all the others */
  lift: number;
  restLift: number;
  n: number;
  nRest: number;
  confidence: Confidence;
  evidence: Evidence[];
  suggestion: string;
}
export interface Findings {
  measured: number;
  need: number;
  enough: boolean;
  /** how many comparisons were looked at: the more, the likelier an odd result is chance */
  checked: number;
  timeZone: string;
  insights: Insight[];
  note: string;
}

type Row = PerfRow & { lift: number };
const reactionsOf = (r: PerfRow): number => (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0);
const hasNumbers = (r: PerfRow): boolean => r.views !== null || r.likes !== null || r.replies !== null || r.reposts !== null;
const textOf = (r: PerfRow): string => r.content ?? r.snippet;

interface Trait { kind: InsightKind; trait: string; label: string; of: (r: PerfRow) => string | null; describe: (value: string) => string }
const HASHTAG = /(?:^|\s)#([\p{L}\p{N}_]+)/gu;
const tagsOf = (r: PerfRow): string[] => [...new Set([...textOf(r).matchAll(HASHTAG)].map((m) => m[1].toLowerCase()))];

function traitsFor(tz: string, topTags: string[]): Trait[] {
  const list: Trait[] = [
    { kind: 'timing', trait: 'weekday', label: 'Day', of: (r) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][zoned(r.sent_at, tz).weekday], describe: (v) => `Posts on ${v}` },
    { kind: 'timing', trait: 'hour', label: 'Time', of: (r) => { const s = Math.floor(zoned(r.sent_at, tz).hour / 3) * 3; return `${String(s).padStart(2, '0')}-${String(s + 3).padStart(2, '0')}`; }, describe: (v) => `Posts between ${v.slice(0, 2)}:00 and ${v.slice(3)}:00` },
    { kind: 'format', trait: 'media', label: 'Media', of: (r) => (r.has_media ? 'with media' : 'text only'), describe: (v) => `Posts ${v === 'with media' ? 'with media' : 'without media'}` },
    { kind: 'format', trait: 'length', label: 'Length', of: (r) => (r.len < 100 ? 'short' : r.len <= 220 ? 'medium' : 'long'), describe: (v) => `${v[0].toUpperCase()}${v.slice(1)} posts (${v === 'short' ? 'under 100' : v === 'medium' ? '100-220' : 'over 220'} characters)` },
    { kind: 'format', trait: 'link', label: 'Link', of: (r) => (/https?:\/\//i.test(textOf(r)) ? 'with a link' : 'no link'), describe: (v) => `Posts ${v}` },
    { kind: 'format', trait: 'hashtags', label: 'Hashtags', of: (r) => { const n = tagsOf(r).length; return n === 0 ? 'no hashtags' : n <= 2 ? '1-2 hashtags' : '3+ hashtags'; }, describe: (v) => `Posts with ${v}`.replace('with no hashtags', 'without hashtags') },
    { kind: 'format', trait: 'question', label: 'Question', of: (r) => (textOf(r).includes('?') ? 'asks a question' : 'no question'), describe: (v) => `Posts that ${v === 'asks a question' ? 'ask a question' : 'do not ask a question'}` },
    { kind: 'format', trait: 'opening', label: 'Opening', of: (r) => { const t = textOf(r).trim(); const first = t.split(/(?<=[.!?])\s/)[0] ?? t; return first.endsWith('?') ? 'opens with a question' : /^\d/.test(t) ? 'opens with a number' : 'other opening'; }, describe: (v) => `Posts that ${v === 'other opening' ? 'open another way' : v}` },
  ];
  for (const tag of topTags) list.push({ kind: 'topic', trait: `tag:${tag}`, label: `#${tag}`, of: (r) => (tagsOf(r).includes(tag) ? 'yes' : 'no'), describe: () => `Posts about #${tag}` });
  return list;
}

/** Small deterministic random numbers, so the same posts always give the same findings. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Interval of (median of a) - (median of b) from resampling both groups; `tail` is the share cut off at each end (0.05 = a 90% interval). */
function interval(a: number[], b: number[], rand: () => number, tail: number): [number, number] {
  const bufA = new Float64Array(a.length), bufB = new Float64Array(b.length);
  const medianOfPick = (xs: number[], buf: Float64Array): number => {
    for (let i = 0; i < xs.length; i++) buf[i] = xs[Math.floor(rand() * xs.length)];
    buf.sort();                                                  // typed arrays sort numerically and fast
    const mid = buf.length >> 1;
    return buf.length % 2 ? buf[mid] : (buf[mid - 1] + buf[mid]) / 2;
  };
  const diffs = new Float64Array(RESAMPLES);
  for (let i = 0; i < RESAMPLES; i++) diffs[i] = medianOfPick(a, bufA) - medianOfPick(b, bufB);
  diffs.sort();
  const cut = Math.max(1, Math.floor(RESAMPLES * tail));
  return [diffs[cut - 1], diffs[RESAMPLES - cut]];
}

export function findInsights(rows: PerfRow[], o: { tz?: string } = {}): Findings {
  const tz = safeZone(o.tz);
  const m = rows.filter(hasNumbers);
  const usual = baselines(m, (r) => r.type, reactionsOf);
  const L: Row[] = m.filter((r) => usual.has(r.type)).map((r) => ({ ...r, lift: liftOf(reactionsOf(r), usual.get(r.type)!) }));
  const base = { measured: m.length, need: MIN_POSTS, timeZone: tz };
  if (L.length < MIN_POSTS) {
    const spread = m.length >= MIN_POSTS;   // enough posts, but too thin on each network to know what is usual for it
    return { ...base, enough: false, checked: 0, insights: [], note: spread
      ? `There are ${m.length} posts with results, but a network needs at least 3 of them before its usual result is known, and only ${L.length} posts qualify (need ${MIN_POSTS}).`
      : `Findings need about ${MIN_POSTS} posts with results on networks that share them (${m.length} so far). Until then any pattern would be a guess.` };
  }

  // the hashtags worth a comparison: used often enough to form a group
  const tagCount = new Map<string, number>();
  for (const r of L) for (const t of tagsOf(r)) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  const topTags = [...tagCount.entries()].filter(([, n]) => n >= MIN_GROUP).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([t]) => t);

  const rand = rng(L.length * 7919 + Math.round(L.reduce((s, r) => s + r.lift, 0) * 1000));
  // 1) every comparison that has enough posts on both sides
  interface Cand { t: Trait; value: string; g: Row[]; rest: Row[] }
  const cands: Cand[] = [];
  for (const t of traitsFor(tz, topTags)) {
    const groups = new Map<string, Row[]>();
    for (const r of L) { const v = t.of(r); if (v !== null) groups.set(v, [...(groups.get(v) ?? []), r]); }
    for (const [value, g] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const inG = new Set(g);
      const rest = L.filter((r) => !inG.has(r));
      if (g.length >= MIN_GROUP && rest.length >= MIN_GROUP) cands.push({ t, value, g, rest });
    }
  }
  const checked = cands.length;
  // 2) the more comparisons, the wider the interval has to be before a difference counts
  const tail = Math.min(0.05, 0.05 / Math.max(1, checked));
  const best = new Map<string, Insight & { score: number }>();
  for (const { t, value, g, rest } of cands) {
    const lift = median(g.map((r) => r.lift)), restLift = median(rest.map((r) => r.lift));
    const diff = lift - restLift;
    if (Math.abs(diff) < MIN_EFFECT) continue;
    const [lo, hi] = interval(g.map((r) => r.lift), rest.map((r) => r.lift), rand, tail);
    if (!(lo > 0 || hi < 0)) continue;                         // not clear: the interval still includes "no difference"
    const better = diff > 0;
    const pool = [...g].sort((a, b) => (better ? b.lift - a.lift : a.lift - b.lift) || b.sent_at - a.sent_at).slice(0, 3);
    const n = g.length, nRest = rest.length;
    const conf: Confidence = Math.min(n, nRest) >= 12 ? 'high' : Math.min(n, nRest) >= 8 ? 'medium' : 'low';
    const what = t.describe(value);
    const cand = {
      id: `${t.trait}:${value}`, kind: t.kind, trait: t.trait, value,
      title: `${what} ${better ? 'do better' : 'do worse'}`,
      claim: `${what} got ${percent(lift)} against your usual, the other posts ${percent(restLift)} (${n} against ${nRest} posts).`,
      lift, restLift, n, nRest, confidence: conf,
      evidence: pool.map((r) => ({ id: r.id, type: r.type, snippet: r.snippet, reactions: reactionsOf(r) })),
      suggestion: t.kind === 'timing'
        ? (better ? 'Try putting more of your posts in this slot for a few weeks and compare.' : 'Try moving posts away from this slot for a few weeks and compare.')
        : (better ? 'Try more posts like these for a few weeks and see whether it holds.' : 'Try fewer posts like these for a few weeks and see whether it holds.'),
      score: Math.abs(diff) * Math.sqrt(Math.min(n, nRest)),
    };
    const have = best.get(t.trait);
    // one finding per trait: the two sides of "media / no media" are one fact; when they weigh the same, say it from the side that does better
    if (!have || cand.score > have.score + 1e-9 || (Math.abs(cand.score - have.score) <= 1e-9 && better && have.lift < have.restLift)) best.set(t.trait, cand);
  }
  const found = [...best.values()];
  found.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const insights = found.slice(0, MAX_FINDINGS).map(({ score, ...rest }) => { void score; return rest; });
  const note = insights.length
    ? `Looked at ${checked} comparisons. These are the clearest, and with so many comparisons an odd one can still be chance: treat each as something to test, not a rule.`
    : `Looked at ${checked} comparisons: none shows a difference that is clear and big enough yet. That is a result too: it means no trait stands out so far.`;
  return { ...base, enough: true, checked, insights, note };
}

export function renderFindings(f: Findings): string {
  if (!f.enough) return f.note;
  const out = ['Findings (each is the result of comparing posts with a trait against the rest, after resampling; lifts are against the usual result of the post\'s own network):'];
  if (!f.insights.length) out.push(`  ${f.note}`);
  f.insights.forEach((i, k) => out.push(`  ${k + 1}. ${i.title}. ${i.claim} Trust: ${i.confidence}. ${i.suggestion}`));
  if (f.insights.length) out.push(`  ${f.note}`);
  return out.join('\n');
}
