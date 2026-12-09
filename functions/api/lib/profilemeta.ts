/**
 * What a search result and a link preview say about a public profile (vaneapp.dev/@handle): the title, the description and the picture.
 * One place, so the page itself and the admin's preview of it (admin → Profiles → Preview) cannot disagree.
 */
export interface ProfileMeta { title: string; description: string; url: string; image: string }

export function profileMeta(o: { handle: string; name: string; bio: string; site: string; avatar?: string | null; background?: string | null }): ProfileMeta {
  // The name comes first (people search for the name), then the handle (people search for that too).
  const title = o.name && o.name !== o.handle ? `${o.name} (@${o.handle}) on Vane` : `@${o.handle} on Vane`;
  const description = (o.bio || `${o.name || o.handle} publishes on multiple networks, all in one place.`).replace(/\s+/g, ' ').trim().slice(0, 200);
  return { title, description, url: `${o.site}/@${o.handle}`, image: o.avatar ?? o.background ?? `${o.site}/assets/og.png` };
}
