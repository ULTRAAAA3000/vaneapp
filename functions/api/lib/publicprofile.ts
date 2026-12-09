/**
 * The public page at vaneapp.dev/@handle. Server-rendered HTML, no client JS, modelled on lib/postpreview.ts.
 * 404 (not indexed) unless the profile is enabled AND the author has at least one active channel.
 * Search engines may list it unless the author switched that off (lib/profilesearch.ts): then noindex, in a meta tag and in the X-Robots-Tag header.
 */
import type { Env } from '../../../types';
import { ROOT_DOMAIN } from './hosts';
import { platformOf, WEBSITE_GLYPH } from './profilelinks';
import { followerCount } from './follows';
import { getProfileByHandle, HANDLE_RE, isPublishable, similarAuthors, type LinkItem, type ProfileRow } from './profiles';
import { getPromo } from './profilepromo';
import { featureMissing, likedPosts, profilePosts, repostCounts, repostedPosts, showLiked, showReposted, type FeedPost } from './profileposts';
import { tagUrl, tokenize } from './hashtags';
import { showInSearch } from './profilesearch';
import { profileMeta } from './profilemeta';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const PAGE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; img-src https:; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

/**
 * The only script on the page: it asks /api/feed/state for the live like numbers (the page itself is cached for everybody) and sends a like.
 * It is inline and allowed in the Content-Security-Policy by its SHA-256, so no other script can run and there is no file to go stale in a cache.
 */
export const FEED_SCRIPT = `(function(){
var posts=[].slice.call(document.querySelectorAll('.post[data-id]'));
if(!posts.length)return;
var liked={},reposted={};
function idOf(p){return p.getAttribute('data-id')}
function play(el,cls){if(!el)return;el.classList.remove(cls);void el.offsetWidth;el.classList.add(cls)}
function paint(p,pop){var b=p.querySelector('.like');var on=!!liked[idOf(p)];b.setAttribute('aria-pressed',on?'true':'false');b.setAttribute('aria-label',on?'Remove your like':'Like');b.classList.toggle('on',on);if(pop&&on)play(b,'pop')}
function paintR(p,pop){var b=p.querySelector('.repost');if(!b)return;var on=!!reposted[idOf(p)];b.setAttribute('aria-pressed',on?'true':'false');b.setAttribute('aria-label',on?'Undo repost':'Repost');b.classList.toggle('on',on);if(pop&&on)play(b,'pop')}
function count(p,n){var s=p.querySelector('.n');var was=s.textContent;var now=n>0?String(n):'';if(was!==now)play(s,'bump');s.textContent=now}
function countR(p,n){var s=p.querySelector('.repost .n');if(!s)return;var was=s.textContent;var now=n>0?String(n):'';if(was!==now)play(s,'bump');s.textContent=now}
function login(){location.href='/login?next='+encodeURIComponent(location.pathname)}
fetch('/api/feed/state?ids='+posts.map(idOf).join(','),{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(d){
if(!d||!d.ok)return;(d.liked||[]).forEach(function(i){liked[i]=1});(d.reposted||[]).forEach(function(i){reposted[i]=1});
posts.forEach(function(p){if(d.counts&&d.counts[idOf(p)]!==undefined)count(p,d.counts[idOf(p)]);if(d.repostCounts&&d.repostCounts[idOf(p)]!==undefined)countR(p,d.repostCounts[idOf(p)]);paint(p);paintR(p)})}).catch(function(){});
document.addEventListener('click',function(e){
var b=e.target.closest&&e.target.closest('.like');
if(b){
var p=b.closest('.post'),id=idOf(p),want=!liked[id];
liked[id]=want?1:0;paint(p,true);b.disabled=true;
fetch('/api/profile/like',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({postId:id,liked:want})})
.then(function(r){return r.json().then(function(j){return{s:r.status,j:j}})}).then(function(x){
b.disabled=false;
if(x.s===401){liked[id]=want?0:1;paint(p);login();return}
if(x.j&&x.j.ok){liked[id]=x.j.liked?1:0;count(p,x.j.count)}else liked[id]=want?0:1;
paint(p)}).catch(function(){b.disabled=false;liked[id]=want?0:1;paint(p)});
return}
var rb=e.target.closest&&e.target.closest('.repost');if(!rb)return;
var rp=rb.closest('.post'),rid=idOf(rp),rwant=!reposted[rid];
reposted[rid]=rwant?1:0;paintR(rp,true);rb.disabled=true;
fetch('/api/profile/repost',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({postId:rid,reposted:rwant})})
.then(function(r){return r.json().then(function(j){return{s:r.status,j:j}})}).then(function(x){
rb.disabled=false;
if(x.s===401){reposted[rid]=rwant?0:1;paintR(rp);login();return}
if(x.j&&x.j.ok){reposted[rid]=x.j.reposted?1:0;countR(rp,x.j.count)}else reposted[rid]=rwant?0:1;
paintR(rp)}).catch(function(){rb.disabled=false;reposted[rid]=rwant?0:1;paintR(rp)})})})();`;

