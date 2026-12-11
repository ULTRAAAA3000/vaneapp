/* The frame shared by Workspace (Cowork / Pro Lab) and Creator: a product rail on the far left (every Vane product one click away,
   like Slack's or Linear's app rail) and a top bar over the page (where you are, search). Pages call VaneShell.mount(product) once
   and VaneShell.bar(crumbs) on every route. Nothing here talks to the server. */
(function () {
  'use strict';
  var ICON = {
    post: 'M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16v4zM13.5 6.5l4 4',
    workspace: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    creator: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.6 6.7 19.4l1.2-6L3.4 9.3l6-.7z',
    analytics: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    studio: 'M4 6h12v12H4zM16 10l5-3v10l-5-3',
    feed: 'M5 19a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
    help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
    create: 'M12 5v14M5 12h14', library: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5', snippets: 'M8 6L3 12l5 6M16 6l5 6-5 6', drafts: 'M6 3h9l4 4v14H6zM14 3v5h5',
    ai: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z', claude: 'M5 19l7-15 7 15M8 13h8',
    wordpress: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM4.5 8l5 13M9 8h6M13 8l4 11 3-9', automation: 'M13 3L4 14h7l-1 7 9-11h-7z', notion: 'M5 4h14v16H5zM9 8v8M9 8l6 8M15 8v8',
    obsidian: 'M12 2l7 5-2 12-5 3-5-3-2-12z', feeds: 'M5 19a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16', shortcuts: 'M4 7h16M4 12h10M4 17h6',
    agents: 'M5 7h14v10H5zM9 11h.01M15 11h.01M12 3v4M9 17v3M15 17v3',
    chat: 'M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.2A8 8 0 1 1 21 12z',
    inbox: 'M4 13l2.5-7.5A2 2 0 0 1 8.4 4h7.2a2 2 0 0 1 1.9 1.5L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 13h4l1.5 3h5L16 13h4',
    overview: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z', activity: 'M3 12h4l3-8 4 16 3-8h4', posts: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
    followers: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 11a3 3 0 1 0 0-6M22 21a6 6 0 0 0-5-6', insights: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5V16h8v-2.5A6 6 0 0 0 12 3z',
    compare: 'M8 4v16M16 4v16M4 8h4M16 16h4', times: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', formats: 'M4 4h16v16H4zM4 10h16M10 10v10', deep: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5M8 13l2-3 2 2 2-3',
    bot: 'M5 7h14v10H5zM9 11h.01M15 11h.01M12 3v4', plans: 'M3 7h18v12H3zM3 11h18M7 15h4',
    upload: 'M12 16V4M6 10l6-6 6 6M4 20h16', channels: 'M4 12a8 8 0 0 1 16 0M8 12a4 4 0 0 1 8 0M12 12h.01', aiwriter: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z',
    vlibrary: 'M4 5h16v14H4zM10 9l5 3-5 3z', publishing: 'M4 12h12M12 6l6 6-6 6', api: 'M8 6L3 12l5 6M16 6l5 6-5 6'
  };
  var svg = function (n) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON[n] + '"/></svg>'; };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var home = function () { return (window.Vane && Vane.siteHome) ? Vane.siteHome() : '/'; };
  var url = function (p) { return window.Vane && Vane.productUrl ? Vane.productUrl(p) : '/' + p; };
  var PRODUCTS = [['inbox', 'Inbox'], ['post', 'Vane Post'], ['studio', 'Studio'], ['workspace', 'Workspace'], ['analytics', 'Analytics'], ['chat', 'Chat'], ['creator', 'Creator'], ['feed', 'Feed']];
  var product = '';

  function mount(p, opts) {
    product = p;
    var rail = document.getElementById('wsRail');
    if (rail) {
      rail.innerHTML = '<a class="vr-logo" href="' + esc(home()) + '" aria-label="Vane home"><img src="/assets/logo.svg" alt="" width="31" height="30" /></a>' +
        '<nav class="vr-nav">' + PRODUCTS.map(function (x) {
          return '<a class="vr-item' + (x[0] === p ? ' on' : '') + '" href="' + esc(x[0] === p ? '#/' : url(x[0])) + '" aria-label="' + x[1] + '"' + (x[0] === p ? ' aria-current="page"' : '') + '>' + svg(x[0]) + '<span class="vr-tip">' + x[1] + '</span></a>';
        }).join('') + '</nav>' +
        '<a class="vr-item vr-help" href="' + esc(home()) + 'about" aria-label="Help">' + svg('help') + '<span class="vr-tip">Help</span></a>';
    }
    if (opts && opts.search) document.body.classList.add('vr-has-search');
    if (rail && !rail.vrWired) { rail.vrWired = true; wireRail(rail); }
  }

  // Switching product should feel instant: on hover the connection to that host is opened ahead of time, and a click answers at once
  // with a bar along the top while the next product loads (a fresh page per product: each lives on its own host).
  var warmed = {};
  function warm(href) {
    try {
      var o = new URL(href, location.href).origin;
      if (o === location.origin || warmed[o]) return;
      warmed[o] = 1;
      ['preconnect', 'dns-prefetch'].forEach(function (rel) { var l = document.createElement('link'); l.rel = rel; l.href = o; if (rel === 'preconnect') l.crossOrigin = 'use-credentials'; document.head.appendChild(l); });
    } catch (e) { /* a bad href: nothing to warm */ }
  }
  function wireRail(rail) {
    var onHover = function (e) { var a = e.target.closest && e.target.closest('a.vr-item'); if (a) warm(a.href); };
    rail.addEventListener('pointerover', onHover);
    rail.addEventListener('focusin', onHover);
    rail.addEventListener('touchstart', onHover, { passive: true });
    rail.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.vr-item');
      if (!a || a.classList.contains('on') || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      a.classList.add('going'); document.body.classList.add('vr-going');
    });
    // idle time: warm every product, so even the first click skips the handshakes
    var idle = window.requestIdleCallback || function (f) { return setTimeout(f, 1500); };
    idle(function () { [].forEach.call(rail.querySelectorAll('a.vr-item'), function (a) { warm(a.href); }); });
    window.addEventListener('pageshow', function () { document.body.classList.remove('vr-going'); [].forEach.call(rail.querySelectorAll('.going'), function (a) { a.classList.remove('going'); }); });
  }

  /** crumbs: [label, label…]; the last one is the page you are on */
  function bar(crumbs, me) {
    var el = document.getElementById('wsBar');
    if (!el) return;
    el.innerHTML = '<div class="vb-crumbs">' + crumbs.map(function (c, i) { return (i ? '<span class="vb-sep">/</span>' : '') + '<span class="' + (i === crumbs.length - 1 ? 'vb-here' : 'vb-up') + '">' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<div class="vb-right">' + (document.body.classList.contains('vr-has-search') ? '<button type="button" class="vb-search" data-search="1">' + svg('search') + '<span>Search</span><kbd>Ctrl K</kbd></button>' : '') +
      (me ? '<span class="vb-me" title="' + esc(me) + '">' + esc(me.charAt(0).toUpperCase()) + '</span>' : '') + '</div>';
  }

  /** Vane Post's dashboard: the rail, and "Vane Post / <tab>" in its own header, kept in step with the tab that is open */
  function post() {
    mount('post');
    var head = document.getElementById('vpCrumbs'), tabs = document.getElementById('dashTabs');
    if (!head) return;
    var sync = function () { var t = tabs && tabs.querySelector('.dtab[aria-current="page"]'); head.innerHTML = '<span class="vb-up">Vane Post</span><span class="vb-sep">/</span><span class="vb-here">' + esc(t ? t.textContent.trim() : 'Dashboard') + '</span>'; };
    sync();
    if (tabs) try { new MutationObserver(sync).observe(tabs, { subtree: true, attributes: true, attributeFilter: ['aria-current'] }); } catch (e) { /* the crumbs are decoration */ }
    window.addEventListener('hashchange', function () { setTimeout(sync, 0); });
    side(tabs);
  }

  // The dashboard's sections as a sidebar, like Workspace's: the horizontal tabs stay the source (modules switch them on and off,
  // library.js marks the open one); this list mirrors them and clicks through to them. Phones keep the tab row.
  var GROUPS = [['Write', ['create', 'drafts', 'snippets', 'library', 'ai']], ['Connect', ['claude', 'wordpress', 'automation', 'notion', 'obsidian', 'feeds', 'shortcuts']], ['Assistant', ['agents']]];
  function side(tabs) {
    if (!tabs) return;
    var aside = document.createElement('aside');
    aside.id = 'vpSide'; aside.className = 'vp-side'; aside.setAttribute('aria-label', 'Vane Post sections');
    document.body.appendChild(aside);
    var paint = function () {
      var cur = tabs.querySelector('.dtab[aria-current="page"]');
      document.body.classList.toggle('vp-sub', !!cur && cur.getAttribute('data-tab') !== 'create');   // a section other than Create is its own page: the overview steps aside
      var byTab = {};
      [].forEach.call(tabs.querySelectorAll('.dtab[data-tab]'), function (a) { byTab[a.getAttribute('data-tab')] = a; });
      var known = {}; GROUPS.forEach(function (g) { g[1].forEach(function (id) { known[id] = 1; }); });
      var extra = Object.keys(byTab).filter(function (id) { return !known[id]; });
      var groups = GROUPS.concat(extra.length ? [['More', extra]] : []);
      aside.innerHTML = '<div class="vs-head"><span class="vs-tile">P</span><span class="min-w-0"><b>Vane Post</b><small>Schedule and publish</small></span></div>' +
        groups.map(function (g) {
          var items = g[1].map(function (id) { var a = byTab[id]; return a && !a.hidden ? '<a class="vs-link" href="' + esc(a.getAttribute('href')) + '"' + (a.getAttribute('aria-current') === 'page' ? ' aria-current="page"' : '') + '>' + svg(ICON[id] ? id : 'create') + '<span>' + esc(a.textContent.trim()) + '</span></a>' : ''; }).join('');
          return items ? '<p class="vs-group">' + g[0] + '</p>' + items : '';
        }).join('');
    };
    paint();
    try { new MutationObserver(paint).observe(tabs, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'hidden'] }); } catch (e) { /* stays as first drawn */ }
    aside.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('.vs-link') : null;
      if (!a) return;
      setTimeout(function () { window.scrollTo({ top: 0, behavior: 'smooth' }); }, 30);   // every section starts at the top, like a page
    });
    document.body.classList.add('vp-has-side');
  }

  /** a sidebar from a list the page gives: [[group, [{ id, label, icon, current, go }]]], repainted whenever `watch` changes */
  function sideList(title, sub, tile, list, watch) {
    var aside = document.createElement('aside');
    aside.className = 'vp-side'; aside.setAttribute('aria-label', title + ' sections');
    document.body.appendChild(aside);
    var items = [];
    var paint = function () {
      items = [];
      aside.innerHTML = '<div class="vs-head"><span class="vs-tile">' + esc(tile) + '</span><span class="min-w-0"><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></span></div>' +
        list().map(function (g) {
          var html = g[1].map(function (x) { items.push(x); return '<a class="vs-link" href="#' + esc(x.id) + '" data-i="' + (items.length - 1) + '"' + (x.current ? ' aria-current="page"' : '') + '>' + svg(ICON[x.icon] ? x.icon : 'create') + '<span>' + esc(x.label) + '</span>' + (x.pro ? '<i class="vs-pro">Pro</i>' : '') + '</a>'; }).join('');
          return html ? '<p class="vs-group">' + esc(g[0]) + '</p>' + html : '';
        }).join('');
    };
    paint();
    if (watch) try { new MutationObserver(paint).observe(watch, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'class', 'hidden'] }); } catch (e) { /* drawn once */ }
    aside.addEventListener('click', function (e) { var a = e.target.closest ? e.target.closest('.vs-link') : null; if (!a) return; e.preventDefault(); var x = items[Number(a.getAttribute('data-i'))]; if (x && x.go) x.go(); });
    document.body.classList.add('vp-has-side');
    return paint;
  }

  function crumbs(product, label) { var h = document.getElementById('vpCrumbs'); if (h) h.innerHTML = '<span class="vb-up">' + esc(product) + '</span><span class="vb-sep">/</span><span class="vb-here">' + esc(label) + '</span>'; }

  // Vane Analytics: its tab row, mirrored as a sidebar
  function analytics() {
    mount('analytics');
    var tabs = document.getElementById('tabs');
    var read = function () { return [].map.call(tabs ? tabs.querySelectorAll('.an-tab') : [], function (a) { var id = (a.getAttribute('href') || '#').slice(1); var t = a.textContent.trim(), pro = /Pro$/.test(t) && t !== 'Free and Pro'; return { id: id, label: pro ? t.replace(/Pro$/, '') : t, pro: pro, icon: id, current: a.getAttribute('aria-selected') === 'true', go: function () { a.click(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }; }); };
    var cur = function () { var on = read().filter(function (x) { return x.current; })[0]; crumbs('Analytics', on ? on.label : 'Overview'); };
    sideList('Analytics', 'What your posts achieved', 'A', function () { cur(); var all = read(); return [['Results', all.filter(function (x) { return ['overview', 'activity', 'posts', 'followers'].indexOf(x.id) >= 0; })], ['Learn', all.filter(function (x) { return ['insights', 'compare', 'times', 'formats', 'deep'].indexOf(x.id) >= 0; })], ['More', all.filter(function (x) { return ['overview', 'activity', 'posts', 'followers', 'insights', 'compare', 'times', 'formats', 'deep'].indexOf(x.id) < 0; })]]; }, tabs);
    document.body.classList.add('vp-an-side');
  }

  // Vane Studio: one long page, so the sidebar jumps to its sections and marks the one in view
  function studio() {
    mount('studio');
    var SEC = [['uploaderTitle', 'Upload', 'upload'], ['aiTitle', 'AI writer', 'aiwriter'], ['channelsTitle', 'Channels', 'channels'], ['libTitle', 'Library', 'vlibrary'], ['pubTitle', 'Publishing', 'publishing'], ['apiTitle', 'API access', 'api']];
    var here = 'libTitle';
    var sec = function (id) { var h = document.getElementById(id); return h ? h.closest('section') : null; };
    var repaint = sideList('Vane Studio', 'Your video library', 'S', function () {
      var list = SEC.filter(function (x) { var el = sec(x[0]); return el && el.offsetParent !== null; }).map(function (x) { return { id: x[0], label: x[1], icon: x[2], current: x[0] === here, go: function () { var el = sec(x[0]); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }; });
      var cur = list.filter(function (x) { return x.current; })[0]; crumbs('Studio', cur ? cur.label : 'Videos');
      return [['Studio', list]];
    }, document.getElementById('app'));
    var spy = function () { var best = here, top = -1e9; SEC.forEach(function (x) { var el = sec(x[0]); if (!el || el.offsetParent === null) return; var t = el.getBoundingClientRect().top; if (t < 140 && t > top) { top = t; best = x[0]; } }); if (best !== here) { here = best; repaint(); } };
    window.addEventListener('scroll', function () { if (!spy.t) spy.t = requestAnimationFrame(function () { spy.t = 0; spy(); }); }, { passive: true });
  }

  window.VaneShell = { mount: mount, bar: bar, post: post, analytics: analytics, studio: studio };
  var start = function () { var k = document.body.getAttribute('data-shell') || 'post'; ({ post: post, analytics: analytics, studio: studio, chat: function () { mount('chat'); } })[k](); };
  if (document.body && document.body.classList.contains('vp-body')) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start(); }
})();
