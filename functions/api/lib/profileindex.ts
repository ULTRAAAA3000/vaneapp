/**
 * Whether a public profile can be seen in a browser and whether search engines may list it. The same rules as the page and the sitemap
 * (lib/profiles.ts isPublishable, lib/profilesearch.ts, sitemap-profiles.xml.ts), written once for the admin's overview (admin → Profiles).
 *
 *   visible   the page opens: the author has it switched on, has a connected channel, and an admin did not hide it. Otherwise it is a 404.
 *   indexed   visible AND the author left "Show my page in search engines" on: it is in /sitemap-profiles.xml and carries no noindex.
 */
export type NotVisibleBecause = 'off' | 'no-channel' | 'hidden';

export interface Visibility {
  visible: boolean;
  indexed: boolean;
  /** why the page is a 404 (every reason that applies, the author's switch first) */
  why: NotVisibleBecause[];
  /** visible, but the author switched search engines off */
  searchOff: boolean;
}

export function visibility(f: { enabled: boolean; channels: number; hidden: boolean; searchable: boolean }): Visibility {
  const why: NotVisibleBecause[] = [];
  if (!f.enabled) why.push('off');
  if (f.channels < 1) why.push('no-channel');
  if (f.hidden) why.push('hidden');
  const visible = why.length === 0;
  return { visible, indexed: visible && f.searchable, why, searchOff: visible && !f.searchable };
}