let scriptHashCache: Promise<string> | null = null;
/** 'sha256-…' of FEED_SCRIPT, for the Content-Security-Policy. */
export function feedScriptHash(): Promise<string> {
  scriptHashCache ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(FEED_SCRIPT)).then((d) => `sha256-${btoa(String.fromCharCode(...new Uint8Array(d)))}`);
  return scriptHashCache;
}

const pageHeaders = async (withScript: boolean): Promise<Record<string, string>> => withScript
  ? { ...PAGE_HEADERS, 'Content-Security-Policy': `default-src 'none'; img-src https:; style-src 'unsafe-inline'; script-src 'self' '${await feedScriptHash()}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` }
  : PAGE_HEADERS;

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Text of a post: escaped, with https addresses made clickable (and marked as user content so search engines do not follow them) and
 * #hashtags linked to their page on the feed (documentation/HASHTAGS.md; what counts as a tag is decided in lib/hashtags.ts).
 */
export function linkifyPost(text: string): string {
  return tokenize(text).map((t) => {
    if (t.kind === 'tag' && t.tag) return `<a class="tag" href="${esc(tagUrl(t.tag))}" rel="ugc">${esc(t.text)}</a>`;
    if (t.kind !== 'url') return esc(t.text);
    const m = /^(.*?)([.,;:!?)\]]*)$/.exec(t.text) as RegExpExecArray;
    let url = '';
    try { const u = new URL(m[1]); if (u.protocol === 'https:') url = u.toString(); } catch { /* not a link */ }
    return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer ugc nofollow">${esc(m[1])}</a>${esc(m[2])}` : esc(t.text);
  }).join('');
}

export interface FeedView {
  tab: 'posts' | 'liked' | 'reposted';
  posts: { id: string; handle: string; name: string; avatar: string | null; content: string; image: string | null; sentAt: number; likes: number; reposts: number }[];
  /** cursor of the next page, or null */
  next: string | null;
  /** this is a later page (it has a cursor): pages after the first are not indexed */
  paged: boolean;
  /** the Liked tab is offered (the person keeps it public) */
  likedTab: boolean;
  /** the Reposted tab is offered (the person keeps it public) */
  repostedTab: boolean;
  /** the CSP hash of FEED_SCRIPT; the script is included only when there are posts */
  scriptHash: string;
}

const HEART = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.6 4.6 6.2 4.1c2-.3 3.9.7 5.8 3 1.9-2.3 3.8-3.3 5.8-3 3.6.5 5.3 4.3 3.8 7.7C19.5 16.4 12 21 12 21z"/></svg>';
const REPOST = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';

