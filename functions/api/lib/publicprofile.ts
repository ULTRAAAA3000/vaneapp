/**
 * The public page at vaneapp.dev/@handle. Server-rendered HTML, no client JS, modelled on lib/postpreview.ts.
 * 404 (not indexed) unless the profile is enabled AND the author has at least one active channel.
 */
import type { Env } from '../../../types';
import { ROOT_DOMAIN } from './hosts';
import { platformOf, WEBSITE_GLYPH } from './profilelinks';
import { followerCount } from './follows';
import { getProfileByHandle, HANDLE_RE, isPublishable, similarAuthors, type LinkItem } from './profiles';
import { getPromo } from './profilepromo';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const PAGE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; img-src https:; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const gone = (): Response => new Response(
  '<!DOCTYPE html><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found — Vane</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#070708;color:#fff;font-family:system-ui,sans-serif;text-align:center"><div><h1 style="font-weight:600">No such profile</h1><p style="color:#999">It may not exist, or its author has not published it yet.</p><p><a style="color:#fff" href="/">Go to Vane</a></p></div>',
  { status: 404, headers: { ...PAGE_HEADERS, 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } },
);

export function renderProfile(o: { handle: string; name: string; bio: string; avatar: string | null; background: string | null; links: LinkItem[]; similar: { handle: string; name: string; bio: string; avatar: string | null; verified: boolean; star: boolean }[]; site: string; verified?: boolean; followers?: number }): string {
  const title = `${o.name || `@${o.handle}`} on Vane`;
  const desc = (o.bio || `${o.name || o.handle} publishes on multiple networks, all in one place.`).replace(/\s+/g, ' ').trim().slice(0, 200);
  const address = `${o.site}/@${o.handle}`;
  const shown = o.name || `@${o.handle}`;
  const initial = esc((o.name || o.handle).slice(0, 1).toUpperCase());
  const glyph = (d: string): string => `<svg viewBox="0 0 24 24" width="18" height="18" fill="${d === WEBSITE_GLYPH ? 'none' : 'currentColor'}" ${d === WEBSITE_GLYPH ? 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' : ''}aria-hidden="true"><path d="${d}"/></svg>`;
  // the check mark is given by hand only (admin → Profiles)
  const badge = o.verified ? '<svg class="ok" viewBox="0 0 24 24" width="20" height="20" role="img" aria-label="Verified by Vane"><title>Verified by Vane</title><path fill="currentColor" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.2l2.6 2.6L16.2 9"/></svg>' : '';
  const links = o.links.map((l) => `<a class="lnk" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer ugc nofollow">${glyph(platformOf(l.url).d)}<span>${esc(l.label || l.url)}</span></a>`).join('');
  // Similar authors: small cards (avatar, name, a line of bio). The card is one link; the star sits above it, outside the link, and shows its text on hover or focus (no script on this page).
  const tick = '<svg class="ok" viewBox="0 0 24 24" width="14" height="14" role="img" aria-label="Verified by Vane"><title>Verified by Vane</title><path fill="currentColor" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.2l2.6 2.6L16.2 9"/></svg>';
  const similar = o.similar.map((s) => `<div class="sc"><a class="sl" href="/@${esc(s.handle)}" aria-label="${esc(s.name || `@${s.handle}`)}"></a>${s.star ? `<span class="ss" tabindex="0" role="img" aria-label="Joined the Vane promotion. Want in? See how."><span aria-hidden="true">★</span><span class="st" role="tooltip">Joined the Vane promotion. Want in? <a href="${esc(o.site)}/profile#promo">See how</a></span></span>` : ''}${s.avatar ? `<img class="av" src="${esc(s.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="av ph" aria-hidden="true">${esc((s.name || s.handle).slice(0, 1).toUpperCase())}</span>`}<b>${esc(s.name || `@${s.handle}`)}${s.verified ? tick : ''}</b>${s.bio ? `<p>${esc(s.bio)}</p>` : `<small>@${esc(s.handle)}</small>`}</div>`).join('');
  const followers = o.followers ?? 0;
  const ld = {
    '@context': 'https://schema.org', '@type': 'ProfilePage',
    mainEntity: { '@type': 'Person', name: o.name || o.handle, description: o.bio || undefined, sameAs: o.links.map((l) => l.url) },
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
<meta name="referrer" content="no-referrer" />
<meta name="theme-color" content="#0a0a0b" />
<link rel="canonical" href="${esc(address)}" />
<link rel="icon" href="${esc(o.site)}/favicon.svg" type="image/svg+xml" />
<meta property="og:type" content="profile" />
<meta property="og:site_name" content="Vane" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:url" content="${esc(address)}" />
<meta property="og:image" content="${esc(o.avatar ?? o.background ?? `${o.site}/assets/og.png`)}" />
<meta name="twitter:card" content="summary" />
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
<style>
*{box-sizing:border-box}html{color-scheme:dark}
body{margin:0;min-height:100vh;background:#000;color:#e7e9ea;font-family:Geist,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;line-height:1.45;-webkit-font-smoothing:antialiased}
a{color:inherit}
.col{max-width:600px;min-height:100vh;margin:0 auto;background:#0a0a0b;border-left:1px solid #2f3336;border-right:1px solid #2f3336}
.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:1.1rem;padding:.5rem 1rem;background:rgba(10,10,11,.82);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.back{display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;color:#e7e9ea;text-decoration:none}.back:hover{background:rgba(255,255,255,.1)}
.top b{display:block;font-size:1.0625rem;line-height:1.2;font-weight:700}.top small{display:block;font-size:.8125rem;color:#71767b}
.cover{aspect-ratio:3/1;background:linear-gradient(135deg,#1c2b3a,#2c1f3d) center/cover no-repeat}
.head{position:relative;padding:0 1rem}
.avatar{display:block;width:96px;height:96px;margin-top:-48px;border-radius:50%;border:4px solid #0a0a0b;object-fit:cover;background:#2a2d33}
.avatar.ph{display:flex;align-items:center;justify-content:center;font-size:2.2rem;font-weight:700;color:#8b98a5}
.act{position:absolute;right:1rem;top:.75rem}
.btn{display:inline-block;font-size:.9375rem;font-weight:700;color:#0f1419;background:#eff3f4;border:1px solid #eff3f4;border-radius:999px;padding:.45rem 1.1rem;text-decoration:none;cursor:pointer}.btn:hover{background:#d7dbdc}
.btn.on{color:#eff3f4;background:transparent;border-color:#536471}.btn.on:hover{background:rgba(239,243,244,.1)}
h1{margin:.6rem 0 0;font-size:1.25rem;line-height:1.25;font-weight:800;letter-spacing:-.01em;overflow-wrap:anywhere}
.ok{display:inline-block;vertical-align:-3px;margin-left:.3rem;color:#1d9bf0}
.handle{margin:.05rem 0 0;font-size:.9375rem;color:#71767b}
.bio{margin:.75rem 0 0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.9375rem;color:#e7e9ea}
.stat{margin:.75rem 0 0;font-size:.9375rem;color:#71767b}.stat b{font-weight:700;color:#e7e9ea}
.msg{margin:.6rem 0 0;font-size:.8125rem;color:#ffcc66}.msg a{color:#1d9bf0}
.meta{display:flex;flex-wrap:wrap;gap:.35rem 1.1rem;margin:.75rem 0 0}
.lnk{display:inline-flex;align-items:center;gap:.35rem;font-size:.9375rem;color:#1d9bf0;text-decoration:none;max-width:100%}.lnk:hover{text-decoration:underline}.lnk span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lnk svg{flex:none;color:#71767b}
.sec{margin-top:1.1rem;border-top:1px solid #2f3336}
.sec h2{margin:0;padding:.9rem 1rem .35rem;font-size:1.125rem;font-weight:800}
.sim{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.6rem;padding:.3rem 1rem 1rem}
.sc{position:relative;display:flex;flex-direction:column;align-items:center;gap:.15rem;min-width:0;padding:.95rem .65rem .85rem;border:1px solid #2f3336;border-radius:1rem;text-align:center}.sc:hover{background:rgba(255,255,255,.03)}
.sl{position:absolute;inset:0;border-radius:inherit}.sl:focus-visible{outline:2px solid #eff3f4;outline-offset:2px}
.av{width:56px;height:56px;border-radius:50%;object-fit:cover;background:#2a2d33;flex:none}.av.ph{display:flex;align-items:center;justify-content:center;font-size:1.4rem;font-weight:700;color:#8b98a5}
.sc b{max-width:100%;margin-top:.4rem;font-size:.9375rem;line-height:1.25;overflow-wrap:anywhere}.sc b .ok{width:14px;height:14px;margin-left:.2rem;vertical-align:-2px}
.sc p,.sc small{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-width:100%;margin:.1rem 0 0;font-size:.8125rem;line-height:1.35;color:#8b98a5;overflow-wrap:anywhere}
.ss{position:absolute;top:.45rem;right:.5rem;z-index:2;display:flex;width:1.4rem;height:1.4rem;align-items:center;justify-content:center;border-radius:50%;font-size:.85rem;line-height:1;color:#f5c451;cursor:default}.ss:focus-visible{outline:2px solid #eff3f4}
.st{position:absolute;top:100%;right:0;z-index:3;width:12.5rem;margin-top:.3rem;padding:.5rem .65rem;border:1px solid #2f3336;border-radius:.75rem;background:#16181c;color:#cfd3d6;font-size:.75rem;line-height:1.4;text-align:left;box-shadow:0 8px 24px rgba(0,0,0,.5);opacity:0;visibility:hidden;transition:opacity .12s}
.ss:hover .st,.ss:focus .st,.ss:focus-within .st{opacity:1;visibility:visible}.st a{color:#eff3f4;text-decoration:underline;text-underline-offset:2px}
.cta{margin:1.1rem 1rem 0;padding:1.1rem 1.1rem 1.2rem;border:1px solid #2f3336;border-radius:1rem;background:linear-gradient(135deg,rgba(29,155,240,.1),rgba(120,86,255,.08))}
.cta p{margin:0;font-size:1.0625rem;font-weight:800}.cta small{display:block;margin:.2rem 0 .85rem;color:#8b98a5;font-size:.875rem}
footer{padding:1.4rem 1rem 2.2rem;text-align:center;font-size:.75rem;color:#71767b}footer a{color:inherit}
@media(max-width:480px){.avatar{width:80px;height:80px;margin-top:-40px}.btn{font-size:.875rem;padding:.4rem .9rem}}
</style>
</head>
<body>
<main class="col">
<header class="top"><a class="back" href="${esc(o.site)}/" aria-label="Vane home"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></a><div><b>${esc(shown)}</b><small>@${esc(o.handle)} on Vane</small></div></header>
<div class="cover" style="${o.background ? `background-image:url('${esc(o.background)}')` : ''}" role="img" aria-label=""></div>
<article class="head">
${o.avatar ? `<img class="avatar" src="${esc(o.avatar)}" alt="" referrerpolicy="no-referrer" />` : `<div class="avatar ph" aria-hidden="true">${initial}</div>`}
<div class="act"><a id="fbtn" class="btn" href="${esc(o.site)}/login" data-handle="${esc(o.handle)}">Follow</a></div>
<h1>${esc(shown)}${badge}</h1>
<p class="handle">@${esc(o.handle)}</p>
${o.bio ? `<p class="bio">${esc(o.bio)}</p>` : ''}
${links ? `<div class="meta">${links}</div>` : ''}
<p id="fol" class="stat"${followers ? '' : ' hidden'}><b>${followers.toLocaleString('en-US')}</b> <span>${followers === 1 ? 'follower' : 'followers'}</span></p>
<p id="fmsg" class="msg" role="status" hidden></p>
</article>
${similar ? `<section class="sec"><h2>Similar authors</h2><div class="sim">${similar}</div></section>` : ''}
<section class="cta">
<p>Create your own profile in a minute.</p>
<small>One link for all your networks — free with any connected channel on Vane.</small>
<a class="btn" href="${esc(o.site)}/login?mode=register">Get started</a>
</section>
<footer>Powered by <a href="${esc(o.site)}/">Vane</a> · <a href="${esc(o.site)}/authors">Authors</a> · <a href="${esc(o.site)}/report?h=${esc(encodeURIComponent(o.handle))}" rel="nofollow">Report</a></footer>
</main>
<script src="/assets/follow.js"></script>
</body>
</html>`;
}

export async function profilePage(env: Env, rawHandle: string): Promise<Response> {
  const handle = rawHandle.toLowerCase();
  if (!HANDLE_RE.test(handle)) return gone();
  let row;
  try {
    row = await getProfileByHandle(env, handle);
  } catch {
    return gone();
  }
  if (!row || !(await isPublishable(env, row))) return gone();

  const site = `https://${ROOT_DOMAIN}`;
  const mediaUrl = (key: string | null): string | null => (key ? `${site}/api/media/${key}` : null);
  const similar = await similarAuthors(env, row.user_id, 6);
  const promo = await getPromo(env, row.user_id);
  const followers = await followerCount(env, row.user_id);
  const html = renderProfile({
    handle: row.handle,
    name: row.name,
    bio: row.bio,
    avatar: mediaUrl(row.avatar_key),
    background: mediaUrl(row.background_key),
    links: JSON.parse(row.links) as LinkItem[],
    similar: similar.map((s) => ({ handle: s.handle, name: s.name, bio: s.bio, avatar: mediaUrl(s.avatarKey), verified: s.verified, star: s.star })),
    site,
    verified: promo?.verified === 1,
    followers,
  });
  return new Response(html, { status: 200, headers: { ...PAGE_HEADERS, 'Cache-Control': 'public, max-age=300' } });
}
