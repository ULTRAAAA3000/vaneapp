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
    menu: 'M4 7h16M4 12h16M4 17h16', more: 'M5 12h.01M12 12h.01M19 12h.01', logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0', wallet: 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-3v3M17 13.5h.01',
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
        '<a class="vr-item vr-help" href="' + esc(home()) + 'about" aria-label="Help">' + svg('help') + '<span class="vr-tip">Help</span></a>' +
        '<button type="button" class="vr-me" data-account="1" aria-label="Your account" aria-haspopup="menu"><span>' + esc(initial(meName)) + '</span></button>';
    }
    loadMe();
    mobileChrome();
    if (opts && opts.search) document.body.classList.add('vr-has-search');
    if (rail && !rail.vrWired) { rail.vrWired = true; wireRail(rail); }
    headRight();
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
    var onHover = function (e) { var a = e.target.closest && e.target.closest('a.vr-item, a.v-tab'); if (a) warm(a.href); };
    rail.addEventListener('pointerover', onHover);
    rail.addEventListener('focusin', onHover);
    rail.addEventListener('touchstart', onHover, { passive: true });
    rail.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.vr-item, a.v-tab');
      if (!a || a.classList.contains('on') || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      a.classList.add('going'); document.body.classList.add('vr-going');
    });
    // idle time: warm every product, so even the first click skips the handshakes
    var idle = window.requestIdleCallback || function (f) { return setTimeout(f, 1500); };
    idle(function () { [].forEach.call(rail.querySelectorAll('a.vr-item, a.v-tab'), function (a) { warm(a.href); }); });
    window.addEventListener('pageshow', function () { document.body.classList.remove('vr-going'); [].forEach.call(rail.querySelectorAll('.going'), function (a) { a.classList.remove('going'); }); });
  }

  // ── your account: the avatar in the rail and in the top bar opens a small menu: your profile, account settings, sign out
  var meName = '', meEmail = '', meLoaded = false;
  function initial(v) { return v ? String(v).replace(/^@/, '').charAt(0).toUpperCase() : '·'; }
  function loadMe() {
    if (meLoaded || !window.Vane || !Vane.api) return;
    meLoaded = true;
    Vane.api('GET', '/api/auth/me', undefined, { noRedirect: true }).then(function (r) {
      if (!r.ok || !r.data || !r.data.user) return;
      var u = r.data.user; meEmail = u.email || ''; meName = u.name || u.handle || meEmail;
      [].forEach.call(document.querySelectorAll('[data-account]'), function (b) { var sp = b.querySelectorAll('span'); if (b.classList.contains('ws-me-btn')) { if (sp[1] && sp[1].textContent === 'Your account') sp[1].textContent = meName; if (sp[0] && sp[0].textContent === '·') sp[0].textContent = initial(meName); return; } (sp[0] || b).textContent = initial(meName); b.title = meName; });
    });
  }
  function closeMenu() { var m = document.getElementById('vAcct'); if (m) m.remove(); document.removeEventListener('keydown', escClose); }
  function escClose(e) { if (e.key === 'Escape') closeMenu(); }
  function openMenu(btn) {
    if (document.getElementById('vAcct')) { closeMenu(); return; }
    var m = document.createElement('div'); m.id = 'vAcct'; m.className = 'v-acct'; m.setAttribute('role', 'menu');
    m.innerHTML = '<div class="v-acct-head"><span class="v-acct-av">' + esc(initial(meName)) + '</span><span class="min-w-0"><b>' + esc(meName || 'Your account') + '</b>' + (meEmail && meEmail !== meName ? '<i>' + esc(meEmail) + '</i>' : '') + '</span></div>' +
      '<a role="menuitem" href="' + esc(home()) + 'profile"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0"/></svg>Your profile</a>' +
      '<a role="menuitem" href="' + esc(url('post')) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON.post + '"/></svg>Vane Post dashboard</a>' +
      '<a role="menuitem" href="' + esc(home()) + 'pricing"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON.plans + '"/></svg>Plans and billing</a>' +
      '<hr /><button type="button" role="menuitem" class="v-acct-out" data-signout="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg>Sign out</button>';
    document.body.appendChild(m);
    var r = btn.getBoundingClientRect(), inRail = !!btn.closest('#wsRail');
    if (inRail) { m.style.left = (r.right + 10) + 'px'; m.style.bottom = Math.max(8, window.innerHeight - r.bottom) + 'px'; }
    else { m.style.right = Math.max(8, window.innerWidth - r.right) + 'px'; m.style.top = (r.bottom + 8) + 'px'; }
    document.addEventListener('keydown', escClose);
    var first = m.querySelector('a'); if (first) first.focus();
  }
  function signOut(b) {
    b.disabled = true; b.lastChild.textContent = 'Signing out…';
    var done = function () { location.assign(home()); };
    if (window.Vane && Vane.api) Vane.api('POST', '/api/auth/logout', {}, { noRedirect: true }).then(done, done); else done();
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target : null; if (!t) return;
    if (t.closest('.v-burger, .v-title')) { e.preventDefault(); drawer(); return; }
    if (t.closest('[data-more]')) { e.preventDefault(); openSheet(); return; }
    if (t.closest('#vScrim')) { drawer(false); return; }
    var hereLink = t.closest('[data-here]');
    if (hereLink) { e.preventDefault(); closeSheet(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    var sh = t.closest('#vSheet');
    if (sh && (t === sh || t.closest('a, [data-signout]'))) { if (!t.closest('[data-signout]')) closeSheet(); }
    if (t.closest('.vp-side a, #wsSide a, #wsSide .ws-link')) setTimeout(function () { drawer(false); }, 0);
    var acct = t.closest('[data-account]');
    if (acct) { e.preventDefault(); if (phone()) openSheet(); else openMenu(acct); return; }
    var out = t.closest('[data-signout]');
    if (out) { e.preventDefault(); signOut(out); return; }
    if (!t.closest('#vAcct')) closeMenu();
  });

  // ── one search for every product (Ctrl K, "/", the Search button in the top bar): jump to any product or section, and find
  //    posts, drafts, snippets, Inbox, Workspace posts, ideas and tasks through /api/search on whatever host you are on
  // [product, address, name, words people may type]: the search finds functions and tabs first, so "wordpress" or "api" is one Enter away
  var JUMPS = [
    ['inbox', '', 'Inbox', 'replies mentions comments answer messages reply'],
    ['post', '#create', 'Vane Post · Create', 'write new post compose schedule publish editor channels connect'],
    ['post', '#drafts', 'Vane Post · Drafts', 'unfinished saved'], ['post', '#snippets', 'Vane Post · Snippets', 'templates saved text'],
    ['post', '#library', 'Vane Post · Library', 'files images pictures media uploads'], ['post', '#ai', 'Vane Post · AI', 'assistant generate write ai tools'],
    ['post', '#claude', 'Vane Post · Claude connector', 'claude mcp ai assistant connector'], ['post', '#wordpress', 'Vane Post · WordPress', 'wp plugin blog site wordpress'],
    ['post', '#automation', 'Vane Post · Make & Zapier', 'make zapier automation integromat webhook integrations'], ['post', '#notion', 'Vane Post · Notion', 'notion agent database'],
    ['post', '#obsidian', 'Vane Post · Obsidian', 'obsidian notes plugin vault'], ['post', '#feeds', 'Vane Post · Feeds', 'rss feed autopost'],
    ['post', '#shortcuts', 'Vane Post · Shortcuts', 'ios iphone shortcut siri'], ['post', '#agents', 'Vane Post · Agents', 'live log telegram bot agent'],
    ['post', '#api', 'Vane Post · API keys', 'api key token developer rest webhook'],
    ['studio', '', 'Studio', 'video uploads publishing youtube tiktok reels shorts'],
    ['workspace', '#/home', 'Workspace · Home', 'dashboard overview'], ['workspace', '#/posts', 'Workspace · Posts', 'board kanban pipeline'], ['workspace', '#/ideas', 'Workspace · Ideas', 'brainstorm'],
    ['workspace', '#/map', 'Workspace · Mind map', 'canvas board whiteboard'], ['workspace', '#/tasks', 'Workspace · Tasks', 'todo to-do'], ['workspace', '#/plan', 'Workspace · Plan', 'calendar schedule'],
    ['workspace', '#/clients', 'Workspace · Clients', 'brands customers agency'], ['workspace', '#/library', 'Workspace · Library', 'notes snippets'], ['workspace', '#/insights', 'Workspace · What works', 'insights learn'],
    ['workspace', '#/experiments', 'Workspace · Experiments', 'ab test lab'], ['workspace', '#/team', 'Workspace · Team', 'members invite people roles'],
    ['analytics', '#overview', 'Analytics · Overview', 'stats numbers'], ['analytics', '#activity', 'Analytics · Activity', 'published failed'], ['analytics', '#posts', 'Analytics · Posts', 'results likes reach views'],
    ['analytics', '#followers', 'Analytics · Followers', 'audience growth subscribers'], ['analytics', '#insights', 'Analytics · Insights', 'what works learn'],
    ['analytics', '#compare', 'Analytics · Compare', 'networks channels'], ['analytics', '#times', 'Analytics · Best times', 'when to post hours'],
    ['analytics', '#formats', 'Analytics · Formats', 'text image video length'], ['analytics', '#deep', 'Analytics · Deep dive', 'records momentum hashtags words links calendar'],
    ['analytics', '#bot', 'Analytics · Telegram bot', 'report digest'], ['analytics', '#plans', 'Analytics · Free and Pro', 'plans pricing upgrade'],
    ['chat', '', 'Chat', 'messages dm direct'], ['creator', '#/home', 'Creator · Home', 'overview week'], ['creator', '#/kit', 'Creator · Media kit', 'press brands page'],
    ['creator', '#/deals', 'Creator · Deals', 'sponsors pipeline invoices'], ['creator', '#/rates', 'Creator · Rates', 'prices rate card how much charge sponsor'], ['creator', '#/earnings', 'Creator · Earnings', 'income money paid revenue'], ['creator', '#/coach', 'Creator · Weekly Coach', 'plan week ai'],
    ['feed', '', 'Feed', 'posts of authors you follow timeline'],
    ['~profile', '', 'Your profile', 'account settings name avatar handle'], ['~pricing', '', 'Plans and billing', 'subscription upgrade pay balance invoice']
  ];
  var Q = { pane: null, sel: 0, shown: [], hits: [], q: '', timer: 0, seq: 0 };
  function hrefOf(prod, path) {
    if (prod.charAt(0) === '~') return home() + prod.slice(1);
    if (prod === product) return path || '#';
    return url(prod) + (path || '');
  }
  function norm(v) { return String(v || '').toLowerCase(); }
  function qList() {
    var q = norm(Q.q).trim(), words = q.split(/\s+/).filter(Boolean);
    // the name counts more than the extra words; names that start with what was typed come first
    var jumps = JUMPS.map(function (j) {
      var name = norm(j[2]), more = norm(j[3]), score = 0;
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (name.indexOf(w) === -1 && more.indexOf(w) === -1) return null;
        score += name.split(/[^a-z0-9]+/).some(function (x) { return x.indexOf(w) === 0; }) ? 3 : name.indexOf(w) !== -1 ? 2 : 1;
      }
      return { j: j, score: score };
    }).filter(Boolean).sort(function (a, b) { return b.score - a.score; })
      .slice(0, q ? 8 : 10).map(function (x) { var j = x.j; return { k: 'Go to', t: j[2], m: '', href: hrefOf(j[0], j[1]), icon: j[0].charAt(0) === '~' ? 'help' : j[0] }; });
    var found = Q.hits.map(function (h) { return { k: h.kind, t: h.title, m: h.sub, href: hrefOf(h.product, h.path), icon: h.product }; });
    Q.shown = jumps.concat(found);   // tabs and functions first; the person's own posts only after them
    if (Q.sel >= Q.shown.length) Q.sel = 0;
    var box = Q.pane.querySelector('.vq-list');
    var html = '', group = '';
    Q.shown.forEach(function (x, i) {
      var g = x.k === 'Go to' ? 'Go to' : 'Found';
      if (g !== group) { group = g; html += '<p class="vq-g">' + (g === 'Found' ? 'In your content' : 'Go to') + '</p>'; }
      html += '<a class="vq-r' + (i === Q.sel ? ' on' : '') + '" data-i="' + i + '" href="' + esc(x.href) + '"><span class="vq-ic">' + svg(ICON[x.icon] ? x.icon : 'search') + '</span><span class="vq-t"><b>' + esc(x.t || '(empty)') + '</b>' + (x.m ? '<i>' + esc(x.m) + '</i>' : '') + '</span>' + (x.k !== 'Go to' ? '<span class="vq-k">' + esc(x.k) + '</span>' : '') + '</a>';
    });
    if (!Q.shown.length) html = '<p class="vq-none">' + (Q.loading ? 'Searching…' : 'Nothing found for “' + esc(Q.q) + '”.') + '</p>';
    else if (Q.loading) html = '<p class="vq-g">Searching…</p>' + html;
    box.innerHTML = html;
  }
  function qFetch() {
    clearTimeout(Q.timer);
    var q = Q.q.trim();
    if (q.length < 2 || !window.Vane || !Vane.api) { Q.hits = []; Q.loading = false; qList(); return; }
    Q.loading = true; qList();
    var my = ++Q.seq;
    Q.timer = setTimeout(function () {
      Vane.api('GET', '/api/search?q=' + encodeURIComponent(q), undefined, { noRedirect: true }).then(function (r) {
        if (my !== Q.seq || !Q.pane) return;
        Q.loading = false; Q.hits = r.ok && r.data ? r.data.hits || [] : []; qList();
      }, function () { if (my === Q.seq && Q.pane) { Q.loading = false; Q.hits = []; qList(); } });
    }, 180);
  }
  function qClose() { if (Q.pane) { Q.pane.remove(); Q.pane = null; } }
  function qGo(i) {
    var x = Q.shown[i]; if (!x) return;
    qClose();
    if (x.href.charAt(0) === '#') { if (location.hash === x.href) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = x.href; }
    else location.assign(x.href);
  }
  function search() {
    if (Q.pane) return;
    closeMenu();
    Q.sel = 0; Q.q = ''; Q.hits = []; Q.loading = false;
    var p = document.createElement('div'); p.className = 'vq'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Search Vane');
    p.innerHTML = '<div class="vq-box"><label class="vq-in">' + svg('search') + '<input type="search" autocomplete="off" spellcheck="false" placeholder="Search every product: posts, drafts, Inbox, ideas, tasks… or jump to a page" aria-label="Search" /><kbd>Esc</kbd></label><div class="vq-list" role="listbox"></div><p class="vq-hint">↑ ↓ to move · Enter to open · searches Vane Post, Inbox and Workspace</p></div>';
    document.body.appendChild(p); Q.pane = p;
    var inp = p.querySelector('input');
    qList(); inp.focus();
    inp.addEventListener('input', function () { Q.q = inp.value; Q.sel = 0; qFetch(); });
    p.addEventListener('mousedown', function (e) { if (e.target === p) qClose(); });
    p.addEventListener('click', function (e) { var a = e.target.closest('[data-i]'); if (a) { e.preventDefault(); qGo(+a.getAttribute('data-i')); } });
    p.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); qClose(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (Q.shown.length) { Q.sel = (Q.sel + (e.key === 'ArrowDown' ? 1 : Q.shown.length - 1)) % Q.shown.length; qList(); var on = p.querySelector('.vq-r.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' }); } }
      else if (e.key === 'Enter') { e.preventDefault(); qGo(Q.sel); }
    });
  }
  document.addEventListener('keydown', function (e) {
    if (!product) return;
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '') || e.target.isContentEditable;
    if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopImmediatePropagation(); search(); }
    else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('dialog[open], #layer > *')) { e.preventDefault(); e.stopImmediatePropagation(); search(); }
  }, true);
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-search]'); if (b && product) { e.preventDefault(); e.stopImmediatePropagation(); var sd = document.getElementById('wsSide'); if (sd) sd.classList.remove('open'); var sc = document.getElementById('wsScrim'); if (sc) sc.classList.remove('open'); search(); } }, true);

  /** crumbs: [label, label…]; the last one is the page you are on */
  // ── phones (900px and under): the same frame in a phone's shape, the way Cloudflare's app does it. A top bar (menu, where you are,
  //    search, account), the products as a tab bar at the bottom (the others, your account and Sign out in a sheet that slides up),
  //    and the sections of the product as a drawer from the left. Wider screens hide all of it (ws-v2.css).
  var TAB_PRODUCTS = ['inbox', 'post', 'workspace', 'analytics'];
  var phone = function () { return !!(window.matchMedia && window.matchMedia('(max-width: 900px)').matches); };
  var nameOf = function (id) { var x = PRODUCTS.filter(function (y) { return y[0] === id; })[0]; return x ? x[1] : 'Vane'; };
  function sideEl() { return document.getElementById('wsSide') || document.querySelector('.vp-side'); }
  function setTitle() {
    var t = document.getElementById('vTitle'); if (!t) return;
    var src = document.querySelector('#wsBar .vb-crumbs') || document.getElementById('vpCrumbs');
    var up = src && src.querySelector('.vb-up'), here = src && src.querySelector('.vb-here');
    var main = here && here.textContent ? here.textContent : nameOf(product), sub = up && up.textContent && up.textContent !== main ? up.textContent : '';
    t.innerHTML = (sub ? '<small>' + esc(sub) + '</small>' : '') + '<b>' + esc(main) + '</b>';
  }
  function mobileChrome() {
    if (document.getElementById('vTop')) return;
    var b = document.body;
    b.classList.add('v-mobile');
    if (document.getElementById('wsSide')) b.classList.add('ws-has-side');
    var top = document.createElement('header'); top.id = 'vTop'; top.className = 'v-top';
    top.innerHTML = '<button type="button" class="v-ic v-burger" aria-label="Open the sections" aria-expanded="false">' + svg('menu') + '</button>' +
      '<button type="button" class="v-title" id="vTitle"></button>' +
      '<button type="button" class="v-ic" data-search="1" aria-label="Search">' + svg('search') + '</button>' +
      '<button type="button" class="v-me" data-account="1" aria-label="Your account" aria-haspopup="dialog"><span>' + esc(initial(meName)) + '</span></button>';
    b.appendChild(top);
    var bot = document.createElement('nav'); bot.id = 'vBottom'; bot.className = 'v-bottom'; bot.setAttribute('aria-label', 'Vane products');
    bot.innerHTML = TAB_PRODUCTS.map(function (id) {
      var here = id === product;
      return '<a class="v-tab' + (here ? ' on' : '') + '" href="' + esc(here ? '#/' : url(id)) + '"' + (here ? ' aria-current="page" data-here="1"' : '') + '>' + svg(id) + '<span>' + esc(nameOf(id).replace('Vane ', '')) + '</span></a>';
    }).join('') + '<button type="button" class="v-tab' + (TAB_PRODUCTS.indexOf(product) < 0 ? ' on' : '') + '" data-more="1" aria-haspopup="dialog">' + svg('more') + '<span>More</span></button>';
    b.appendChild(bot);
    var scrim = document.createElement('div'); scrim.id = 'vScrim'; scrim.className = 'v-scrim'; b.appendChild(scrim);
    wireRail(bot);
    setTitle();
    ['wsBar', 'vpCrumbs'].forEach(function (id) { var n = document.getElementById(id); if (n) try { new MutationObserver(setTitle).observe(n, { childList: true, subtree: true, characterData: true }); } catch (e) { /* the title stays as first drawn */ } });
  }
  function drawer(open) {
    var s2 = sideEl(); if (!s2) return;
    var o = open === undefined ? !s2.classList.contains('open') : open;
    s2.classList.toggle('open', o); document.body.classList.toggle('v-drawer', o);
    var bu = document.querySelector('.v-burger'); if (bu) bu.setAttribute('aria-expanded', String(o));
  }
  function closeSheet() { var m = document.getElementById('vSheet'); if (m) m.remove(); }
  function openSheet() {
    if (document.getElementById('vSheet')) return;
    drawer(false); closeMenu();
    var more = PRODUCTS.filter(function (x) { return TAB_PRODUCTS.indexOf(x[0]) < 0; });
    var bal = document.getElementById('balancePill'), balVal = document.getElementById('balanceVal');
    var row = function (href, icon, label, extra) { return '<a class="v-row" href="' + esc(href) + '">' + svg(icon) + '<span>' + label + '</span>' + (extra || '') + '</a>'; };
    var sh = document.createElement('div'); sh.id = 'vSheet'; sh.className = 'v-sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-label', 'More');
    sh.innerHTML = '<div class="v-sheet-box"><span class="v-grab" aria-hidden="true"></span>' +
      '<div class="v-acct-head"><span class="v-acct-av">' + esc(initial(meName)) + '</span><span class="min-w-0"><b>' + esc(meName || 'Your account') + '</b>' + (meEmail && meEmail !== meName ? '<i>' + esc(meEmail) + '</i>' : '') + '</span></div>' +
      '<div class="v-apps">' + more.map(function (x) { var here = x[0] === product; return '<a class="v-app' + (here ? ' on' : '') + '" href="' + esc(here ? '#/' : url(x[0])) + '"' + (here ? ' data-here="1"' : '') + '><span>' + svg(x[0]) + '</span>' + esc(x[1]) + '</a>'; }).join('') + '</div>' +
      '<div class="v-rows">' + (bal && !bal.hidden && balVal ? row(home() + 'topup', 'wallet', 'Balance', '<em>' + esc(balVal.textContent) + '</em>') : '') +
      row(home() + 'profile', 'user', 'Your profile') + row(home() + 'pricing', 'plans', 'Plans and billing') + row(home() + 'about', 'help', 'Help') +
      '<button type="button" class="v-row v-out" data-signout="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON.logout + '"/></svg>Sign out</button></div></div>';
    document.body.appendChild(sh);
  }
  window.addEventListener('hashchange', function () { drawer(false); closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { drawer(false); closeSheet(); } });

  function rightSearch() { return '<button type="button" class="vb-search" data-search="1">' + svg('search') + '<span>Search Vane</span><kbd>Ctrl K</kbd></button>'; }
  /** The pages with their own header (Vane Post, Studio, Analytics): the same search and account button go next to their crumbs. */
  function headRight() {
    var crumbs = document.getElementById('vpCrumbs');
    if (!crumbs || document.getElementById('vpRight')) return;
    var r = document.createElement('div'); r.id = 'vpRight'; r.className = 'vb-right vp-right';
    r.innerHTML = rightSearch() + '<button type="button" class="vb-me" data-account="1" aria-label="Your account" aria-haspopup="menu"><span>' + esc(initial(meName)) + '</span></button>';
    crumbs.parentNode.insertBefore(r, crumbs.nextSibling);
    document.body.classList.add('vp-unified');
  }
  function bar(crumbs, me) {
    var el = document.getElementById('wsBar');
    if (!el) return;
    el.innerHTML = '<div class="vb-crumbs">' + crumbs.map(function (c, i) { return (i ? '<span class="vb-sep">/</span>' : '') + '<span class="' + (i === crumbs.length - 1 ? 'vb-here' : 'vb-up') + '">' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<div class="vb-right">' + rightSearch() +
      '<button type="button" class="vb-me" data-account="1" aria-label="Your account" aria-haspopup="menu" title="' + esc(me || meName || 'Your account') + '">' + esc(initial(me || meName)) + '</button></div>';
    if (me && !meName) meName = me;
    loadMe();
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