function renderFeed(f: FeedView, handle: string, site: string): string {
  const base = `${site}/@${esc(handle)}`;
  const tabLinks = [`<a href="${base}"${f.tab === 'posts' ? ' aria-current="page"' : ''}>Posts</a>`];
  if (f.likedTab) tabLinks.push(`<a href="${base}?tab=liked"${f.tab === 'liked' ? ' aria-current="page"' : ''}>Liked</a>`);
  if (f.repostedTab) tabLinks.push(`<a href="${base}?tab=reposted"${f.tab === 'reposted' ? ' aria-current="page"' : ''}>Reposted</a>`);
  const tabs = `<nav class="tabs" aria-label="Profile sections">${tabLinks.join('')}</nav>`;
  const items = f.posts.map((p) => {
    const who = esc(p.name || `@${p.handle}`);
    const av = p.avatar ? `<img class="av" src="${esc(p.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="av ph" aria-hidden="true">${esc((p.name || p.handle).slice(0, 1).toUpperCase())}</span>`;
    const when = new Date(p.sentAt * 1000);
    return `<article class="post" id="p-${esc(p.id)}" data-id="${esc(p.id)}">${av}<div class="pb"><div class="ph2"><a class="who2" href="${site}/@${esc(p.handle)}"><b>${who}</b> <small>@${esc(p.handle)}</small></a><a class="when" href="${site}/@${esc(p.handle)}#p-${esc(p.id)}"><time datetime="${when.toISOString()}">${DATE.format(when)}</time></a></div><p class="txt">${linkifyPost(p.content)}</p>${p.image ? `<img class="pic" src="${esc(p.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ''}<div class="bar"><button type="button" class="like" aria-pressed="false" aria-label="Like"><span class="ic">${HEART}</span><span class="n">${p.likes > 0 ? p.likes : ''}</span></button><button type="button" class="repost" aria-pressed="false" aria-label="Repost"><span class="ic">${REPOST}</span><span class="n">${p.reposts > 0 ? p.reposts : ''}</span></button></div></div></article>`;
  }).join('');
  const empty = f.tab === 'liked' ? 'Nothing liked yet.' : f.tab === 'reposted' ? 'Nothing reposted yet.' : 'No posts yet.';
  const more = f.next ? `<a class="more" href="${base}?tab=${f.tab}&amp;before=${esc(f.next)}">Older posts</a>` : '';
  const label = f.tab === 'liked' ? 'Liked posts' : f.tab === 'reposted' ? 'Reposted posts' : 'Posts';
  return `${tabs}<section class="feed" aria-label="${label}">${items || `<p class="none">${empty}</p>`}${more}</section>${f.posts.length ? `<script>${FEED_SCRIPT}</script>` : ''}`;
}


const gone = (): Response => new Response(
  '<!DOCTYPE html><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found — Vane</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#070708;color:#fff;font-family:system-ui,sans-serif;text-align:center"><div><h1 style="font-weight:600">No such profile</h1><p style="color:#999">It may not exist, or its author has not published it yet.</p><p><a style="color:#fff" href="/">Go to Vane</a></p></div>',
  { status: 404, headers: { ...PAGE_HEADERS, 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } },
);

