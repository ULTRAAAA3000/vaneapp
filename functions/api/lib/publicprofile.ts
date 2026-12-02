/**
 * The public page at vaneapp.dev/@handle. Server-rendered HTML, no client JS, modelled on lib/postpreview.ts.
 * 404 (not indexed) unless the profile is enabled AND the author has at least one active channel.
 */
import type { Env } from '../../../types';
import { ROOT_DOMAIN } from './hosts';
import { getProfileByHandle, HANDLE_RE, isPublishable, similarAuthors, type LinkItem } from './profiles';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const PAGE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const gone = (): Response => new Response(
  '<!DOCTYPE html><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found — Vane</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#070708;color:#fff;font-family:system-ui,sans-serif;text-align:center"><div><h1 style="font-weight:600">No such profile</h1><p style="color:#999">It may not exist, or its author has not published it yet.</p><p><a style="color:#fff" href="/">Go to Vane</a></p></div>',
  { status: 404, headers: { ...PAGE_HEADERS, 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } },
);

export function renderProfile(o: { handle: string; name: string; bio: string; avatar: string | null; background: string | null; links: LinkItem[]; similar: { handle: string; name: string; avatar: string | null }[]; site: string }): string {
  const title = `${o.name || `@${o.handle}`} on Vane`;
  const desc = (o.bio || `${o.name || o.handle} publishes on multiple networks, all in one place.`).replace(/\s+/g, ' ').trim().slice(0, 200);
  const address = `${o.site}/@${o.handle}`;
  const links = o.links.map((l) => `<a class="chip" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer ugc nofollow">${esc(l.label)} <span aria-hidden="true">↗</span></a>`).join('');
  const similar = o.similar.map((s) => `<a class="sim" href="/@${esc(s.handle)}">${s.avatar ? `<img src="${esc(s.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : '<span class="ph" aria-hidden="true"></span>'}<span>${esc(s.name || `@${s.handle}`)}</span></a>`).join('');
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
<meta name="theme-color" content="#070708" />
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
body{margin:0;min-height:100vh;background:#070708;color:#fff;font-family:Geist,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;line-height:1.5;-webkit-font-smoothing:antialiased}
.bg{position:fixed;inset:0;background-size:cover;background-position:center;filter:brightness(.35) blur(2px);transform:scale(1.05)}
.bg.none{background:linear-gradient(135deg,rgba(255,255,255,.08),rgba(255,255,255,.02))}
.wrap{position:relative;max-width:560px;margin:0 auto;padding:48px 20px 56px}
.card{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);border-radius:1.5rem;padding:1.8rem 1.4rem;box-shadow:0 20px 60px rgba(0,0,0,.4);text-align:center}
.avatar{width:84px;height:84px;border-radius:50%;object-fit:cover;margin:0 auto 1rem;display:block;border:2px solid rgba(255,255,255,.15);background:rgba(255,255,255,.08)}
.avatar.ph{display:flex;align-items:center;justify-content:center;font-size:1.75rem;font-weight:600;color:rgba(255,255,255,.5)}
h1{font-size:1.375rem;font-weight:600;letter-spacing:-.01em;margin:0}
.handle{color:rgba(255,255,255,.45);font-size:.9rem;margin:.2rem 0 0}
.bio{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.95rem;color:rgba(255,255,255,.75);margin:1rem 0 0}
.links{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;margin-top:1.3rem}
.chip{display:inline-flex;align-items:center;gap:.35rem;font-size:.8125rem;color:rgba(255,255,255,.85);background:rgba(255,255,255,.08);border-radius:999px;padding:.5rem 1rem;text-decoration:none}
.chip:hover{background:rgba(255,255,255,.16)}
.sims{margin-top:1.8rem}
.sims h2{font-size:.75rem;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.4);margin:0 0 .7rem;text-align:center}
.simlist{display:flex;flex-wrap:wrap;justify-content:center;gap:.6rem}
.sim{display:flex;flex-direction:column;align-items:center;gap:.35rem;width:72px;text-decoration:none;color:rgba(255,255,255,.75);font-size:.75rem;text-align:center}
.sim img,.sim .ph{width:44px;height:44px;border-radius:50%;object-fit:cover;background:rgba(255,255,255,.1)}
.cta{margin-top:1.8rem;text-align:center;padding:1.4rem 1.1rem;border-radius:1.4rem;border:1px solid rgba(255,255,255,.1);background:linear-gradient(135deg,rgba(255,255,255,.06),rgba(255,255,255,.02))}
.cta p{margin:0 0 .3rem;font-size:1rem;font-weight:600}.cta small{display:block;color:rgba(255,255,255,.5);font-size:.8125rem;margin-bottom:.9rem}
.try{font-size:.8125rem;font-weight:600;color:#000;background:#fff;border-radius:999px;padding:.55rem 1.1rem;text-decoration:none}
footer{margin-top:1.4rem;text-align:center;font-size:.75rem;color:rgba(255,255,255,.35)}footer a{color:inherit}
</style>
</head>
<body>
<div class="bg${o.background ? '' : ' none'}" style="${o.background ? `background-image:url('${esc(o.background)}')` : ''}" aria-hidden="true"></div>
<div class="wrap">
<article class="card">
${o.avatar ? `<img class="avatar" src="${esc(o.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<div class="avatar ph" aria-hidden="true">${esc((o.name || o.handle).slice(0, 1).toUpperCase())}</div>`}
<h1>${esc(o.name || `@${o.handle}`)}</h1>
<p class="handle">@${esc(o.handle)}</p>
${o.bio ? `<p class="bio">${esc(o.bio)}</p>` : ''}
${links ? `<div class="links">${links}</div>` : ''}
</article>
${similar ? `<section class="sims"><h2>Similar authors on Vane</h2><div class="simlist">${similar}</div></section>` : ''}
<section class="cta">
<p>Create your own profile in a minute.</p>
<small>One link for all your networks — free with any connected channel on Vane.</small>
<a class="try" href="${esc(o.site)}/login?mode=register">Create your profile</a>
</section>
<footer>Powered by <a href="${esc(o.site)}/">Vane</a> · <a href="${esc(o.site)}/about#contact">Report</a></footer>
</div>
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
  const html = renderProfile({
    handle: row.handle,
    name: row.name,
    bio: row.bio,
    avatar: mediaUrl(row.avatar_key),
    background: mediaUrl(row.background_key),
    links: JSON.parse(row.links) as LinkItem[],
    similar: similar.map((s) => ({ handle: s.handle, name: s.name, avatar: mediaUrl(s.avatarKey) })),
    site,
  });
  return new Response(html, { status: 200, headers: { ...PAGE_HEADERS, 'Cache-Control': 'public, max-age=300' } });
}
