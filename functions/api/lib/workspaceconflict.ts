/**
 * Two people editing the same thing: the second save would silently replace the first. A browser that is about to change some fields sends
 * `was` = the values of those fields as it last saw them; if somebody else changed any of THOSE fields since, the save is refused (409) and
 * nothing is overwritten. Changes to other fields (a sticky that was only moved, a task that was only ticked) never count as a conflict.
 */
export function changedUnder(current: Record<string, unknown>, was: unknown, keys: string[]): boolean {
  if (typeof was !== 'object' || was === null || Array.isArray(was)) return false;   // an old browser that does not send it: no check
  const w = was as Record<string, unknown>;
  return keys.some((k) => k in w && (typeof w[k] === 'string' || typeof w[k] === 'number' || w[k] === null) && String(current[k] ?? '') !== String(w[k] ?? ''));
}
export const CONFLICT_TEXT = 'Somebody changed this while you were editing it. Close it and open it again to see their version, so nothing of theirs is lost.';
