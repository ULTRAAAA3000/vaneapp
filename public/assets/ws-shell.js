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
    help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01'
  };
  var svg = function (n) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON[n] + '"/></svg>'; };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var home = function () { return (window.Vane && Vane.siteHome) ? Vane.siteHome() : '/'; };
  var url = function (p) { return p === 'creator' ? home().replace(/\/$/, '') + '/creator' : (window.Vane && Vane.productUrl ? Vane.productUrl(p) : '/'); };
  var PRODUCTS = [['post', 'Vane Post'], ['workspace', 'Workspace'], ['creator', 'Creator'], ['analytics', 'Analytics'], ['studio', 'Studio'], ['feed', 'Feed']];
  var product = '';

  function mount(p, opts) {
    product = p;
    var rail = document.getElementById('wsRail');
    if (rail) {
      rail.innerHTML = '<a class="vr-logo" href="' + esc(home()) + '" aria-label="Vane home">V</a>' +
        '<nav class="vr-nav">' + PRODUCTS.map(function (x) {
          return '<a class="vr-item' + (x[0] === p ? ' on' : '') + '" href="' + esc(x[0] === p ? '#/' : url(x[0])) + '" aria-label="' + x[1] + '"' + (x[0] === p ? ' aria-current="page"' : '') + '>' + svg(x[0]) + '<span class="vr-tip">' + x[1] + '</span></a>';
        }).join('') + '</nav>' +
        '<a class="vr-item vr-help" href="' + esc(home()) + 'about" aria-label="Help">' + svg('help') + '<span class="vr-tip">Help</span></a>';
    }
    if (opts && opts.search) document.body.classList.add('vr-has-search');
  }

  /** crumbs: [label, label…]; the last one is the page you are on */
  function bar(crumbs, me) {
    var el = document.getElementById('wsBar');
    if (!el) return;
    el.innerHTML = '<div class="vb-crumbs">' + crumbs.map(function (c, i) { return (i ? '<span class="vb-sep">/</span>' : '') + '<span class="' + (i === crumbs.length - 1 ? 'vb-here' : 'vb-up') + '">' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<div class="vb-right">' + (document.body.classList.contains('vr-has-search') ? '<button type="button" class="vb-search" data-search="1">' + svg('search') + '<span>Search</span><kbd>Ctrl K</kbd></button>' : '') +
      (me ? '<span class="vb-me" title="' + esc(me) + '">' + esc(me.charAt(0).toUpperCase()) + '</span>' : '') + '</div>';
  }

  window.VaneShell = { mount: mount, bar: bar };
})();
