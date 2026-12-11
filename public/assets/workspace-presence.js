/* Live presence: who is here, their pointers on the boards, what each one is doing, and the board reloading itself when a teammate
   changes something.
   Real time when the server has the presence rooms (a WebSocket to /api/cowork/presence-ws, worker/src/presence.ts): pointers and
   dragged notes glide as they move and a save shows up at once. Without them (501, or the socket drops) it falls back to polling
   /api/cowork/presence, a beat every 0.4 to 8 seconds. The content fingerprint (`rev`) is always polled, slowly, as a safety net. */
(function () {
  'use strict';
  var WS = window.WS, esc = WS.esc;
  var beats = 0, hotUntil = 0, peers = [], rev = null, pendingRev = null, ptr = { x: null, y: null }, last = 0, timer = null, sending = false, moved = false, okAt = 0, failures = 0, stopped = false;
  var sock = null, live = false, wsTries = 0, wsLast = '', wsSentAt = 0, wsQueued = false, wsPing = 0;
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

  // ── what a teammate is doing, in words: "editing “Launch week…”", "moving “Holiday campaign”", "in Tasks"
  function titleOf(p) {
    if (p.node) {
      var s = surf(), el = s && s.plane().querySelector(s.nodeSel(p.node));
      var t = el ? (el.querySelector('b') || el).textContent : '';
      return t ? t.trim().slice(0, 40) : '';
    }
    if (p.item) {
      var it = (WS.S.items || []).filter(function (i) { return i.id === p.item; })[0];
      if (it) return (it.content || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      var el2 = document.querySelector('[data-open="' + p.item + '"] b, [data-id="' + p.item + '"] b');
      return el2 ? el2.textContent.trim().slice(0, 40) : '';
    }
    return '';
  }
  function doing(p) {
    var t = titleOf(p), q = t ? ' “' + t + (t.length >= 40 ? '…' : '') + '”' : '', where = NAMES[p.view] || 'Workspace';
    if (p.node) return 'moving' + (q || ' a note') + ' · ' + where;
    if (p.item && p.typing) return 'editing' + (q || ' a post') + ' · ' + where;
    if (p.item) return 'looking at' + (q || ' a post') + ' · ' + where;
    if (p.typing) return 'typing · ' + where;
    return 'in ' + where;
  }

  // ── the beat
  function payload() {
    var l = WS.live, b = { view: sec(), item: item(), typing: typingNow(), node: l.node || '' };
    if (surf() && ptr.x !== null) { b.x = ptr.x; b.y = ptr.y; }
    if (l.node) { b.nx = l.nx; b.ny = l.ny; }
    return b;
  }

  // real time: send when something changed, at most every 60 ms; the room passes it on at once
  function wsSend(force) {
    if (!live || !sock || sock.readyState !== 1) return false;
    var b = payload(); b.type = 'beat';
    var s = JSON.stringify(b);
    if (!force && s === wsLast) return true;
    var wait = 60 - (Date.now() - wsSentAt);
    if (wait > 0 && !force) { if (!wsQueued) { wsQueued = true; setTimeout(function () { wsQueued = false; wsSend(); }, wait); } return true; }
    wsLast = s; wsSentAt = Date.now();
    try { sock.send(s); } catch (e) { /* the close handler falls back */ }
    return true;
  }
  function wsOpen() {
    if (stopped || !window.WebSocket || wsTries > 4) return;
    var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/cowork/presence-ws';
    try { sock = new WebSocket(url); } catch (e) { wsTries = 9; return; }
    sock.onopen = function () { live = true; wsTries = 0; wsLast = ''; wsSend(true); document.body.classList.add('ws-rt'); clearInterval(wsPing); wsPing = setInterval(function () { try { sock.send('{"type":"ping"}'); } catch (e) { /* closed */ } wsSend(true); }, 20000); };
    sock.onmessage = function (e) {
      var m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.type === 'peers') { peers = m.peers || []; paintAll(); }
      else if (m.type === 'peer' && m.peer) { var i = peers.findIndex(function (p) { return p.id === m.peer.id; }); if (i >= 0) peers[i] = m.peer; else peers.push(m.peer); paintAll(); }
      else if (m.type === 'leave') { peers = peers.filter(function (p) { return p.id !== m.id; }); paintAll(); }
      else if (m.type === 'changed') { pendingRev = 'live:' + Date.now(); syncContent(); }
    };
    sock.onclose = function () {
      var was = live; live = false; sock = null; clearInterval(wsPing); document.body.classList.remove('ws-rt');
      wsTries++;
      if (was && !stopped) setTimeout(wsOpen, 1500 * wsTries);   // a drop: reconnect; meanwhile polling carries on
    };
  }
  // tell the room I just saved, so the others reload now (workspace.js stamps WS.live.mine on every write)
  var mineSeen = 0;
  setInterval(function () { var m = WS.live && WS.live.mine; if (m && m !== mineSeen) { mineSeen = m; if (live && sock) try { sock.send('{"type":"changed"}'); } catch (e) { /* closed */ } } }, 300);

  function tick() {
    clearTimeout(timer);
    if (stopped) return;
    var sameView = peers.some(function (p) { return p.view === sec(); }), fast = peers.length && (sameView || moved);
    var holding = !!WS.live.node || (WS.live.item && WS.live.dragging) || peers.some(function (p) { return p.view === sec() && (p.node || p.x !== null); });
    if (holding || (moved && sameView)) hotUntil = Date.now() + 2500;
    var hot = !document.hidden && peers.length && Date.now() < hotUntil;
    // with the live room the poll only watches the content fingerprint; without it, it also carries presence
    var wait = live ? (document.hidden ? 30000 : 8000) : document.hidden ? 15000 : WS.live.node && peers.length ? 220 : hot ? 400 : fast ? 1100 : peers.length ? 3000 : 8000;
    if (failures) wait = Math.min(60000, wait * Math.pow(2, failures));
    timer = setTimeout(tick, wait);
    document.documentElement.style.setProperty('--ws-glide', live ? '90ms' : Math.min(600, wait + 80) + 'ms');
    if (document.hidden || sending || !WS.S || !WS.S.ready) return;
    sending = true; moved = false;
    var lite = !live && hot && (++beats % 3 !== 0);
    var req = live ? WS.api('GET', '/api/cowork/presence') : WS.api('POST', '/api/cowork/presence' + (lite ? '?lite=1' : ''), payload());
    req.then(function (r) {
      sending = false;
      if (r.status === 404 || r.status === 401 || r.status === 403) { stopped = true; clearTimeout(timer); peers = []; if (sock) sock.close(); paintAll(); return; }
      if (!r.ok || !r.data) { failures = Math.min(failures + 1, 5); return; }
      failures = 0; okAt = Date.now();
      if (!live) peers = r.data.peers || [];
      if (rev === null) rev = r.data.rev;
      else if (r.data.rev && r.data.rev !== rev) {
        if (Date.now() - (WS.live.mine || 0) < 4000) rev = r.data.rev;   // that change is mine: my own screen is already up to date
        else pendingRev = r.data.rev;
      }
      if (!live) paintAll();
      syncContent();
    }, function () { sending = false; failures = Math.min(failures + 1, 5); });
  }
  // Reload the board when somebody else changed something, but never under the hands of someone who is working.
  function syncContent() {
    if (pendingRev === null || busy()) return;
    if (!/^live:/.test(pendingRev)) rev = pendingRev;
    pendingRev = null; WS.refresh(true);
  }
  setInterval(function () { if (pendingRev !== null) syncContent(); }, 1500);   // a reload that waited for a form to close

  // ── painting
  var paintQueued = false;
  function paintAll() { if (paintQueued) return; paintQueued = true; requestAnimationFrame(function () { paintQueued = false; paintBar(); paintTop(); paintCursors(); paintMarks(); paintBanner(); }); }
  function paintBar() {
    var side = document.getElementById('wsSide'), top = document.querySelector('.ws-top > span.w-14'), html;
    if (side) {
      var box = document.getElementById('wsPeers');
      if (!peers.length) { if (box) box.remove(); }
      else {
        html = '<p class="ws-group" style="margin:0 0 6px"><span class="ws-live-dot"></span> Online now · ' + peers.length + (live ? ' <span class="ws-rt-tag">live</span>' : '') + '</p>' + peers.map(function (p) {
          return '<a class="ws-peer" href="#/' + esc(p.view || 'home') + (p.item ? '/' + esc(p.item) : '') + '" title="Go where ' + esc(short(p)) + ' is" style="--pc:' + WS.colorOf(p.label) + '">' + WS.avatar(p.label, 22) + '<span class="min-w-0"><b>' + esc(short(p)) + '</b><i>' + esc(doing(p)) + '</i></span>' + (p.typing ? '<span class="ws-typing" aria-label="typing"><i></i><i></i><i></i></span>' : '') + '</a>';
        }).join('');
        if (!box) { box = document.createElement('div'); box.id = 'wsPeers'; box.className = 'ws-peers'; var me = side.querySelector('.ws-me'); if (me) side.insertBefore(box, me); else side.appendChild(box); }
        if (box.getAttribute('data-sig') !== html) { box.innerHTML = html; box.setAttribute('data-sig', html); }
      }
    }
    if (top) top.innerHTML = peers.length ? '<span class="ws-stack">' + peers.slice(0, 3).map(function (p) { return WS.avatar(p.label, 22); }).join('') + '</span>' : '';
  }
  // the faces in the top bar, each with what that person is doing
  function paintTop() {
    var right = document.querySelector('#wsBar .vb-right');
    if (!right) return;
    var box = document.getElementById('wsBarPeers');
    if (!box) { box = document.createElement('div'); box.id = 'wsBarPeers'; box.className = 'vb-peers'; right.insertBefore(box, right.firstChild); }
    var html = peers.slice(0, 5).map(function (p) { return '<a class="vb-peer" href="#/' + esc(p.view || 'home') + (p.item ? '/' + esc(p.item) : '') + '" style="--pc:' + WS.colorOf(p.label) + '">' + WS.avatar(p.label, 26) + '<span class="vb-tip"><b>' + esc(short(p)) + '</b>' + esc(doing(p)) + '</span></a>'; }).join('') + (peers.length > 5 ? '<span class="vb-more">+' + (peers.length - 5) + '</span>' : '');
    if (box.getAttribute('data-sig') !== html) { box.innerHTML = html; box.setAttribute('data-sig', html); }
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
      if (!c) { c = document.createElement('div'); c.className = 'ws-cursor'; c.setAttribute('data-p', p.id); c.style.setProperty('--pc', WS.colorOf(p.label)); c.innerHTML = '<svg viewBox="0 0 16 20" width="16" height="20"><path d="M1 1l13 8.2-5.6 1.3L6.3 16.5z" /></svg><span><b></b><em></em></span>'; old.appendChild(c); c.style.left = p.x + 'px'; c.style.top = p.y + 'px'; }
      c.style.left = p.x + 'px'; c.style.top = p.y + 'px';
      c.style.transform = 'scale(' + (1 / k) + ')'; c.classList.toggle('typing', !!p.typing); c.classList.toggle('grab', !!p.node);
      var act = p.node ? doing(p).split(' · ')[0] : p.typing ? 'typing…' : '';
      var b = c.querySelector('b'), em = c.querySelector('em');
      if (b.textContent !== short(p)) b.textContent = short(p);
      if (em.textContent !== act) em.textContent = act;
    });
    [].forEach.call(old.children, function (c) { if (!have[c.getAttribute('data-p')]) c.remove(); });
  }
  // A node somebody else drags slides to each new position (same time and curve as their cursor), instead of jumping on every beat:
  // with polling the positions come every ~0.3 s, so without this the node teleports.
  var glides = {};
  function glideMs() { return live ? 90 : Math.max(120, parseInt(getComputedStyle(document.documentElement).getPropertyValue('--ws-glide'), 10) || 400); }
  function glide(s, id, x, y) {
    var g = glides[id], from = g ? g.cur : null;
    if (!from) { var el = s.plane().querySelector(s.nodeSel(id)); from = el ? { x: parseFloat(el.style.left) || x, y: parseFloat(el.style.top) || y } : { x: x, y: y }; }
    if (g && g.to.x === x && g.to.y === y) return;
    if (Math.abs(from.x - x) + Math.abs(from.y - y) > 1500) { s.move(id, x, y); glides[id] = { cur: { x: x, y: y }, to: { x: x, y: y }, t0: 0, ms: 0, from: { x: x, y: y } }; return; }
    glides[id] = { from: { x: from.x, y: from.y }, to: { x: x, y: y }, cur: { x: from.x, y: from.y }, t0: performance.now(), ms: glideMs() };
    if (!glides.raf) glides.raf = requestAnimationFrame(glideStep);
  }
  function glideStep(now) {
    glides.raf = 0;
    var s = surf(), more = false;
    Object.keys(glides).forEach(function (id) {
      if (id === 'raf') return;
      var g = glides[id]; if (!g.ms) return;
      var t = Math.min(1, (now - g.t0) / g.ms);
      g.cur = { x: Math.round(g.from.x + (g.to.x - g.from.x) * t), y: Math.round(g.from.y + (g.to.y - g.from.y) * t) };
      if (s) s.move(id, g.cur.x, g.cur.y);
      if (t < 1) more = true; else g.ms = 0;
    });
    if (more) glides.raf = requestAnimationFrame(glideStep);
  }

  function paintMarks() {
    var want = new Map(), s = surf(), root = document.getElementById('view');
    peers.forEach(function (p) {
      if (p.view !== sec()) return;
      var col = WS.colorOf(p.label);
      if (p.node && s) {
        var el = s.plane().querySelector(s.nodeSel(p.node));
        if (el) { want.set(el, { cls: 'ws-held', col: col, txt: short(p) + ' is moving this' }); if (p.nx !== null && p.ny !== null) glide(s, p.node, p.nx, p.ny); }
      }
      if (p.item && root) {
        [].forEach.call(root.querySelectorAll('[data-open="' + p.item + '"],[data-id="' + p.item + '"]'), function (el) { if (!want.has(el)) want.set(el, { cls: 'ws-editing', col: col, txt: short(p) + (p.typing ? ' is editing' : ' is looking') }); });
      }
    });
    var held = {}; peers.forEach(function (p) { if (p.node) held[p.node] = 1; });
    Object.keys(glides).forEach(function (id) { if (id !== 'raf' && !held[id] && !glides[id].ms) delete glides[id]; });
    // change only what differs, so marks do not flicker on every beat
    [].forEach.call(document.querySelectorAll('.ws-held,.ws-editing'), function (e) { if (!want.has(e)) { e.classList.remove('ws-held', 'ws-editing'); e.style.removeProperty('--pc'); e.removeAttribute('data-peer'); } });
    want.forEach(function (v, el) {
      if (!el.classList.contains(v.cls)) { el.classList.remove('ws-held', 'ws-editing'); el.classList.add(v.cls); }
      if (el.style.getPropertyValue('--pc') !== v.col) el.style.setProperty('--pc', v.col);
      if (el.getAttribute('data-peer') !== v.txt) el.setAttribute('data-peer', v.txt);
    });
  }
  function paintBanner() {
    var dr = document.querySelector('#layer .ws-drawer, #layer [data-drawer]') || document.querySelector('.ws-drawer'), it = sub(), bar = document.getElementById('wsPeerBar');
    var who = /^[0-9a-f-]{36}$/.test(it) ? peers.filter(function (p) { return p.item === it; }) : [];
    if (!dr || !who.length) { if (bar) bar.remove(); return; }
    var typing = who.filter(function (p) { return p.typing; }), txt = (typing.length ? typing : who).map(short).join(', ') + (typing.length ? (typing.length > 1 ? ' are' : ' is') + ' editing this right now.' : (who.length > 1 ? ' are' : ' is') + ' looking at this too.');
    if (!bar) { bar = document.createElement('div'); bar.id = 'wsPeerBar'; bar.className = 'ws-peerbar'; dr.insertBefore(bar, dr.firstChild); }
    var html = '<span class="ws-live-dot"></span>' + esc(txt) + (typing.length ? ' <em>Saving will replace their version, so check with them.</em>' : '');
    bar.style.setProperty('--pc', WS.colorOf(who[0].label)); if (bar.innerHTML !== html) bar.innerHTML = html;
  }

  // ── pointer, only on boards
  var raf = 0;
  document.addEventListener('pointermove', function (e) {
    if (raf) return; raf = requestAnimationFrame(function () {
      raf = 0; var s = surf(); if (!s) { if (ptr.x !== null) { ptr.x = null; wsSend(); } return; }
      var st = s.plane().parentNode.getBoundingClientRect();
      if (e.clientX < st.left || e.clientX > st.right || e.clientY < st.top || e.clientY > st.bottom) { if (ptr.x !== null) { ptr.x = null; wsSend(); } return; }
      var b = s.toBoard(e.clientX, e.clientY); ptr.x = Math.round(b.x); ptr.y = Math.round(b.y); moved = true;
      if (live) wsSend();
      else if (peers.length && Date.now() - last > 350) { last = Date.now(); clearTimeout(timer); tick(); }
    });
  }, { passive: true });
  // what I hold, type or open changes without a pointer move too (a drag of a note, a keystroke, a drawer)
  setInterval(function () { if (live) wsSend(); }, 120);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { clearTimeout(timer); tick(); if (live) wsSend(true); else if (!sock) { wsTries = Math.min(wsTries, 3); wsOpen(); } } });
  document.addEventListener('focusin', function () { if (live) wsSend(); else if (peers.length) { clearTimeout(timer); tick(); } });
  window.addEventListener('hashchange', function () { ptr.x = null; WS.live.item = ''; if (live) wsSend(true); setTimeout(paintAll, 60); });
  // sections repaint their DOM; put the marks back
  try { new MutationObserver(function () { clearTimeout(WS._pm); WS._pm = setTimeout(function () { if (peers.length) { paintTop(); paintCursors(); paintMarks(); } }, 80); }).observe(document.getElementById('view') ? document.getElementById('wsMain') : document.body, { childList: true, subtree: true }); } catch (e) { /* decoration only */ }

  WS.presence = { start: function () { stopped = false; if (!timer) tick(); if (!sock && !live) wsOpen(); }, peers: function () { return peers; }, fresh: function () { return live || Date.now() - okAt < 15000; } };
})();
