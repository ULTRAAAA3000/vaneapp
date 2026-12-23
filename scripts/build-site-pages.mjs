#!/usr/bin/env node
/**
 * Builds the marketing pages (Networks, Developers, Integrations, Security, Changelog, About, Partners, Partner: WYSB) from site/*.html
 * into public/ with one shared header and footer, and writes public/sitemap.xml.
 *
 *   npm run build:pages
 *
 * Edit the text in site/<name>.html (the first line is a <!--page {...}--> comment with the slug, title and description), run the
 * command, commit both site/ and public/. Pages are plain static HTML: nothing is built at deploy time.
 * To change the header, footer, navigation or the contact email, edit the SITE object below.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { NETWORK_PAGES } from './network-pages.mjs';
import { COMPARE_PAGES, VANE_WINS, CHECKED } from './compare-pages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The brand glyphs (scripts/net-icons.json: the one list the landing strip, the dashboard and these pages are checked against). */
const NET_ICONS = JSON.parse(readFileSync(join(root, 'scripts', 'net-icons.json'), 'utf8'));
/** The plans as /api/plans returns them (scripts/plans-snapshot.json), drawn into /pricing with the very function the page script uses. */
const PLANS = JSON.parse(readFileSync(join(root, 'scripts', 'plans-snapshot.json'), 'utf8'));
const planCard = (() => { const ctx = { module: { exports: {} }, Intl }; vm.runInNewContext(readFileSync(join(root, 'public', 'assets', 'plan-card.js'), 'utf8'), ctx); return ctx.module.exports; })();
const netIcon = (id, cls) => (NET_ICONS[id] ? `<svg viewBox="0 0 24 24" class="${cls}" fill="currentColor" aria-hidden="true"><path d="${NET_ICONS[id].d}"/></svg>` : '');
const SITE = {
  origin: 'https://vaneapp.dev',
  /** The public contact address. While it is empty the pages show a yellow [CONTACT EMAIL] mark. */
  email: 'info.vaneapp@gmail.com',
  nav: [
    ['Features', '/#features'],
    ['Networks', '/networks'],
    ['Developers', '/developers'],
    ['Integrations', '/integrations'],
    ['Pricing', '/pricing'],
    ['Authors', '/authors'],
    ['Partners', '/partners'],
  ],
  footer: [
    ['Product', [['Features', '/#features'], ['Networks', '/networks'], ['Pricing', '/pricing'], ['Compare', '/compare'], ['Affordable autoposter', '/autoposter'], ['FAQ', '/#faq'], ['Changelog', '/changelog']]],
    ['Developers', [['API', '/developers'], ['Integrations', '/integrations'], ['OpenAPI spec', '/api/v1/openapi.json'], ['Security', '/security']]],
    ['Company', [['About', '/about'], ['Authors', '/authors'], ['Partners', '/partners'], ['WYSB', '/partners/wysb'], ['Gladnod', '/partners/gladnod'], ['Contact', '/about#contact']]],
    ['Legal', [['Privacy', '/privacy'], ['Terms', '/terms'], ['Data deletion', '/data-deletion']]],
  ],
};
const PAGES_IN_SITEMAP = ['/', '/pricing', '/autoposter', '/networks', ...NETWORK_PAGES.map((n) => `/networks/${n.id}`), '/compare', ...COMPARE_PAGES.map((c) => `/compare/${c.id}`), '/developers', '/integrations', '/wordpress', '/security', '/claude', '/changelog', '/about', '/partners', '/partners/wysb', '/partners/gladnod', '/privacy', '/terms', '/data-deletion'];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The address is NOT written into the page: it is put together in the browser (assets/nav-auth.js) from two halves, so mail harvesters reading the HTML never see it. */
const [mailUser, mailHost] = SITE.email.split('@');
const emailHtml = SITE.email ? `<span data-mail-u="${mailUser}" data-mail-h="${mailHost}"><a href="/about#contact">the contact form</a></span>` : '<span class="todo">[CONTACT EMAIL]</span>';
const mailto = '/about#contact';   // every "Tell us" / "Get in touch" button opens the contact form

const OG_IMAGE = `${SITE.origin}/assets/og.png`;
const ldTag = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const ORGANIZATION = { '@type': 'Organization', '@id': `${SITE.origin}/#org`, name: 'Vane', alternateName: ['Vane Post', 'vaneapp.dev'], legalName: 'AKERR-SHY s.r.o.', identifier: '04346360', url: SITE.origin, logo: `${SITE.origin}/assets/logo.svg`, address: { '@type': 'PostalAddress', streetAddress: 'Solec 10', postalCode: '294 02', addressLocality: 'Kněžmost', addressCountry: 'CZ' } };

