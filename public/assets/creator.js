(function () {
  'use strict';
  // Creator: core. State, helpers, the shell (sidebar, header), the router, drawers and modals, and the screens before the app (sign in, not available).
  // It reuses the look of the Cowork workspace (workspace.css); sections register themselves with CR.register({ id, label, icon, order, render }).
  var CR = window.CR = { S: { stats: null, kit: null, deals: null, due: [], channels: [], ready: false }, sections: [] };
  var $ = function (id) { return document.getElementById(id); };
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  var esc = CR.esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); };
  CR.api = function (m, p, b) { return Vane.api(m, p, b, { noRedirect: true }); };
  CR.toast = function (t, bad) { if (window.Vane && Vane.toast) Vane.toast(bad ? 'err' : 'ok', t); };
  CR.origin = /(^|\.)vaneapp\.dev$/i.test(location.hostname) ? 'https://vaneapp.dev' : location.origin;   // the public pages live on the main site

  var P = {
    home: 'M3 11l9-8 9 8M5 10v10h14V10', kit: 'M4 4h16v16H4zM12 9a2 2 0 100 .01M8 17c.6-2 2-3 4-3s3.4 1 4 3', deals: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
    coach: 'M3 17l5-5 4 4 8-9M15 7h5v5', plus: 'M12 5v14M5 12h14', check: 'M5 12l5 5 9-10', ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
    spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
    link: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    copy: 'M8 8h12v12H8zM4 16V4h12', posts: 'M4 5h16v4H4zM4 12h7v7H4zM14 12h6v7h-6z', analytics: 'M4 20V10M10 20V4M16 20v-8M22 20H2', clock: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z', up: 'M7 14l5-5 5 5', down: 'M7 10l5 5 5-5'
  };
  CR.icon = function (n, cls) { return '<svg viewBox="0 0 24 24" class="' + (cls || '') + '" aria-hidden="true"><path d="' + (P[n] || P.spark) + '"/></svg>'; };
  CR.emptyState = function (icon, title, text, action) { return '<div class="ws-empty">' + CR.icon(icon) + '<b>' + esc(title) + '</b><p class="mx-auto max-w-sm text-sm">' + esc(text) + '</p>' + (action || '') + '</div>'; };

  CR.num = function (n) { n = Number(n) || 0; if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M'; if (n >= 1e4) return Math.round(n / 1e3) + 'K'; if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K'; return String(n); };
  CR.money = function (cents, cur) { var v = (Number(cents) || 0) / 100; try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD', maximumFractionDigits: v % 1 ? 2 : 0 }).format(v); } catch (e) { return (cur || '') + ' ' + v; } };
  CR.date = function (sec) { return sec ? new Date(sec * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };
  CR.dateInput = function (sec) { if (!sec) return ''; var d = new Date(sec * 1000), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  CR.inputDate = function (v) { if (!v) return null; var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); if (!m) return null; return Math.floor(new Date(+m[1], +m[2] - 1, +m[3], 12).getTime() / 1000); };
  CR.countUp = function (root) {
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    [].forEach.call(root.querySelectorAll('[data-count]'), function (n) {
      var to = Number(n.getAttribute('data-count')) || 0, fmt = n.getAttribute('data-fmt');
      var show = function (v) { n.textContent = fmt === 'num' ? CR.num(v) : String(v); };
      if (reduce || to === 0) { show(to); return; }
      var t0 = performance.now();
      (function tick(t) { var k = Math.min(1, (t - t0) / 700); show(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(tick); })(t0);
    });
  };
  CR.copy = function (text) {
    var done = function () { CR.toast('Copied.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { CR.toast('Could not copy.', true); }); else CR.toast('Could not copy.', true);
  };

  // ── drawers and modals (focus is kept inside, Escape closes)
  var layer = $('layer'), lastFocus = null;
  function close() { layer.innerHTML = ''; document.body.style.overflow = ''; if (lastFocus && lastFocus.focus) lastFocus.focus(); if (CR.onClose) { var f = CR.onClose; CR.onClose = null; f(); } }
  CR.close = close;
  function open(kind, html, onClose) {
    lastFocus = document.activeElement;
    layer.innerHTML = '<div class="ws-drawer-wrap open" role="dialog" aria-modal="true"><div class="scrim" data-close="1"></div><div class="' + (kind === 'drawer' ? 'ws-drawer' : 'ws-modal') + '" id="cr-pane">' + html + '</div></div>';
    document.body.style.overflow = 'hidden'; CR.onClose = onClose || null;
    var pane = $('cr-pane'), f = pane.querySelector('[autofocus],textarea,input,select,button'); if (f) f.focus();
    return pane;
  }
  CR.drawer = function (html, onClose) { return open('drawer', html, onClose); };
  CR.modal = function (html, onClose) { return open('modal', html, onClose); };
  CR.confirm = function (title, text, okLabel) {
    return new Promise(function (resolve) {
      var pane = CR.modal('<h3 class="text-lg font-semibold">' + esc(title) + '</h3><p class="mt-2 text-sm text-white/60">' + esc(text) + '</p><div class="mt-5 flex justify-end gap-2"><button class="btn btn-ghost btn-sm" data-no="1">Cancel</button><button class="btn btn-white btn-sm" data-yes="1" autofocus>' + esc(okLabel || 'Confirm') + '</button></div>');
      CR.onClose = function () { resolve(false); };
      pane.addEventListener('click', function (e) { if (e.target.closest('[data-yes]')) { CR.onClose = null; close(); resolve(true); } else if (e.target.closest('[data-no]')) close(); });
    });
  };
  layer.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && layer.firstChild) close(); });

  // ── sections and router
  CR.register = function (def) { CR.sections.push(def); CR.sections.sort(function (a, b) { return a.order - b.order; }); };
  var current = null;
  function route() {
    var h = (location.hash || '').replace(/^#\/?/, ''), parts = h.split('/'), id = parts[0] || 'home';
    var sec = CR.sections.filter(function (s) { return s.id === id; })[0] || CR.sections[0];
    if (!sec) return;
    current = sec.id; drawSide(); $('crTopTitle').textContent = sec.label;
    if (window.VaneShell) { VaneShell.mount('creator'); VaneShell.bar(['Creator', sec.label], CR.S.name || ''); }
    var old = $('view'), view = document.createElement('div');
    view.id = 'view'; view.className = 'ws-view'; old.parentNode.replaceChild(view, old);
    close();
    sec.render(view, parts.slice(1));
    if (sec.id !== 'home') {
      var tile = function () { var h1 = view.querySelector('.ws-h1'); if (h1 && !h1.querySelector('.ws-h1ico')) h1.insertAdjacentHTML('afterbegin', '<span class="ws-h1ico">' + CR.icon(sec.icon) + '</span>'); };
      tile(); try { new MutationObserver(tile).observe(view, { childList: true, subtree: true }); } catch (e) { /* decoration only */ }
    }
    $('wsSide').classList.remove('open'); $('wsScrim').classList.remove('open'); $('wsMenu').setAttribute('aria-expanded', 'false');
    window.scrollTo(0, 0);
  }
  CR.go = function (id, sub) { var t = '#/' + id + (sub ? '/' + sub : ''); if (location.hash === t) route(); else location.hash = t; };
  function drawSide() {
    var S = CR.S, side = $('wsSide');
    var link = function (s) { return '<button type="button" class="ws-link" data-go="' + s.id + '"' + (current === s.id ? ' aria-current="page"' : '') + '>' + CR.icon(s.icon) + '<span>' + esc(s.label) + '</span>' + (s.badge && s.badge() ? '<span class="ws-badge">' + esc(s.badge()) + '</span>' : '') + '</button>'; };
    side.innerHTML = '<div class="ws-brand"><b>vane</b><span>Creator</span></div>' +
      '<div class="ws-wsname" data-initial="' + esc((S.name || 'Y').trim().charAt(0).toUpperCase()) + '"><p>' + esc(S.name || 'Your studio') + '</p><p class="mt-0.5 text-xs text-white/45">' + (S.kit && S.kit.published ? 'Media kit is live' : 'Media kit not published') + '</p></div>' +
      '<nav class="ws-nav">' + CR.sections.map(link).join('') + '<div class="ws-sep"></div>' +
      '<a class="ws-link" href="' + Vane.productUrl('analytics') + '">' + CR.icon('analytics') + '<span>Analytics</span>' + CR.icon('ext', 'ml-auto !h-3.5 !w-3.5 opacity-60') + '</a>' +
      '<a class="ws-link" href="' + Vane.productUrl('post') + '">' + CR.icon('posts') + '<span>Vane Post</span>' + CR.icon('ext', 'ml-auto !h-3.5 !w-3.5 opacity-60') + '</a></nav>' +
      '<button type="button" class="ws-me ws-me-btn" data-account="1" aria-haspopup="menu" title="Your profile, sign out"><span class="ws-av">' + esc((CR.S.name || '?').charAt(0).toUpperCase()) + '</span><span class="min-w-0 truncate">' + esc(CR.S.name || 'Your account') + '</span></button>';
  }
  $('wsSide').addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('[data-go]') : null; if (b) CR.go(b.getAttribute('data-go')); });
  $('wsMenu').addEventListener('click', function () { var o = $('wsSide').classList.toggle('open'); $('wsScrim').classList.toggle('open', o); $('wsMenu').setAttribute('aria-expanded', String(o)); });
  $('wsScrim').addEventListener('click', function () { $('wsSide').classList.remove('open'); $('wsScrim').classList.remove('open'); });
  window.addEventListener('hashchange', function () { if (CR.S.ready) route(); });

  // ── state
  CR.refresh = function () {
    return CR.api('GET', '/api/creator').then(function (r) {
      if (!r.ok) return r;
      var S = CR.S, d = r.data;
      S.stats = d.stats; S.kit = d.kit; S.deals = d.deals; S.due = d.due || []; S.channels = d.channels || []; S.pass = d.pass; S.name = d.name; S.planned = d.planned === true; S.ready = true;
      return r;
    });
  };

  // ── screens before the app
  function gate(html) { $('app').hidden = true; var g = $('gate'); g.hidden = false; g.innerHTML = '<div class="ws-card">' + html + '</div>'; return g; }
  var logoRow = '<div class="mb-5 flex items-center gap-2"><b class="text-xl">vane</b><span class="ws-chip acc">Creator</span></div>';
  function boot() {
    CR.refresh().then(function (r) {
      if (r.status === 401) return gate(logoRow + '<h1 class="ws-h1">Sign in to continue</h1><p class="ws-sub">Sign in with your Vane account to open this page.</p><div class="mt-6 flex flex-wrap gap-2"><a class="btn btn-white" href="' + Vane.loginUrl() + '">Sign in</a></div>');
      if (r.status === 403 || r.status === 503) return gate(logoRow + '<h1 class="ws-h1">This page is not available</h1><p class="ws-sub">It is not switched on for this account.</p><div class="mt-6"><a class="btn btn-ghost" href="' + Vane.productUrl('post') + '">Back to Vane Post</a></div>');
      if (!r.ok) return gate(logoRow + '<h1 class="ws-h1">Something went wrong</h1><p class="ws-sub">' + esc(r.error || 'Please try again in a moment.') + '</p>');
      start();
    });
  }
  function start() {
    $('gate').hidden = true; $('app').hidden = false;
    if (!/^#\//.test(location.hash)) history.replaceState(null, '', location.pathname + '#/home');
    route();
  }
  CR.boot = boot;
})();
