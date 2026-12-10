/**
 * The arithmetic that every "what works" answer stands on (Claude tools now, the Insights tab next). Pure: no clock, no database.
 *
 * Three rules keep the answers honest:
 *  1. Posts are compared at the same age: the snapshot taken a day after publishing (COMPARE_STAGE), never "the latest number",
 *     which would make an old post beat a young one just for having had longer.
 *  2. Days and hours are the person's own, not UTC.
 *  3. A post is judged against the usual result of ITS OWN network (the median, so one viral post does not move the bar),
 *     and every group says how many posts it rests on and how far to trust it.
 */

/** post_metrics.stage that is compared: 1 = an hour, 2 = a day, 3 = a week, 4 = a month after publishing. */
export const COMPARE_STAGE = 2;
/** A post needs this many measured siblings on its network before "usual" means anything. */
export const MIN_FOR_BASELINE = 3;

export type Confidence = 'low' | 'medium' | 'high';

/** How far a group of n posts can be trusted. A rule of thumb, not a statistical test: it only keeps tiny groups from sounding sure. */
export function confidenceFor(n: number): Confidence {
  return n >= 12 ? 'high' : n >= 5 ? 'medium' : 'low';
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The usual score per key (network): the median over its measured posts, or nothing when there are too few of them. */
export function baselines<T>(rows: T[], keyOf: (r: T) => string, scoreOf: (r: T) => number): Map<string, number> {
  const groups = new Map<string, number[]>();
  for (const r of rows) groups.set(keyOf(r), [...(groups.get(keyOf(r)) ?? []), scoreOf(r)]);
  const out = new Map<string, number>();
  for (const [k, xs] of groups) if (xs.length >= MIN_FOR_BASELINE) out.set(k, median(xs));
  return out;
}

/** score against the usual: 0 = as usual, 0.5 = half as much again, -0.5 = half as much. The +1 keeps a usual of 0 from dividing by zero. */
export const liftOf = (score: number, usual: number): number => (score + 1) / (usual + 1) - 1;

/** "+34%" / "-12%" / "as usual" */
export function percent(lift: number): string {
  const p = Math.round(lift * 100);
  return p === 0 ? 'as usual' : `${p > 0 ? '+' : ''}${p}%`;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A valid IANA time zone, or UTC. */
export function safeZone(tz: string | undefined | null): string {
  if (!tz) return 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}

/** Weekday (0 = Mon … 6 = Sun) and hour (0-23) of a moment in a time zone. */
const formatters = new Map<string, Intl.DateTimeFormat>();   // making one is slow, so one per zone
export function zoned(sec: number, tz: string): { weekday: number; hour: number; name: string } {
  let f = formatters.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }); formatters.set(tz, f); }
  const parts = f.formatToParts(new Date(sec * 1000));
  const name = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  return { weekday: Math.max(0, DAY_NAMES.indexOf(name)), hour: hour === 24 ? 0 : hour, name };
}