/** The footer of every page: four columns of links, the legal line and the status badge. One definition, used by layout() and by the home page (see syncHomeFooter). */
const LANG_SWITCH = `<div data-no-i18n role="group" aria-label="Language" class="mt-6 flex justify-center gap-2 text-xs"><button type="button" data-lang="en" aria-pressed="true" class="font-medium text-white/50 transition-colors hover:text-white">English</button><span class="text-white/25">·</span><button type="button" data-lang="uk" aria-pressed="false" class="font-medium text-white/50 transition-colors hover:text-white">Українська</button><span class="text-white/25">·</span><button type="button" data-lang="ru" aria-pressed="false" class="font-medium text-white/50 transition-colors hover:text-white">Русский</button></div>`;
const LANG_SCRIPT = `<script src="/assets/lang.js?v=0" data-dict="/assets/lang-ru.js?v=0" data-dict-uk="/assets/lang-uk.js?v=0" defer></script>`;

const footerHtml = (cols) => `<footer class="border-t border-white/5 px-5 py-12 sm:px-8">
      <div class="mx-auto max-w-6xl">
        <div class="grid grid-cols-2 gap-8 sm:grid-cols-4">${cols}</div>
        <div class="mt-10 flex flex-col items-center justify-between gap-3 border-t border-white/5 pt-6 text-xs text-white/35 sm:flex-row">
          <p>© <span id="year"></span> Vane · vaneapp.dev · Built with <a href="https://wysb.eu" target="_blank" rel="noopener" class="font-medium text-white/50 transition-colors hover:text-white">WYSB</a></p>
          <p><a href="/privacy" class="hover:text-white">Privacy</a> · <a href="/terms" class="hover:text-white">Terms</a></p>
        </div>
        ${LANG_SWITCH}
        <div class="mt-4 flex justify-center"><div data-status-badge></div></div>
      </div>
    </footer>`;