export function renderProfile(o: { handle: string; name: string; bio: string; avatar: string | null; background: string | null; links: LinkItem[]; similar: { handle: string; name: string; bio: string; avatar: string | null; verified: boolean; star: boolean }[]; site: string; verified?: boolean; followers?: number; feed?: FeedView ; /** false = the author keeps the page out of search engines (default true) */ indexable?: boolean }): string {
  const { title, description: desc, url: address } = profileMeta(o);
  const shown = o.name || `@${o.handle}`;
  const initial = esc((o.name || o.handle).slice(0, 1).toUpperCase());
  const glyph = (d: string): string => `<svg viewBox="0 0 24 24" width="18" height="18" fill="${d === WEBSITE_GLYPH ? 'none' : 'currentColor'}" ${d === WEBSITE_GLYPH ? 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' : ''}aria-hidden="true"><path d="${d}"/></svg>`;
  // the check mark is given by hand only (admin → Profiles)
  const badge = o.verified ? '<svg class="ok" viewBox="0 0 24 24" width="20" height="20" role="img" aria-label="Verified by Vane"><title>Verified by Vane</title><path fill="currentColor" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.2l2.6 2.6L16.2 9"/></svg>' : '';
  const links = o.links.map((l) => `<a class="lnk" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer ugc nofollow">${glyph(platformOf(l.url).d)}<span>${esc(l.label || l.url)}</span></a>`).join('');
  // Similar authors: small cards (avatar, name, a line of bio). The card is one link; the star sits above it, outside the link, and shows its text on hover or focus (no script on this page).
  const tick = '<svg class="ok" viewBox="0 0 24 24" width="14" height="14" role="img" aria-label="Verified by Vane"><title>Verified by Vane</title><path fill="currentColor" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.2l2.6 2.6L16.2 9"/></svg>';
  const similar = o.similar.map((s) => `<div class="sc" data-h="${esc(s.handle.toLowerCase())}"><a class="sl" href="/@${esc(s.handle)}" aria-label="${esc(s.name || `@${s.handle}`)}"></a>${s.star ? `<span class="ss" tabindex="0" role="img" aria-label="Joined the Vane promotion. Want in? See how."><span aria-hidden="true">★</span><span class="st" role="tooltip">Joined the Vane promotion. Want in? <a href="${esc(o.site)}/profile#promo">See how</a></span></span>` : ''}${s.avatar ? `<img class="av" src="${esc(s.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="av ph" aria-hidden="true">${esc((s.name || s.handle).slice(0, 1).toUpperCase())}</span>`}<b>${esc(s.name || `@${s.handle}`)}${s.verified ? tick : ''}</b>${s.bio ? `<p>${esc(s.bio)}</p>` : `<small>@${esc(s.handle)}</small>`}</div>`).join('');
  const followers = o.followers ?? 0;
  const indexable = o.indexable !== false;
  const ld = {
    '@context': 'https://schema.org', '@type': 'ProfilePage', url: address,
    mainEntity: {
      '@type': 'Person', name: o.name || o.handle, alternateName: `@${o.handle}`, url: address, description: o.bio || undefined, image: o.avatar ?? undefined,
      sameAs: o.links.map((l) => l.url),
      interactionStatistic: followers > 0 ? { '@type': 'InteractionCounter', interactionType: 'https://schema.org/FollowAction', userInteractionCount: followers } : undefined,
    },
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
${!indexable || o.feed?.tab !== 'posts' || o.feed?.paged ? '<meta name="robots" content="noindex, follow" />\n' : ''}<link rel="canonical" href="${esc(address)}" />
<link rel="icon" href="${esc(o.site)}/favicon.svg" type="image/svg+xml" />
<meta property="og:type" content="profile" />
<meta property="og:site_name" content="Vane" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:url" content="${esc(address)}" />
<meta property="og:image" content="${esc(o.avatar ?? o.background ?? `${o.site}/assets/og.png`)}" />
<meta name="twitter:card" content="summary" />
${indexable ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}
<style>
*{box-sizing:border-box}html{color-scheme:dark}
body{margin:0;min-height:100vh;background-color:#050608;background-image:radial-gradient(1000px 620px at 50% -12%,rgba(29,155,240,.22),transparent 62%),radial-gradient(rgba(255,255,255,.07) 1px,transparent 1.6px);background-size:auto,26px 26px;background-position:center top,0 0;background-repeat:no-repeat,repeat;background-attachment:fixed,fixed;color:#e7e9ea;font-family:Geist,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;line-height:1.45;-webkit-font-smoothing:antialiased}
a{color:inherit}
.col{max-width:600px;min-height:100vh;margin:0 auto;background:rgba(10,10,11,.86);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border-left:1px solid #2f3336;border-right:1px solid #2f3336}
.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:1.1rem;padding:.5rem 1rem;background:rgba(10,10,11,.82);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.back{display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;color:#e7e9ea;text-decoration:none}.back:hover{background:rgba(255,255,255,.1)}
.top b{display:block;font-size:1.0625rem;line-height:1.2;font-weight:700}.top small{display:block;font-size:.8125rem;color:#71767b}
.cover{aspect-ratio:3/1;background:linear-gradient(135deg,#1c2b3a,#2c1f3d) center/cover no-repeat}
.head{position:relative;padding:0 1rem}
.avatar{display:block;width:96px;height:96px;margin-top:-48px;border-radius:50%;border:4px solid #0a0a0b;object-fit:cover;background:#2a2d33}
.avatar.ph{display:flex;align-items:center;justify-content:center;font-size:2.2rem;font-weight:700;color:#8b98a5}
.act{position:absolute;right:1rem;top:.75rem;display:flex;align-items:center;gap:.5rem}.btn[hidden]{display:none}
.btn{display:inline-block;font-size:.9375rem;font-weight:700;color:#0f1419;background:#eff3f4;border:1px solid #eff3f4;border-radius:999px;padding:.45rem 1.1rem;text-decoration:none;cursor:pointer;transition:background .15s,color .15s,border-color .15s,transform .25s cubic-bezier(.16,1,.3,1)}.btn:hover{background:#d7dbdc}.btn:active{transform:scale(.95)}.btn[aria-busy="true"]{pointer-events:none}.act .btn{min-width:6.4rem;text-align:center}
.btn.on{color:#eff3f4;background:transparent;border-color:#536471}.btn.on:hover{background:rgba(239,243,244,.1)}#mbtn:not([hidden]){animation:mIn .45s cubic-bezier(.16,1,.3,1) backwards}@keyframes mIn{from{opacity:0;transform:translateX(12px) scale(.88)}to{opacity:1;transform:none}}.stat b.tick{display:inline-block;animation:tick .45s cubic-bezier(.16,1,.3,1)}@keyframes tick{0%{transform:translateY(7px);opacity:.15}100%{transform:none;opacity:1}}
.head>*{animation:fadeUp .55s cubic-bezier(.16,1,.3,1) both}.head>:nth-child(2){animation-delay:.05s}.head>:nth-child(3){animation-delay:.1s}.head>:nth-child(4){animation-delay:.15s}.head>:nth-child(5){animation-delay:.2s}.head>:nth-child(n+6){animation-delay:.25s}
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
.sc{position:relative;display:flex;flex-direction:column;align-items:center;gap:.15rem;min-width:0;padding:.95rem .65rem .85rem;border:1px solid #2f3336;border-radius:1rem;text-align:center;transition:background .15s;animation:fadeUp .3s ease both}.sc:hover{background:rgba(255,255,255,.03)}
.sl{position:absolute;inset:0;border-radius:inherit}.sl:focus-visible{outline:2px solid #eff3f4;outline-offset:2px}
.av{width:56px;height:56px;border-radius:50%;object-fit:cover;background:#2a2d33;flex:none}.av.ph{display:flex;align-items:center;justify-content:center;font-size:1.4rem;font-weight:700;color:#8b98a5}
.sc b{max-width:100%;margin-top:.4rem;font-size:.9375rem;line-height:1.25;overflow-wrap:anywhere}.sc b .ok{width:14px;height:14px;margin-left:.2rem;vertical-align:-2px}
.sc p,.sc small{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-width:100%;margin:.1rem 0 0;font-size:.8125rem;line-height:1.35;color:#8b98a5;overflow-wrap:anywhere}
.ss{position:absolute;top:.45rem;right:.5rem;z-index:2;display:flex;width:1.4rem;height:1.4rem;align-items:center;justify-content:center;border-radius:50%;font-size:.85rem;line-height:1;color:#f5c451;cursor:default}.ss:focus-visible{outline:2px solid #eff3f4}
.st{position:absolute;top:100%;right:0;z-index:3;width:12.5rem;margin-top:.3rem;padding:.5rem .65rem;border:1px solid #2f3336;border-radius:.75rem;background:#16181c;color:#cfd3d6;font-size:.75rem;line-height:1.4;text-align:left;box-shadow:0 8px 24px rgba(0,0,0,.5);opacity:0;visibility:hidden;transition:opacity .12s}
.ss:hover .st,.ss:focus .st,.ss:focus-within .st{opacity:1;visibility:visible}.st a{color:#eff3f4;text-decoration:underline;text-underline-offset:2px}
.tabs{display:flex;margin-top:1.1rem;border-bottom:1px solid #2f3336}.tabs a{flex:1;text-align:center;padding:.85rem 0;font-weight:600;font-size:.9375rem;color:#71767b;text-decoration:none;position:relative;transition:color .15s,background .15s}.tabs a:hover{background:rgba(255,255,255,.03)}.tabs a[aria-current]{color:#e7e9ea;font-weight:800}.tabs a[aria-current]::after{content:"";position:absolute;left:50%;bottom:-1px;width:3.2rem;height:4px;margin-left:-1.6rem;border-radius:2px;background:#1d9bf0}
.post{display:flex;gap:.75rem;padding:.9rem 1rem;border-bottom:1px solid #2f3336;transition:background .3s;animation:fadeUp .3s ease both}.post:target{background:rgba(29,155,240,.07)}.post .av{width:40px;height:40px}.pb{flex:1;min-width:0}.ph2{display:flex;align-items:baseline;justify-content:space-between;gap:.6rem}.who2{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-decoration:none;font-size:.9375rem}.who2 b{font-weight:700}.who2 small{color:#71767b;font-size:.875rem}.when{flex:none;font-size:.8125rem;color:#71767b;text-decoration:none}.when:hover{text-decoration:underline}
.txt{margin:.25rem 0 0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.9375rem}.txt a{color:#1d9bf0;text-decoration:none}.txt a:hover{text-decoration:underline}.pic{display:block;max-width:100%;max-height:520px;margin-top:.65rem;border:1px solid #2f3336;border-radius:1rem;object-fit:cover}
.bar{margin-top:.5rem;display:flex;align-items:center;gap:.5rem}.like,.repost{position:relative;display:inline-flex;align-items:center;gap:.18rem;min-width:34px;height:34px;padding:0;border:0;background:none;color:#71767b;font:inherit;font-size:.8125rem;cursor:pointer;transition:color .18s ease,transform .15s ease}.like{margin-left:-.35rem}.like:active,.repost:active{transform:scale(.88)}
.like .ic,.repost .ic{display:inline-flex;align-items:center;justify-content:center;flex:none;width:34px;height:34px;border-radius:50%;transition:background .2s ease}
.like svg,.repost svg{transition:transform .18s cubic-bezier(.34,1.56,.64,1)}.like:hover svg,.repost:hover svg{transform:scale(1.12)}
.like svg{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round}.like:hover{color:#f91880}.like:hover .ic,.like.on .ic{background:rgba(249,24,128,.1)}.like.on{color:#f91880}.like.on svg{fill:currentColor}.like.on.pop svg{animation:heart .4s ease}.like:disabled,.repost:disabled{opacity:.6;cursor:default;transform:none}.repost:hover{color:#00ba7c}.repost:hover .ic,.repost.on .ic{background:rgba(0,186,124,.1)}.repost.on.pop svg{animation:repost .45s ease}.n{display:inline-block;min-width:1em;font-variant-numeric:tabular-nums;transition:transform .2s ease}.n:empty{display:none}
@keyframes countBump{0%{transform:scale(1)}45%{transform:scale(1.35)}100%{transform:scale(1)}}
.n.bump{animation:countBump .32s ease}
@keyframes fadeUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes heart{0%{transform:scale(1)}35%{transform:scale(1.35)}65%{transform:scale(.92)}100%{transform:scale(1)}}
@keyframes repost{0%{transform:rotate(0)}100%{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.sc,.post,.like.on svg,.head>*,#mbtn,.stat b.tick{animation:none}.btn,.like,.tabs a,.sc{transition:none}.btn:active{transform:none}}
.none{margin:0;padding:2.2rem 1rem;text-align:center;color:#71767b;font-size:.9375rem}.more{display:block;padding:1rem;text-align:center;color:#1d9bf0;text-decoration:none;font-weight:600}.more:hover{background:rgba(255,255,255,.03)}
.post .av.ph{font-size:1rem}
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
<div class="act"><a id="mbtn" class="btn" href="${esc(o.site)}/messages?to=${esc(o.handle)}" hidden>Message</a><a id="fbtn" class="btn" href="${esc(o.site)}/login" data-handle="${esc(o.handle)}">Follow</a></div>
<h1>${esc(shown)}${badge}</h1>
<p class="handle">@${esc(o.handle)}</p>
${o.bio ? `<p class="bio">${esc(o.bio)}</p>` : ''}
${links ? `<div class="meta">${links}</div>` : ''}
<p id="fol" class="stat"${followers ? '' : ' hidden'}><b>${followers.toLocaleString('en-US')}</b> <span>${followers === 1 ? 'follower' : 'followers'}</span></p>
<p id="fmsg" class="msg" role="status" hidden></p>
</article>
${o.feed ? renderFeed(o.feed, o.handle, o.site) : ''}
${similar ? `<section id="simsec" class="sec"><h2>Similar authors</h2><div class="sim">${similar}</div></section>` : ''}
<section id="cta" class="cta">
<p>Create your own profile in a minute.</p>
<small>One link for all your networks — free with any connected channel on Vane.</small>
<a class="btn" href="${esc(o.site)}/login?mode=register">Get started</a>
</section>
<footer>Powered by <a href="${esc(o.site)}/">Vane</a> · <a href="${esc(o.site)}/authors">Authors</a> · <a href="${esc(o.site)}/report?h=${esc(encodeURIComponent(o.handle))}" rel="nofollow">Report</a></footer>
</main>
<script src="/assets/follow.js?v=b51981010b"></script>
</body>
</html>`;
}

/** Everything the page needs, read and rendered. No publishable check here: callers decide who may see it (profilePage: the public; profilePreview: an admin). */
async function buildProfile(env: Env, row: ProfileRow, search: string): Promise<{ html: string; hasPosts: boolean; searchable: boolean }> {
  const site = `https://${ROOT_DOMAIN}`;
  const mediaUrl = (key: string | null): string | null => (key ? `${site}/api/media/${key}` : null);
  const similar = await similarAuthors(env, row.user_id, 6);
  const promo = await getPromo(env, row.user_id);
  const followers = await followerCount(env, row.user_id);
  const searchable = await showInSearch(env, row.user_id);
  // posts and the Liked tab (a database without the profile-posts migration simply shows the profile without them)
  const q = new URLSearchParams(search);
  let feed: FeedView | undefined;
  try {
    const likedTab = await showLiked(env, row.user_id);
    const repostedTab = await showReposted(env, row.user_id);
    const wantTab = q.get('tab');
    const tab = wantTab === 'liked' && likedTab ? 'liked' : wantTab === 'reposted' && repostedTab ? 'reposted' : 'posts';
    const opts = { limit: 20, before: q.get('before') };
    const page = tab === 'liked' ? await likedPosts(env, row.user_id, opts)
      : tab === 'reposted' ? await repostedPosts(env, row.user_id, opts)
      : await profilePosts(env, row.user_id, opts);
    const counts = await repostCounts(env, page.posts.map((p) => p.id));
    feed = {
      tab, likedTab, repostedTab, next: page.next, paged: !!q.get('before'), scriptHash: await feedScriptHash(),
      posts: page.posts.map((p: FeedPost) => ({ id: p.id, handle: p.handle, name: p.name, avatar: mediaUrl(p.avatarKey), content: p.content, image: p.image, sentAt: p.sentAt, likes: p.likes, reposts: counts[p.id] ?? 0 })),
    };
  } catch (err) {
    if (!featureMissing(err)) throw err;
  }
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
    feed,
    indexable: searchable,
  });
  return { html, hasPosts: !!feed && feed.posts.length > 0, searchable };
}

export async function profilePage(env: Env, rawHandle: string, search = ''): Promise<Response> {
  const handle = rawHandle.toLowerCase();
  if (!HANDLE_RE.test(handle)) return gone();
  let row;
  try {
    row = await getProfileByHandle(env, handle);
  } catch {
    return gone();
  }
  if (!row || !(await isPublishable(env, row))) return gone();
  const b = await buildProfile(env, row, search);
  return new Response(b.html, { status: 200, headers: { ...(await pageHeaders(b.hasPosts)), ...(b.searchable ? {} : { 'X-Robots-Tag': 'noindex' }), 'Cache-Control': `public, max-age=${b.hasPosts ? 60 : 300}` } });
}

/**
 * The page exactly as it renders, for an admin (admin → Profiles → Preview): also for a profile that is not live yet, which visitors get a 404 for.
 * `ribbon` (when given) is stuck to the bottom of the page and says so. Never cached, never indexed, and it may be framed by the admin only.
 * Returns null when there is no such profile.
 */
export async function profilePreview(env: Env, rawHandle: string, ribbon: string | null): Promise<Response | null> {
  const handle = rawHandle.toLowerCase();
  if (!HANDLE_RE.test(handle)) return null;
  const row = await getProfileByHandle(env, handle);
  if (!row) return null;
  const b = await buildProfile(env, row, '');
  const strip = ribbon ? `<div style="position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:10px 14px;background:#f59e0b;color:#1a1100;font:600 13px/1.35 system-ui,sans-serif;text-align:center">${esc(ribbon)}</div>` : '';
  // every link opens in a new tab: inside the admin's frame the public pages (which may not be framed) would be refused
  const html = b.html.replace(/<head>/i, () => '<head><base target="_blank">').replace(/<\/body>/i, () => `${strip}</body>`);
  const headers = await pageHeaders(b.hasPosts);
  const csp = headers['Content-Security-Policy'].replace("frame-ancestors 'none'", "frame-ancestors 'self'").replace("base-uri 'none'", "base-uri 'self'");
  return new Response(html, { status: 200, headers: { ...headers, 'Content-Security-Policy': csp, 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } });
}
