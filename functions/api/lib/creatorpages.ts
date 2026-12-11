/**
 * The two public pages of Creator, rendered on the server as plain HTML with every value escaped. No script runs on them (CSP script-src 'none').
 *   /kit/<slug>    the media kit, only while it is published and the pass is active, with the numbers the person switched on
 *   /deal/<token>  the status page of one deal for the brand: deliverables and results, never money, notes or contact
 * Anything that does not exist, is switched off or has a bad shape answers the same 404.
 */
import type { Env } from '../../../types';
import { ROOT_DOMAIN } from './hosts';
import { retryAfter, bump, clientIp } from './throttle';
import { noticeOnce } from './creatornotify';
import { brandView, KIT_CACHE, publicKit, STAGES, type PublicKit, type BrandView } from './creator';

const HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const num = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n)).replace('.0K', 'K').replace('.0M', 'M');
const NETWORK: Record<string, string> = { x: 'X', bluesky: 'Bluesky', mastodon: 'Mastodon', telegram: 'Telegram', linkedin: 'LinkedIn', threads: 'Threads', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', vane: 'Vane', devto: 'DEV', discord: 'Discord', slack: 'Slack' };
const net = (t: string): string => NETWORK[t] ?? t;

const CSS = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#0f172a;background:#f6f7fb}
.bg{position:fixed;inset:0;z-index:-1;background:radial-gradient(60rem 30rem at 10% -10%,var(--a1),transparent 60%),radial-gradient(50rem 28rem at 100% 0%,var(--a2),transparent 60%),#f6f7fb}
.wrap{max-width:760px;margin:0 auto;padding:40px 20px 56px}
.card{background:rgba(255,255,255,.82);backdrop-filter:blur(10px);border:1px solid rgba(15,23,42,.07);border-radius:22px;padding:28px;box-shadow:0 1px 2px rgba(15,23,42,.04),0 12px 32px -12px rgba(15,23,42,.12);margin-bottom:16px}
h1{font-size:clamp(1.7rem,5vw,2.35rem);line-height:1.12;letter-spacing:-.02em;margin:0}
.tag{display:inline-block;font-size:.75rem;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--a);background:var(--a1);border-radius:999px;padding:.25rem .7rem;margin-bottom:12px}
.sub{color:#475569;font-size:1.08rem;margin:.6rem 0 0}.bio{color:#334155;white-space:pre-wrap;margin:1.1rem 0 0}
h2{font-size:.78rem;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0 0 14px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
.stat{border-radius:16px;padding:16px;background:#fff;border:1px solid rgba(15,23,42,.06)}.stat b{display:block;font-size:1.75rem;line-height:1.1;letter-spacing:-.02em;color:var(--a)}.stat span{font-size:.8rem;color:#64748b}
.rate{display:flex;justify-content:space-between;gap:16px;padding:12px 0;border-top:1px solid rgba(15,23,42,.07)}.rate:first-of-type{border-top:0;padding-top:0}.rate b{font-weight:600}.rate small{display:block;color:#64748b}.rate .p{font-weight:700;white-space:nowrap}
.post{padding:14px 0;border-top:1px solid rgba(15,23,42,.07)}.post:first-of-type{border-top:0;padding-top:0}.post p{margin:0 0 6px;white-space:pre-wrap;word-break:break-word}.post small{color:#64748b}
.cta{display:inline-block;margin-top:4px;background:var(--a);color:#fff;text-decoration:none;font-weight:600;border-radius:14px;padding:.75rem 1.2rem}
.foot{text-align:center;color:#94a3b8;font-size:.8rem;margin-top:22px}.foot a{color:inherit}
.steps{display:flex;gap:6px;margin:18px 0 0}.steps i{flex:1;height:6px;border-radius:99px;background:rgba(15,23,42,.1)}.steps i.on{background:var(--a)}
.li{display:flex;gap:12px;padding:12px 0;border-top:1px solid rgba(15,23,42,.07)}.li:first-of-type{border-top:0;padding-top:0}
.ck{flex:none;width:22px;height:22px;border-radius:99px;border:2px solid #cbd5e1;margin-top:2px}.ck.on{background:var(--a);border-color:var(--a);position:relative}.ck.on:after{content:"";position:absolute;left:6px;top:2px;width:5px;height:10px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
@media(prefers-color-scheme:dark){body{color:#e5e7eb;background:#0b0d14}.bg{background:radial-gradient(60rem 30rem at 10% -10%,var(--a1),transparent 60%),radial-gradient(50rem 28rem at 100% 0%,var(--a2),transparent 60%),#0b0d14}.card{background:rgba(24,27,38,.8);border-color:rgba(255,255,255,.08)}.sub,.bio,.post small,.rate small{color:#a8b0c0}.bio{color:#cbd2de}.stat{background:rgba(255,255,255,.05);border-color:rgba(255,255,255,.08)}.stat span,h2{color:#94a3b8}.rate,.post,.li{border-color:rgba(255,255,255,.08)}.ck{border-color:#475569}.steps i{background:rgba(255,255,255,.12)}}

.hero{padding:0;overflow:hidden}.cover{height:150px;background:radial-gradient(120% 160% at 15% 0%,var(--a),transparent 60%),linear-gradient(120deg,var(--a),#111827)}
.hb{padding:0 28px 28px}.who{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-top:-46px}
.ava{display:grid;place-items:center;width:96px;height:96px;border-radius:50%;border:5px solid #fff;background:var(--a);color:#fff;font-size:2.4rem;font-weight:700}
.hero h1{margin-top:14px}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}.chips span{display:inline-flex;align-items:center;gap:7px;font-size:.82rem;padding:.3rem .7rem;border-radius:10px;background:rgba(15,23,42,.05);border:1px solid rgba(15,23,42,.07)}
.dot{width:9px;height:9px;border-radius:50%;background:var(--a)}
.packs{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}
.pack{display:flex;flex-direction:column;gap:4px;border-radius:16px;padding:16px;background:#fff;border:1px solid rgba(15,23,42,.08)}.pack:first-child{border-color:var(--a);box-shadow:0 0 0 3px var(--a1)}
.pack b{font-weight:650}.pack small{color:#64748b}.pack .p{margin-top:auto;padding-top:10px;font-size:1.35rem;font-weight:750;letter-spacing:-.02em;color:var(--a)}
@media(prefers-color-scheme:dark){.ava{border-color:#181b26}.chips span{background:rgba(255,255,255,.05);border-color:rgba(255,255,255,.08)}.pack{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.08)}.pack small{color:#a8b0c0}}
@media(max-width:480px){.hb{padding:0 18px 20px}.ava{width:80px;height:80px;font-size:2rem}.wrap{padding:24px 14px 40px}.card{padding:20px;border-radius:18px}}
`;

/** `#rrggbb` → `r,g,b` for the two soft glows; the colour itself was checked (6 hex digits) before it was stored. */
const rgb = (hex: string): string => { const n = parseInt(hex.slice(1), 16); return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`; };
const safeColor = (c: string): string => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#6366f1');

function shell(title: string, accent: string, body: string, desc = ''): string {
  const a = safeColor(accent);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title>${desc ? `<meta name="description" content="${esc(desc.slice(0, 200))}">` : ''}<meta property="og:title" content="${esc(title)}">${desc ? `<meta property="og:description" content="${esc(desc.slice(0, 200))}">` : ''}
<style>:root{--a:${a};--a1:rgba(${rgb(a)},.14);--a2:rgba(${rgb(a)},.08)}${CSS}</style></head><body><div class="bg"></div><main class="wrap">${body}<p class="foot">Made with <a href="https://${ROOT_DOMAIN}/">Vane</a></p></main></body></html>`;
}

/** a link as a brand reads it: host and path, no query or fragment (those can hold tokens) */
function linkLabel(raw: string): string {
  try {
    const u = new URL(raw);
    const t = (u.hostname.replace(/^www\./, '') + u.pathname).replace(/\/$/, '');
    return t.length > 60 ? `${t.slice(0, 57)}…` : t;
  } catch {
    return raw.slice(0, 60);
  }
}

export function renderKit(k: PublicKit): string {
  const { kit, stats, top } = k;
  const links = k.links ?? [];
  const s: string[] = [];
  if (stats.followers !== undefined) s.push(`<div class="stat"><b>${num(stats.followers)}</b><span>followers</span></div>`);
  if (stats.reach !== undefined) s.push(`<div class="stat"><b>${num(stats.reach)}</b><span>views in ${k.days} days</span></div>`);
  if (stats.engagement !== undefined && stats.engagement !== null) s.push(`<div class="stat"><b>${stats.engagement}%</b><span>engagement</span></div>`);
  if (stats.posts !== undefined) s.push(`<div class="stat"><b>${num(stats.posts)}</b><span>posts in ${k.days} days</span></div>`);
  const body = `
<section class="card hero"><div class="cover"></div><div class="hb"><div class="who"><span class="ava">${esc((kit.title || '?').trim().charAt(0).toUpperCase())}</span>${kit.email ? `<a class="cta" href="mailto:${esc(encodeURIComponent(kit.email).replace(/%40/g, '@'))}">Work with me</a>` : ''}</div><h1>${esc(kit.title)}</h1>${kit.tagline ? `<p class="sub">${esc(kit.tagline)}</p>` : ''}<div class="chips">${(kit.niche || '').split(/[,·]/).map((x) => x.trim()).filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}${(stats.channels ?? []).map((c) => `<span><i class="dot"></i>${esc(net(c.type))} · ${num(c.followers)}</span>`).join('')}</div>${kit.bio ? `<p class="bio">${esc(kit.bio)}</p>` : ''}</div></section>
${s.length ? `<section class="card"><h2>Audience</h2><div class="stats">${s.join('')}</div></section>` : ''}
${kit.rates.length ? `<section class="card"><h2>Packages</h2><div class="packs">${kit.rates.map((r) => `<div class="pack"><b>${esc(r.label)}</b>${r.note ? `<small>${esc(r.note)}</small>` : ''}<span class="p">${esc(r.price || 'Ask me')}</span></div>`).join('')}</div></section>` : ''}
${links.length ? `<section class="card"><h2>Links people open</h2>${links.map((l) => `<div class="rate"><div><b>${esc(linkLabel(l.url))}</b></div><span class="p">${num(l.clicks)} clicks</span></div>`).join('')}<p style="margin:10px 0 0;color:#64748b;font-size:.85rem">Clicks on links in my posts, last ${k.days} days.</p></section>` : ''}
${top.length ? `<section class="card"><h2>Posts that worked</h2>${top.map((p) => `<div class="post"><p>${esc(p.text.length > 220 ? `${p.text.slice(0, 217)}…` : p.text)}</p><small>${esc(net(p.network))} · ${num(p.views)} views · ${num(p.reactions)} reactions</small></div>`).join('')}</section>` : ''}`;
  return shell(`${kit.title} · Media kit`, kit.accent, body, kit.tagline || kit.bio);
}

const STAGE_LABEL: Record<string, string> = { lead: 'Introduced', negotiating: 'In talks', agreed: 'Agreed', producing: 'In production', published: 'Published', paid: 'Completed', lost: 'Closed' };
export function renderDeal(d: BrandView): string {
  const idx = Math.max(0, STAGES.indexOf(d.stage)), steps = ['lead', 'negotiating', 'agreed', 'producing', 'published', 'paid'];
  const done = d.items.filter((x) => x.done).length;
  const body = `
<section class="card"><span class="tag">${esc(STAGE_LABEL[d.stage] ?? d.stage)}</span><h1>${esc(d.title || d.brand)}</h1><p class="sub">${esc(d.brand)}${d.by ? ` × ${esc(d.by)}` : ''}${d.dueAt ? ` · due ${esc(new Date(d.dueAt * 1000).toISOString().slice(0, 10))}` : ''}</p>
${d.stage !== 'lost' ? `<div class="steps" aria-hidden="true">${steps.map((_, i) => `<i class="${i <= idx ? 'on' : ''}"></i>`).join('')}</div>` : ''}</section>
${d.items.length ? `<section class="card"><h2>Deliverables · ${done} of ${d.items.length} done</h2>${d.items.map((x) => `<div class="li"><span class="ck${x.done ? ' on' : ''}"></span><div><div>${esc(x.text)}</div>${x.result ? `<small style="color:#64748b">${esc(net(x.result.network))} · ${num(x.result.views)} views · ${num(x.result.reactions)} reactions</small>` : ''}</div></div>`).join('')}</section>` : ''}`;
  return shell(`${d.title || d.brand} · status`, '#6366f1', body);
}

const notFound = (): Response => new Response('<!DOCTYPE html><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title><body style="margin:0;display:grid;min-height:100vh;place-items:center;font:16px system-ui;color:#475569;background:#f6f7fb"><p>This page does not exist.</p></body>', { status: 404, headers: { ...HEADERS, 'Cache-Control': 'no-store' } });

/** /kit/<slug> and /deal/<token>: a guess is throttled per address (a hundred a minute is plenty for people and bots alike). */
export async function creatorPage(env: Env, request: Request, kind: 'kit' | 'deal', key: string): Promise<Response> {
  const bucket = `creatorpage:${clientIp(request)}`;
  if ((await retryAfter(env, bucket, 100).catch(() => 0)) > 0) return new Response('Too many requests', { status: 429, headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  await bump(env, bucket, 60).catch(() => undefined);
  try {
    if (kind === 'kit') {
      const slug = key.toLowerCase(), hit = KIT_CACHE.get(slug);
      if (hit && hit.until > Date.now()) { if (hit.uid) await noticeOnce(env, hit.uid, 'kit', 'Someone opened your media kit.'); return new Response(hit.html, { status: 200, headers: { ...HEADERS, 'Cache-Control': 'public, max-age=60' } }); }
      const k = await publicKit(env, slug);
      if (!k) { KIT_CACHE.delete(slug); return notFound(); }
      const html = renderKit(k);
      if (KIT_CACHE.size >= 200) KIT_CACHE.clear();
      const owner = await env.DB.prepare('SELECT user_id FROM creator_kits WHERE slug = ?1').bind(slug).first<{ user_id: string }>().catch(() => null);
      if (owner) await noticeOnce(env, owner.user_id, 'kit', 'Someone opened your media kit.');
      KIT_CACHE.set(slug, { html, uid: owner?.user_id ?? '', until: Date.now() + 60_000 });   // a minute: the page is public, the numbers need not be to the second
      return new Response(html, { status: 200, headers: { ...HEADERS, 'Cache-Control': 'public, max-age=60' } });
    }
    const d = await brandView(env, key);
    if (d) {
      const row = await env.DB.prepare('SELECT id, user_id, title, brand FROM creator_deals WHERE token = ?1').bind(key).first<{ id: string; user_id: string; title: string; brand: string }>().catch(() => null);
      if (row) await noticeOnce(env, row.user_id, 'deal:' + row.id, `${row.brand || 'A brand'} opened the report for "${(row.title || 'your deal').slice(0, 60)}".`);
    }
    return d ? new Response(renderDeal(d), { status: 200, headers: { ...HEADERS, 'Cache-Control': 'no-store' } }) : notFound();
  } catch (err) {
    console.error('creator page failed:', err instanceof Error ? err.message : 'unknown');
    return notFound();
  }
}