function layout({ slug, title, crumb, desc, body, crumbs = [], faq = [], ogTitle, extraLd = [] }) {
  const path = '/' + slug;
  const url = SITE.origin + path;
  const nav = SITE.nav.map(([label, href]) => {
    const current = href === path ? ' aria-current="page"' : '';
    return `<a href="${href}"${current} class="nav-link">${label}</a>`;
  }).join('');
  const cols = SITE.footer.map(([h, links]) =>
    `<div><p class="eyebrow">${h}</p><ul class="mt-3 space-y-2 text-sm">${links.map(([l, href]) => `<li><a href="${href}" class="text-white/55 transition-colors hover:text-white">${l}</a></li>`).join('')}</ul></div>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>${esc(title)} — Vane</title>
  <meta name="description" content="${esc(desc)}" />
  <meta name="robots" content="index, follow" />
  <meta name="theme-color" content="#070708" />
  <link rel="canonical" href="${url}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Vane" />
  <meta property="og:title" content="${esc(title)} — Vane" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${url}" />
  <meta property="og:image" content="${OG_IMAGE}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="Vane: publish everywhere, schedule anything" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)} — Vane" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${OG_IMAGE}" />
  ${ldTag({ '@context': 'https://schema.org', '@graph': [
    ORGANIZATION,
    { '@type': 'WebSite', '@id': `${SITE.origin}/#site`, url: SITE.origin, name: 'Vane', alternateName: 'Vane autoposter (vaneapp.dev)', publisher: { '@id': `${SITE.origin}/#org` } },
    { '@type': 'WebPage', '@id': `${url}#page`, url, name: `${title} — Vane`, description: desc, isPartOf: { '@id': `${SITE.origin}/#site` }, publisher: { '@id': `${SITE.origin}/#org` } },
    { '@type': 'BreadcrumbList', itemListElement: [{ name: 'Vane', item: SITE.origin + '/' }, ...crumbs.map(([n, h]) => ({ name: n, item: SITE.origin + h })), { name: crumb ?? title, item: url }].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item })) },
    ...(faq.length ? [{ '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }] : []),
    ...extraLd,
  ] })}
  <link rel="icon" href="/favicon.ico" sizes="32x32" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600;700&family=Silkscreen:wght@400;700&display=swap" onload="this.onload=null;this.rel='stylesheet'" />
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600;700&family=Silkscreen:wght@400;700&display=swap" /></noscript>
  <link rel="stylesheet" href="/assets/site.css?v=20261024a" />
  <link rel="stylesheet" href="/assets/vane.css?v=20261017" />
  <style>
    html { scroll-behavior: smooth; scroll-padding-top: 5rem; }
    body { font-family: 'Geist', -apple-system, BlinkMacSystemFont, sans-serif; -webkit-font-smoothing: antialiased; }
    .eyebrow { font-size: .72rem; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: rgba(255,255,255,.4); }
    .nav-link { border-radius: 9999px; padding: .375rem 1rem; font-size: .875rem; font-weight: 500; color: rgba(255,255,255,.75); transition: background-color .2s, color .2s; }
    .nav-link:hover { background: rgba(255,255,255,.1); color: #fff; }
    .nav-link[aria-current="page"] { background: rgba(255,255,255,.12); color: #fff; }
    .btn-grad { background: linear-gradient(to bottom, #2B2B2B, #101010); }
    .page h1 { font-size: clamp(2rem, 5vw, 3.4rem); font-weight: 600; line-height: 1.08; letter-spacing: -.02em; }
    .page h2 { font-size: clamp(1.4rem, 3vw, 2rem); font-weight: 600; line-height: 1.15; letter-spacing: -.015em; scroll-margin-top: 5rem; }
    .page h3 { font-size: 1.05rem; font-weight: 600; }
    .lead { max-width: 40rem; font-size: 1.05rem; line-height: 1.7; color: rgba(255,255,255,.62); }
    .page p, .page li { line-height: 1.7; }
    .copy { font-size: .93rem; color: rgba(255,255,255,.65); }
    .copy b, .copy strong { color: #fff; font-weight: 600; }
    .copy a, .link { color: #fff; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: rgba(255,255,255,.3); }
    .copy a:hover, .link:hover { text-decoration-color: #fff; }
    .copy code, code.i { font-size: .82rem; padding: .05rem .35rem; border-radius: 6px; background: rgba(255,255,255,.07); color: rgba(255,255,255,.88); }
    .card { border-radius: 1.5rem; padding: 1.5rem; }
    @media (min-width: 640px) { .card { padding: 1.75rem; } }
    .check li { position: relative; padding-left: 1.5rem; margin-top: .6rem; font-size: .92rem; color: rgba(255,255,255,.72); }
    .check li::before { content: '✓'; position: absolute; left: 0; color: #34d399; }
    .badge { display: inline-flex; align-items: center; gap: .35rem; border-radius: 9999px; padding: .15rem .6rem; font-size: .68rem; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; white-space: nowrap; }
    .badge-live { background: rgba(52,211,153,.14); color: #6ee7b7; }
    .badge-next { background: rgba(251,191,36,.14); color: #fcd34d; }
    .badge-soon { background: rgba(255,255,255,.1); color: rgba(255,255,255,.65); }
    .table-wrap { overflow-x: auto; border: 1px solid rgba(255,255,255,.08); border-radius: 1.25rem; }
    .tbl { width: 100%; min-width: 40rem; border-collapse: collapse; }
    .tbl th, .tbl td { padding: .8rem 1rem; text-align: left; vertical-align: top; font-size: .86rem; line-height: 1.6; border-bottom: 1px solid rgba(255,255,255,.06); color: rgba(255,255,255,.66); }
    .tbl th { font-size: .68rem; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: rgba(255,255,255,.4); background: rgba(255,255,255,.03); }
    .tbl tr:last-child td { border-bottom: 0; }
    .tbl td:first-child { color: #fff; font-weight: 500; white-space: nowrap; }
    pre.code { overflow-x: auto; padding: 1.15rem 1.25rem; font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; font-size: .8rem; line-height: 1.7; color: rgba(255,255,255,.82); }
    .cm { color: rgba(255,255,255,.35); } .st { color: #6ee7b7; } .kw { color: #7dd3fc; }
    .todo { background: rgba(251,191,36,.14); color: #fcd34d; border-radius: 6px; padding: 0 .35rem; }
    .reveal { opacity: 0; transform: translateY(14px); transition: opacity .6s ease, transform .6s ease; }
    .reveal.in { opacity: 1; transform: none; }
    @media (prefers-reduced-motion: reduce) { .reveal { opacity: 1; transform: none; transition: none; } html { scroll-behavior: auto; } }
    details.menu > summary { list-style: none; cursor: pointer; }
    details.menu > summary::-webkit-details-marker { display: none; }
  </style>
</head>

<body class="min-h-screen overflow-x-hidden bg-[#070708] text-white">
  <a href="#main" class="sr-only z-[100] rounded-full bg-white px-4 py-2 text-sm font-semibold text-black focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
  <div class="fixed inset-0 -z-0 bg-gradient-to-b from-white/[0.05] via-transparent to-transparent" aria-hidden="true"></div>
  <div class="relative z-10 flex min-h-screen flex-col">
    <header class="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070708]/70 backdrop-blur-xl">
     <div class="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-3 sm:px-8">
      <a href="/" class="flex items-center gap-2" aria-label="Vane home">
        <img src="/assets/logo.svg" alt="" width="31" height="30" />
        <span class="text-lg font-semibold">vane</span>
      </a>
      <div class="hidden items-center gap-3 md:flex">
        <nav class="flex items-center gap-1 rounded-full bg-white/10 px-1.5 py-1.5 backdrop-blur-lg" aria-label="Main">${nav}</nav>
        <a href="/login" data-auth-link class="btn-grad rounded-full px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90">Log in</a>
      </div>
      <details class="menu relative md:hidden">
        <summary class="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 backdrop-blur-lg" aria-label="Menu">
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
        </summary>
        <div class="absolute right-0 top-12 w-56 rounded-2xl border border-white/10 bg-black/90 p-2 shadow-2xl backdrop-blur-xl">
          ${SITE.nav.map(([label, href]) => `<a href="${href}" class="block rounded-xl px-4 py-3 text-sm font-medium text-white/80 hover:bg-white/10 hover:text-white">${label}</a>`).join('')}
          <a href="/login" data-auth-link class="btn-grad mt-1 block rounded-xl px-4 py-3 text-center text-sm font-medium text-white">Log in</a>
        </div>
      </details>
     </div>
    </header>

    <main id="main" class="page mx-auto w-full max-w-5xl flex-1 px-5 pb-24 pt-6 sm:px-8 sm:pt-10">
${body}
    </main>

    ${footerHtml(cols)}
  </div>
  ${LANG_SCRIPT}
  <script src="/assets/status.js?v=0" defer></script>
  <script>
    document.getElementById('year').textContent = new Date().getFullYear();
    (function () {
      var els = document.querySelectorAll('.reveal');
      if (!('IntersectionObserver' in window)) { els.forEach(function (e) { e.classList.add('in'); }); return; }
      var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { threshold: .08 });
      els.forEach(function (e) { io.observe(e); });
    })();
  </script>
  <script src="/assets/nav-auth.js?v=20261023a"></script>
  <!-- Gladnod cookie banner (gladnod.cc), public pages only -->
  <script src="https://cdn.gladnod.cc/s/g7wbm47eaz.js"></script>
</body>
</html>
`;
}

const dir = join(root, 'site');
const built = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith('.html')).sort()) {
  const src = readFileSync(join(dir, file), 'utf8');
  const m = /^<!--page (\{.*?\})-->\s*/s.exec(src);
  if (!m) throw new Error(`${file}: the first line must be <!--page {"slug":"…","title":"…","desc":"…"}-->`);
  const meta = JSON.parse(m[1]);
  const body = src.slice(m[0].length).replaceAll('{{EMAIL}}', emailHtml).replaceAll('{{MAILTO}}', mailto).replace(/\{\{ICON:(\w+)\}\}/g, (_, id) => netIcon(id, 'h-4 w-4 shrink-0 text-white/70'));
  const out = join(root, 'public', meta.slug + '.html');
  mkdirSync(dirname(out), { recursive: true });
  let pageBody = body, extraLd = [];
  if (pageBody.includes('{{PLANS_TABLE}}')) {
    // the plan table of /autoposter comes from the same snapshot as the cards on /pricing
    const rows = PLANS.filter((p) => p.kind === 'plan').map((p) => {
      const price = esc(planCard.fmt(p.priceCents, p.currency)) + (p.priceCents ? '<span class="text-white/50"> / month</span>' : '');
      return `<tr><td>${esc(p.name)}</td><td>${price}</td><td><ul class="check">${p.features.slice(0, 3).map((f) => `<li>${esc(f)}</li>`).join('')}</ul></td></tr>`;
    }).join('');
    pageBody = pageBody.replace('{{PLANS_TABLE}}', `<div class="table-wrap glass-d mt-5"><table class="tbl"><thead><tr><th>Plan</th><th>Price</th><th>Includes</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  }
  if (meta.slug === 'pricing') {
    // The plans and prices are in the HTML, not only drawn by JavaScript: a search engine or an AI assistant that does not run scripts reads them.
    const grid = /(<div id="pricingGrid"[^>]*>)[\s\S]*?(<\/div><\/section>)/;
    if (!grid.test(pageBody)) throw new Error('pricing: #pricingGrid not found');
    pageBody = pageBody.replace(grid, (_m, a, z) => a + PLANS.filter((p) => p.kind === 'plan').map((p) => planCard.card(p, 'month')).join('') + z);
    extraLd = [{ '@type': 'SoftwareApplication', name: 'Vane Post', alternateName: ['Vane', 'Vane autoposter'], url: SITE.origin, applicationCategory: 'BusinessApplication', operatingSystem: 'Web',
      offers: PLANS.filter((p) => p.kind === 'plan' && !p.comingSoon).map((p) => ({ '@type': 'Offer', name: p.name, price: (p.priceCents / 100).toFixed(2), priceCurrency: p.currency, url: `${SITE.origin}/pricing`, availability: 'https://schema.org/InStock' })) }];
  }
  writeFileSync(out, layout({ ...meta, body: pageBody, extraLd }));
  built.push('/' + meta.slug);
}

// One page per network (data in scripts/network-pages.mjs)
const BADGE = { live: ['badge-live', 'Live'], next: ['badge-next', 'Next'] };
for (const n of NETWORK_PAGES) {
  const [cls, label] = BADGE[n.status];
  const others = NETWORK_PAGES.filter((o) => o.id !== n.id);
  const body = `      <section class="reveal">
        <nav class="text-xs text-white/40" aria-label="Breadcrumb"><a href="/networks" class="hover:text-white">Networks</a> / ${esc(n.name)}</nav>
        <div class="mt-5 flex items-center gap-4">
          <span class="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/[0.07] text-white">${netIcon(n.id, 'h-7 w-7')}</span>
          <p class="eyebrow">${esc(n.product)} · <span class="badge ${cls}">${label}</span></p>
        </div>
        <h1 class="mt-3 max-w-3xl">${esc(n.h1)}</h1>
        <p class="lead mt-5">${esc(n.lead)}</p>
        <div class="mt-7 flex flex-wrap gap-3">
          <a href="/login?mode=register&amp;product=${n.product === 'Vane Studio' ? 'studio' : 'post'}" class="btn-grad rounded-full px-6 py-3 text-sm font-medium text-white hover:opacity-90">Start free</a>
          <a href="/pricing" class="rounded-full bg-white/10 px-6 py-3 text-sm font-medium text-white/85 hover:bg-white/15">See pricing</a>
        </div>
        ${n.status === 'next' ? '<p class="copy mt-5">This network is built and is switched on as soon as it approves Vane. Until then it shows as “Soon” in Channels and cannot be selected; the steps below are what you will do once it is open. The Channels screen always shows whether it is open for you.</p>' : ''}
      </section>

      <section class="reveal mt-14 grid gap-5 md:grid-cols-2">
        <div class="glass-d card"><h2>What Vane publishes</h2><ul class="check mt-3">${n.publishes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
        <div class="glass-d card"><h2>Limits and rules</h2><div class="table-wrap mt-4"><table class="tbl" style="min-width:0"><tbody>${n.limits.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table></div></div>
      </section>

      <section class="reveal mt-14">
        <h2>How to connect ${esc(n.name)}</h2>
        <ol class="copy mt-4 list-decimal space-y-2 pl-5">${n.connect.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
        <p class="copy mt-4">Tokens and keys are stored encrypted and you can disconnect at any time. <a href="/security">How we protect them</a>.</p>
      </section>

      <section class="reveal mt-14">
        <h2>Questions about ${esc(n.name)}</h2>
        <div class="mt-5 grid gap-4">${n.faq.map(([q, a]) => `<div class="glass-d card"><h3>${esc(q)}</h3><p class="copy mt-2">${esc(a)}</p></div>`).join('')}</div>
      </section>

      <section class="reveal mt-14">
        <h2>More networks</h2>
        <p class="copy mt-4">${others.map((o) => `<a href="/networks/${o.id}" class="mb-2 mr-5 inline-flex items-center gap-2">${netIcon(o.id, 'h-4 w-4 shrink-0 text-white/60')}${esc(o.name)}</a>`).join('')}<a href="/networks" class="inline-block">All networks</a></p>
      </section>`;
  const meta = { slug: `networks/${n.id}`, title: n.title ?? (n.product === 'Vane Studio' ? `${n.name} publishing` : `${n.name} scheduler`), crumb: `${n.name} ${n.product === 'Vane Studio' ? 'publishing' : 'scheduler'}`, desc: n.desc ?? `${n.lead} Flat pricing, no per-channel fees.`.slice(0, 300), body, crumbs: [['Networks', '/networks']], faq: n.faq };
  const out = join(root, 'public', meta.slug + '.html');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, layout(meta));
  built.push('/' + meta.slug);
}

// One page per competitor and an index (data in scripts/compare-pages.mjs). The Vane prices come from the plans snapshot, like /pricing.
{
  const money = (id) => { const p = PLANS.find((x) => x.id === id); return esc(planCard.fmt(p.priceCents, p.currency)); };
  const fill = (v) => JSON.parse(JSON.stringify(v).replaceAll('{PRO}', money('pro')).replaceAll('{API}', money('api')));
  const rows = (head, list) => `<div class="table-wrap glass-d mt-5"><table class="tbl"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${list.map((r) => `<tr>${r.map((c, i) => `<td${i === 1 ? ' class="text-white"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const pages = COMPARE_PAGES.map(fill);
  for (const c of pages) {
    const others = pages.filter((o) => o.id !== c.id);
    const body = `      <section class="reveal">
        <nav class="text-xs text-white/40" aria-label="Breadcrumb"><a href="/compare" class="hover:text-white">Compare</a> / Vane vs ${esc(c.name)}</nav>
        <p class="eyebrow mt-5">Compare · prices checked ${esc(CHECKED)}</p>
        <h1 class="mt-3 max-w-3xl">${esc(c.h1)}</h1>
        <p class="lead mt-5">${esc(c.lead)}</p>
        <div class="mt-7 flex flex-wrap gap-3">
          <a href="/login?mode=register&amp;product=post" class="btn-grad rounded-full px-6 py-3 text-sm font-medium text-white hover:opacity-90">Start free, no card</a>
          <a href="/pricing" class="rounded-full bg-white/10 px-6 py-3 text-sm font-medium text-white/85 hover:bg-white/15">See Vane pricing</a>
        </div>
      </section>

      <section class="reveal mt-14">
        <h2>Vane and ${esc(c.name)} at a glance</h2>
        ${rows(['', 'Vane', c.name], c.glance)}
      </section>

      <section class="reveal mt-14">
        <h2>What it costs</h2>
        <p class="copy mt-3 max-w-3xl">The same setup priced on both. Vane Pro is the Early Bird price you see on <a href="/pricing">the pricing page</a>, and it covers unlimited channels and workspaces.</p>
        ${rows(['Your setup', 'Vane Pro', c.name], c.costs)}
        <p class="copy mt-4 max-w-3xl">${esc(c.costNote)}</p>
      </section>

      <section class="reveal mt-14">
        <h2>Why choose Vane over ${esc(c.name)}</h2>
        <div class="mt-5 grid gap-5 md:grid-cols-2">${VANE_WINS.map(([t, d]) => `<div class="glass-d card"><h3>${esc(t)}</h3><p class="copy mt-2">${esc(d)}</p></div>`).join('')}</div>
      </section>

      <section class="reveal mt-14">
        <h2>Where ${esc(c.name)} is the better choice</h2>
        <p class="copy mt-3 max-w-3xl">Vane is not for everyone yet, and it is better to know that before you choose.</p>
        <div class="glass-d card mt-5"><ul class="copy list-disc space-y-2 pl-5">${c.better.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
      </section>

      <section class="reveal mt-14">
        <h2>Questions about Vane and ${esc(c.name)}</h2>
        <div class="mt-5 grid gap-4">${c.faq.map(([q, a]) => `<div class="glass-d card"><h3>${esc(q)}</h3><p class="copy mt-2">${esc(a)}</p></div>`).join('')}</div>
      </section>

      <section class="reveal mt-14">
        <p class="copy max-w-3xl">${esc(c.name)} prices and plans are taken from <a href="${esc(c.url)}" target="_blank" rel="noopener nofollow">its public pricing page</a>, read in ${esc(CHECKED)}. Plans change, so check the page before you decide. ${esc(c.name)} is a trademark of its owner; Vane is not affiliated with it.</p>
        <h2 class="mt-10">More comparisons</h2>
        <p class="copy mt-4">${others.map((o) => `<a href="/compare/${o.id}" class="mb-2 mr-5 inline-block">Vane vs ${esc(o.name)}</a>`).join('')}<a href="/compare" class="inline-block">All comparisons →</a></p>
      </section>`;
    // The title and the description say "<tool> alternative": it is what people type, and the page used to say only "Vane vs <tool>".
    const meta = { slug: `compare/${c.id}`, title: `${c.name} alternative: Vane vs ${c.name} compared`, crumb: `Vane vs ${c.name}`, desc: `${c.summary} A ${c.name} alternative, compared line by line: price, networks and limits.`.slice(0, 300), body, crumbs: [['Compare', '/compare']], faq: c.faq };
    const out = join(root, 'public', meta.slug + '.html');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, layout(meta));
    built.push('/' + meta.slug);
  }
  const index = `      <section class="reveal">
        <p class="eyebrow">Compare · prices checked ${esc(CHECKED)}</p>
        <h1 class="mt-3 max-w-3xl">Social scheduler alternatives: Vane against the others</h1>
        <p class="lead mt-5">Most schedulers charge for every channel, account, brand or seat you add. Vane charges one flat price. Pick the tool you use today and see the two side by side.</p>
        <div class="mt-7 flex flex-wrap gap-3">
          <a href="/login?mode=register&amp;product=post" class="btn-grad rounded-full px-6 py-3 text-sm font-medium text-white hover:opacity-90">Start free, no card</a>
          <a href="/pricing" class="rounded-full bg-white/10 px-6 py-3 text-sm font-medium text-white/85 hover:bg-white/15">See Vane pricing</a>
        </div>
      </section>

      <section class="reveal mt-14">
        <h2>How they charge, next to Vane</h2>
        ${rows(['Tool', 'How the price grows', 'Entry paid plan'], [['Vane', 'It does not: one flat price, unlimited channels and workspaces', `${money('pro')} a month (Pro)`], ...pages.map((c) => [c.name, c.model, c.entry])])}
      </section>

      <section class="reveal mt-14">
        <h2>One comparison per tool</h2>
        <div class="mt-5 grid gap-5 md:grid-cols-2">${pages.map((c) => `<a href="/compare/${c.id}" class="glass-d card block transition-colors hover:bg-white/[0.06]"><h3>Vane vs ${esc(c.name)}</h3><p class="copy mt-2">${esc(c.summary)}</p></a>`).join('')}</div>
      </section>

      <section class="reveal mt-14">
        <p class="copy max-w-3xl">Competitor prices come from each tool’s public pricing page, read in ${esc(CHECKED)}, and they change: each page links to its source. Every page also says where the other tool is the better choice.</p>
      </section>`;
  const names = pages.map((c) => c.name);
  const meta = { slug: 'compare', title: 'Social media scheduler alternatives: Vane compared', desc: `Looking for a ${names.slice(0, -1).join(', ')} or ${names[names.length - 1]} alternative? Vane against each one: how it charges, what it costs at your size and where each is the better choice.`.slice(0, 300), body: index, crumbs: [] };
  mkdirSync(join(root, 'public'), { recursive: true });
  writeFileSync(join(root, 'public', 'compare.html'), layout(meta));
  built.push('/compare');
}

// ───────────── the hand-written pages: the landing page and the legal pages get the same social and structured-data tags ─────────────
const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
function injectSeo(file, { path, title, desc, canonical, extra = [] }) {
  const f = join(root, 'public', file);
  let html = readFileSync(f, 'utf8');
  const url = SITE.origin + path;
  const graph = [ORGANIZATION, { '@type': 'WebSite', '@id': `${SITE.origin}/#site`, url: SITE.origin, name: 'Vane', alternateName: 'Vane autoposter (vaneapp.dev)', publisher: { '@id': `${SITE.origin}/#org` } },
    { '@type': 'WebPage', '@id': `${url}#page`, url, name: title, description: desc, isPartOf: { '@id': `${SITE.origin}/#site` } }, ...extra];
  if (path !== '/') graph.push({ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Vane', item: SITE.origin + '/' }, { '@type': 'ListItem', position: 2, name: title, item: url }] });
  const block = `<!-- seo:start (generated by scripts/build-site-pages.mjs) -->
  ${canonical ? `<link rel="canonical" href="${url}" />\n  ` : ''}<meta property="og:site_name" content="Vane" />
  <meta property="og:image" content="${OG_IMAGE}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="Vane: publish everywhere, schedule anything" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${OG_IMAGE}" />
  ${ldTag({ '@context': 'https://schema.org', '@graph': graph })}
  <!-- seo:end -->`;
  if (html.includes('<!-- seo:start')) html = html.replace(/<!-- seo:start[\s\S]*?<!-- seo:end -->/, () => block);
  else html = html.replace('</head>', () => `  ${block}\n</head>`);
  writeFileSync(f, html);
}
/** The home page is written by hand, but its footer is not: it is replaced by the shared one (same columns as every other page). */
{
  const f = join(root, 'public', 'index.html');
  const cols = SITE.footer.map(([h, links]) =>
    `<div><p class="eyebrow">${h}</p><ul class="mt-3 space-y-2 text-sm">${links.map(([l, href]) => `<li><a href="${href}" class="text-white/55 transition-colors hover:text-white">${l}</a></li>`).join('')}</ul></div>`).join('');
  const block = `<!-- footer:start (generated by scripts/build-site-pages.mjs from SITE.footer) -->\n    ${footerHtml(cols)}\n    <!-- footer:end -->`;
  let html = readFileSync(f, 'utf8');
  html = /<!-- footer:start/.test(html)
    ? html.replace(/<!-- footer:start[\s\S]*?<!-- footer:end -->/, () => block)
    : html.replace(/<footer[\s\S]*?<\/footer>/, () => block);
  html = /<script src="\/assets\/lang\.js[^>]*><\/script>/.test(html)
    ? html.replace(/<script src="\/assets\/lang\.js[^>]*><\/script>/, () => LANG_SCRIPT)
    : html.replace(/(\s*)(<script src="\/assets\/status\.js)/, (m, sp, tag) => `${sp}${LANG_SCRIPT}${sp}${tag}`);
  writeFileSync(f, html);
}
{
  const idx = readFileSync(join(root, 'public', 'index.html'), 'utf8');
  const faq = [...idx.matchAll(/<summary[^>]*>([\s\S]*?)<span class="faq-plus[\s\S]*?<\/summary>\s*<(?:p|div)[^>]*>([\s\S]*?)<\/(?:p|div)>\s*<\/details>/g)].map((m) => [strip(m[1]), strip(m[2])]).filter(([q, a]) => q && a);
  const titleIdx = 'Vane — Affordable autoposter & social media scheduler';
  const descIdx = 'Affordable autoposter: schedule once, publish to Telegram, LinkedIn, Threads, Bluesky, Mastodon, Discord and more. Flat price, unlimited channels, REST API. Start free.';
  injectSeo('index.html', { path: '/', title: titleIdx, desc: descIdx, canonical: true, extra: [
    { '@type': 'SoftwareApplication', '@id': `${SITE.origin}/#post`, name: 'Vane Post', alternateName: ['Vane autoposter', 'Vane social media scheduler'], url: SITE.origin, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', description: 'Social media scheduler: write once, publish to many networks at the time you choose, with built-in AI and a REST API.', offers: { '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: '0', highPrice: '11.99' }, publisher: { '@id': `${SITE.origin}/#org` } },
    { '@type': 'SoftwareApplication', '@id': `${SITE.origin}/#studio`, name: 'Vane Studio', url: SITE.origin, applicationCategory: 'MultimediaApplication', operatingSystem: 'Web', description: 'Video library and publisher: upload a video once and publish it to the video networks you connect.', publisher: { '@id': `${SITE.origin}/#org` } },
    ...(faq.length ? [{ '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }] : []),
  ] });
  let html = readFileSync(join(root, 'public', 'index.html'), 'utf8');
  html = html.replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => a + esc(descIdx) + b).replace(/(<meta property="og:description" content=")[^"]*(")/, (_, a, b) => a + esc(descIdx) + b);
  writeFileSync(join(root, 'public', 'index.html'), html);
  console.log(`index.html: ${faq.length} FAQ entries in structured data`);
}
for (const [file, path, title, desc] of [['privacy.html', '/privacy', 'Privacy Policy — Vane', 'How Vane handles your data.'], ['terms.html', '/terms', 'Terms of Service — Vane', 'The terms that apply when you use Vane.'], ['data-deletion.html', '/data-deletion', 'Data deletion — Vane', 'How to delete your Vane data.']]) {
  const h = readFileSync(join(root, 'public', file), 'utf8');
  const d = /<meta name="description" content="([^"]*)"/.exec(h)?.[1] ?? desc;
  injectSeo(file, { path, title, desc: d.replace(/&quot;/g, '"'), canonical: false });
  let t = readFileSync(join(root, 'public', file), 'utf8');
  if (!t.includes('property="og:title"')) t = t.replace('<!-- seo:start', `<meta property="og:type" content="website" />\n  <meta property="og:title" content="${esc(title)}" />\n  <meta property="og:description" content="${esc(d.replace(/&quot;/g, '"'))}" />\n  <meta property="og:url" content="${SITE.origin}${path}" />\n  <!-- seo:start`);
  writeFileSync(join(root, 'public', file), t);
}

const missing = built.filter((p) => !PAGES_IN_SITEMAP.includes(p));
if (missing.length) throw new Error('Add to PAGES_IN_SITEMAP: ' + missing.join(', '));
const today = new Date().toISOString().slice(0, 10);
writeFileSync(join(root, 'public', 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES_IN_SITEMAP.map((p) => `  <url><loc>${SITE.origin}${p === '/' ? '/' : p}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`);
console.log(`built ${built.length} pages: ${built.join(' ')}\nwrote public/sitemap.xml`);
