/* Live presence: who is here, their pointers on the boards, who is typing in what, and the board reloading itself when a teammate changes something. */
(function () {
  'use strict';
  var WS = window.WS, esc = WS.esc;
  var beats = 0, hotUntil = 0, peers = [], rev = null, pendingRev = null, ptr = { x: null, y: null }, last = 0, timer = null, sending = false, moved = false, okAt = 0, failures = 0, stopped = false;
  var NAMES = Object.assign(Object.create(null), { posts: 'Posts', ideas: 'Ideas', map: 'Mind map', tasks: 'Tasks', plan: 'Plan', home: 'Home', library: 'Library', clients: 'Clients', insights: 'What works', experiments: 'Experiments', team: 'Team' });
  var sec = function () { return (location.hash || '').replace(/^#\/?/, '').split('/')[0] || 'home'; };
  var sub = function () { return (location.hash || '').replace(/^#\/?/, '').split('/')[1] || ''; };
  var short = function (p) { return String(p.label || '').replace(/@.*/, '') || 'someone'; };
  var surf = function () { var s = WS.live && WS.live.surface; return s && s.id === sec() && s.plane && s.plane() && document.body.contains(s.plane()) ? s : null; };
  var fieldOn = function () { var a = document.activeElement; return a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'radio' && a.type !== 'button' ? a : null; };
  // "editing" = a text of the team's work is open in a form (post, idea, task, node). A search box, a filter or a comment box is not editing anything.
  var typingNow = function () { var a = fieldOn(); return !!(a && a.form && a.form.closest('#layer') && !a.closest('[data-live="off"]') && a.id !== 'comText' && a.id !== 'retText'); };
  // the board is not reloaded under a form that is open or a gesture in progress; a search box does not stop it
  var busy = function () { var a = fieldOn(); return !!(document.querySelector('#layer > *') || (a && a.form) || WS.live.dragging || document.querySelector('.wm-node.drag,.wi-note.drag,.panning')); };
  var item = function () { var s = sub(); return /^[0-9a-f-]{36}$/.test(s) ? s : (WS.live.item || ''); };

  // ── the heartbeat
  function payload() {
    var l = WS.live, b = { view: sec(), item: item(), typing: typingNow(), node: l.node || '' };
    if (surf() && ptr.x !== null) { b.x = ptr.x; b.y = ptr.y; }
    if (l.node) { b.nx = l.nx; b.ny = l.ny; }
    return b;
  }
  function tick() {
    clearTimeout(timer);
    if (stopped) return;
    var sameView = peers.some(function (p) { return p.view === sec(); }), fast = peers.length && (sameView || moved);
    // gentle on purpose: every open tab of a team sharing one network counts against the same request budget
    // "hot" = somebody is dragging or moving a pointer in this very view: then the beat is quick, so objects glide instead of jumping
    var holding = !!WS.live.node || (WS.live.item && WS.live.dragging) || peers.some(function (p) { return p.view === sec() && (p.node || p.x !== null); });
    if (holding || (moved && sameView)) hotUntil = Date.now() + 2500;
    var hot = !document.hidden && peers.length && Date.now() < hotUntil;
    var wait = document.hidden ? 15000 : hot ? 450 : fast ? 1200 : peers.length ? 3000 : 8000;
    if (failures) wait = Math.min(60000, wait * Math.pow(2, failures));
    timer = setTimeout(tick, wait);
    if (document.hidden || sending || !WS.S || !WS.S.ready) return;
    sending = true; moved = false;
    var lite = hot && (++beats % 3 !== 0);   // the content fingerprint is read on every third quick beat
    WS.api('POST', '/api/cowork/presence' + (lite ? '?lite=1' : ''), payload()).then(function (r) {
      sending = false;
      if (r.status === 404 || r.status === 401 || r.status === 403) { stopped = true; clearTimeout(timer); peers = []; paintAll(); return; }   // no workspace (any more) or signed out: nothing to be present in
      if (!r.ok || !r.data) { failures = Math.min(failures + 1, 5); return; }   // 429, a gateway hiccup: back off
      failures = 0; okAt = Date.now();
      peers = r.data.peers || [];
      if (rev === null) rev = r.data.rev;
      else if (r.data.rev && r.data.rev !== rev) {   // (a lite answer has no fingerprint)
        if (Date.now() - (WS.live.mine || 0) < 4000) rev = r.data.rev;   // that change is mine: my own screen is already up to date
        else pendingRev = r.data.rev;
      }
      paintAll(); syncContent();
    }, function () { sending = false; failures = Math.min(failures + 1, 5); });
  }
  // Reload the board when somebody else changed something, but never under the hands of someone who is working.
  function syncContent() {
    if (pendingRev === null || busy()) return;
    rev = pendingRev; pendingRev = null; WS.refresh(true);
  }

  // ── painting
  function paintAll() { paintBar(); paintCursors(); paintMarks(); paintBanner(); }
  function paintBar() {
    var side = document.getElementById('wsSide'), top = document.querySelector('.ws-top > span.w-14'), html;
    if (side) {
      var box = document.getElementById('wsPeers');
      if (!peers.length) { if (box) box.remove(); }
      else {
        html = '<p class="ws-group" style="margin:0 0 6px"><span class="ws-live-dot"></span> Online now · ' + peers.length + '</p>' + peers.map(function (p) {
          var where = p.typing ? 'typing in ' + (NAMES[p.view] || 'Workspace') : NAMES[p.view] || 'Workspace';
          return '<div class="ws-peer" style="--pc:' + WS.colorOf(p.label) + '">' + WS.avatar(p.label, 22) + '<span class="min-w-0"><b>' + esc(short(p)) + '</b><i>' + esc(where) + '</i></span></div>';
        }).join('');
        if (!box) { box = document.createElement('div'); box.id = 'wsPeers'; box.className = 'ws-peers'; var me = side.querySelector('.ws-me'); if (me) side.insertBefore(box, me); else side.appendChild(box); }
        if (box.getAttribute('data-sig') !== html) { box.innerHTML = html; box.setAttribute('data-sig', html); }
      }
    }
    if (top) top.innerHTML = peers.length ? '<span class="ws-stack">' + peers.slice(0, 3).map(function (p) { return WS.avatar(p.label, 22); }).join('') + '</span>' : '';
  }
  function paintCursors() {
    var s = surf(), old = document.getElementById('wsCursors');
    if (!s) { if (old) old.remove(); return; }
    var plane = s.plane(), here = peers.filter(function (p) { return p.view === sec() && p.x !== null; }), k = s.scale() || 1;
    if (old && old.parentNode !== plane) { old.remove(); old = null; }
    if (!old) { old = document.createElement('div'); old.id = 'wsCursors'; old.className = 'ws-cursors'; plane.appendChild(old); }
    var have = {};
    here.forEach(function (p) {
      have[p.id] = 1; var c = old.querySelector('[data-p="' + p.id + '"]');
      if (!c) { c = document.createElement('div'); c.className = 'ws-cursor'; c.setAttribute('data-p', p.id); c.style.setProperty('--pc', WS.colorOf(p.label)); c.innerHTML = '<svg viewBox="0 0 16 20" width="16" height="20"><path d="M1 1l13 8.2-5.6 1.3L6.3 16.5z" /></svg><span>' + esc(short(p)) + '</span>'; old.appendChild(c); c.style.left = p.x + 'px'; c.style.top = p.y + 'px'; }
      requestAnimationFrame(function () { c.style.left = p.x + 'px'; c.style.top = p.y + 'px'; });
      c.style.transform = 'scale(' + (1 / k) + ')'; c.classList.toggle('typing', !!p.typing);
    });
    [].forEach.call(old.children, function (c) { if (!have[c.getAttribute('data-p')]) c.remove(); });
  }
  function paintMarks() {
    [].forEach.call(document.querySelectorAll('.ws-held,.ws-editing'), function (e) { e.classList.remove('ws-held', 'ws-editing'); e.style.removeProperty('--pc'); e.removeAttribute('data-peer'); });
    var s = surf(), root = document.getElementById('view');
    peers.forEach(function (p) {
      if (p.view !== sec()) return;
      var col = WS.colorOf(p.label);
      if (p.node && s) {
        var el = s.plane().querySelector(s.nodeSel(p.node));
        if (el) { el.classList.add('ws-held'); el.style.setProperty('--pc', col); el.setAttribute('data-peer', short(p)); if (p.nx !== null && p.ny !== null) s.move(p.node, p.nx, p.ny); }
      }
      if (p.item && root) {
        [].forEach.call(root.querySelectorAll('[data-open="' + p.item + '"],[data-id="' + p.item + '"]'), function (el) { if (el.classList.contains('ws-held')) return; el.classList.add('ws-editing'); el.style.setProperty('--pc', col); el.setAttribute('data-peer', short(p) + (p.typing ? ' is editing' : ' is looking')); });
      }
    });
  }
  function paintBanner() {
    var dr = document.querySelector('#layer .ws-drawer, #layer [data-drawer]') || document.querySelector('.ws-drawer'), it = sub(), bar = document.getElementById('wsPeerBar');
    var who = /^[0-9a-f-]{36}$/.test(it) ? peers.filter(function (p) { return p.item === it; }) : [];
    if (!dr || !who.length) { if (bar) bar.remove(); return; }
    var typing = who.filter(function (p) { return p.typing; }), txt = (typing.length ? typing : who).map(short).join(', ') + (typing.length ? (typing.length > 1 ? ' are' : ' is') + ' editing this right now.' : (who.length > 1 ? ' are' : ' is') + ' looking at this too.');
    if (!bar) { bar = document.createElement('div'); bar.id = 'wsPeerBar'; bar.className = 'ws-peerbar'; dr.insertBefore(bar, dr.firstChild); }
    bar.style.setProperty('--pc', WS.colorOf(who[0].label)); bar.innerHTML = '<span class="ws-live-dot"></span>' + esc(txt) + (typing.length ? ' <em>Saving will replace their version, so check with them.</em>' : '');
  }

  // ── pointer, only on boards
  var raf = 0;
  document.addEventListener('pointermove', function (e) {
    if (raf) return; raf = requestAnimationFrame(function () {
      raf = 0; var s = surf(); if (!s) { ptr.x = null; return; }
      var r = s.plane().getBoundingClientRect(), st = s.plane().parentNode.getBoundingClientRect();
      if (e.clientX < st.left || e.clientX > st.right || e.clientY < st.top || e.clientY > st.bottom) { ptr.x = null; return; }
      var b = s.toBoard(e.clientX, e.clientY); ptr.x = Math.round(b.x); ptr.y = Math.round(b.y); moved = true;
      if (peers.length && Date.now() - last > 400) { last = Date.now(); clearTimeout(timer); tick(); }
    });
  }, { passive: true });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { clearTimeout(timer); tick(); } });
  document.addEventListener('focusin', function () { if (peers.length) { clearTimeout(timer); tick(); } });
  window.addEventListener('hashchange', function () { ptr.x = null; WS.live.item = ''; setTimeout(paintAll, 60); });
  // sections repaint their DOM; put the marks back
  try { new MutationObserver(function () { clearTimeout(WS._pm); WS._pm = setTimeout(function () { if (peers.length) { paintCursors(); paintMarks(); } }, 80); }).observe(document.getElementById('wsMain') || document.body, { childList: true, subtree: true }); } catch (e) { /* decoration only */ }

  WS.presence = { start: function () { stopped = false; if (!timer) tick(); }, peers: function () { return peers; }, fresh: function () { return Date.now() - okAt < 15000; } };
})();
