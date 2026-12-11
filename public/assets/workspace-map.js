(function () {
  'use strict';
  // Mind map: a free canvas. Drag the background to pan, wheel/pinch or the buttons to zoom, drag nodes anywhere,
  // pull "Connect" from a node onto another to link them. Everything saves as you go.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var COLORS = { violet: '#a78bfa', blue: '#60a5fa', green: '#4ade80', yellow: '#fbbf24', pink: '#f472b6', orange: '#fb923c' };
  var M = { nodes: [], edges: [], sel: null, selEdge: null, cam: { x: 0, y: 0, k: 1 }, connect: null, fitted: false };
  var keyBound = false, act = null;   // current gesture: pan | node | pinch
  var canEdit = function () { return WS.can('edit') && !WS.S.frozen; };
  var byId = function (id) { return M.nodes.filter(function (n) { return n.id === id; })[0]; };
  var stage = function () { return $('mStage'); };

  function load() { return WS.api('GET', '/api/cowork/map').then(function (r) { if (r.ok) { M.nodes = r.data.nodes; M.edges = r.data.edges; } return r; }); }
  function toWorld(cx, cy) { var r = stage().getBoundingClientRect(); return { x: (cx - r.left - M.cam.x) / M.cam.k, y: (cy - r.top - M.cam.y) / M.cam.k }; }
  function applyCam() { var w = $('mWorld'); if (w) w.style.transform = 'translate(' + M.cam.x + 'px,' + M.cam.y + 'px) scale(' + M.cam.k + ')'; var z = $('mZoom'); if (z) z.textContent = Math.round(M.cam.k * 100) + '%'; var st = stage(); if (st) st.style.backgroundPosition = M.cam.x + 'px ' + M.cam.y + 'px'; tools(); }
  function fit() {
    var st = stage(); if (!st || !M.nodes.length) return;
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; M.nodes.forEach(function (n) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); });
    var w = st.clientWidth, h = st.clientHeight, k = Math.max(0.35, Math.min(1.2, Math.min((w - 200) / Math.max(1, x1 - x0), (h - 160) / Math.max(1, y1 - y0))));
    M.cam.k = k; M.cam.x = w / 2 - ((x0 + x1) / 2) * k; M.cam.y = h / 2 - ((y0 + y1) / 2) * k; applyCam();
  }

  function curve(a, b) { var dx = (b.x - a.x) * 0.5; return 'M' + a.x + ',' + a.y + ' C' + (a.x + dx) + ',' + a.y + ' ' + (b.x - dx) + ',' + b.y + ' ' + b.x + ',' + b.y; }
  // how far each node is from the busiest one (the heart of the map): it sets the size of the node and the weight of the lines
  function depths() {
    var deg = {}, adj = {}, d = {}, hub = null, q = [], i;
    M.nodes.forEach(function (n) { deg[n.id] = 0; adj[n.id] = []; });
    M.edges.forEach(function (e) { if (adj[e.from] && adj[e.to]) { adj[e.from].push(e.to); adj[e.to].push(e.from); deg[e.from]++; deg[e.to]++; } });
    M.nodes.forEach(function (n) { if (hub === null || deg[n.id] > deg[hub]) hub = n.id; });
    M.nodes.forEach(function (n) { d[n.id] = 9; });
    if (hub !== null) { d[hub] = 0; q.push(hub); }
    for (i = 0; i < q.length; i++) adj[q[i]].forEach(function (t) { if (d[t] === 9) { d[t] = d[q[i]] + 1; q.push(t); } });
    return d;
  }
  function paintEdges() {
    var s = $('mEdges'); if (!s) return;
    var dp = depths(), first = !M.edgesShown, defs = '', paths = '';
    M.edges.forEach(function (e, i) {
      var a = byId(e.from), b = byId(e.to); if (!a || !b) return;
      var d = curve(a, b), deep = Math.max(dp[e.from], dp[e.to]), w = deep <= 1 ? 3.4 : deep === 2 ? 2.7 : 2.1;
      defs += '<linearGradient id="wmg' + i + '" gradientUnits="userSpaceOnUse" x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '"><stop offset="0" stop-color="' + (COLORS[a.color] || COLORS.violet) + '"/><stop offset="1" stop-color="' + (COLORS[b.color] || COLORS.violet) + '"/></linearGradient>';
      paths += (M.selEdge === e.id ? '' : '<path class="wm-glow" style="stroke:url(#wmg' + i + ');stroke-width:' + (w * 3.2) + 'px" d="' + d + '"/>') + '<path class="wm-edge' + (M.selEdge === e.id ? ' sel' : '') + (first ? ' draw' : '') + '" pathLength="1" style="stroke-width:' + w + 'px;' + (M.selEdge === e.id ? '' : 'stroke:url(#wmg' + i + ')') + '" d="' + d + '"/><path class="wm-hit" data-edge="' + esc(e.id) + '" d="' + d + '"/>';
    });
    s.innerHTML = '<defs>' + defs + '</defs>' + paths;
    if (M.edges.length) M.edgesShown = true;
  }
  function nodeHtml(n, k) {
    var dd = M.depth ? M.depth[n.id] : 9, lvl = dd === 0 && M.edges.length ? ' hub' : dd === 1 ? ' near' : '';
    return '<div class="wm-node' + lvl + (M.sel === n.id ? ' sel' : '') + (M.connect === n.id ? ' target' : '') + '" data-id="' + esc(n.id) + '" style="left:' + n.x + 'px;top:' + n.y + 'px;--cc:' + (COLORS[n.color] || COLORS.violet) + ';animation-delay:' + Math.min(k * 25, 300) + 'ms" tabindex="0">' + esc(n.label) + (n.note ? '<span class="note">' + esc(n.note.slice(0, 60)) + '</span>' : '') + '</div>';
  }
  function paint() {
    var st = stage(); if (!st) return;
    M.depth = depths(); $('mNodes').innerHTML = M.nodes.map(nodeHtml).join(''); paintEdges();
    $('mEmpty').hidden = M.nodes.length > 0; tools();
  }
  function tools() {
    var old = $('mTools'); if (old) old.remove();
    var n = M.sel && byId(M.sel); if (!n || !canEdit() || (act && act.type === 'node' && act.moved)) return;
    var el = document.createElement('div'); el.className = 'wm-tools'; el.id = 'mTools';
    el.style.left = (n.x * M.cam.k + M.cam.x) + 'px'; el.style.top = (n.y * M.cam.k + M.cam.y - 30 * M.cam.k - 8) + 'px';
    el.innerHTML = '<button data-t="child">+ Child</button><button data-t="connect">' + (M.connect ? 'Pick target…' : 'Connect') + '</button><button data-t="edit">Edit</button><button data-t="color">Colour</button><button data-t="del">Delete</button>';
    stage().appendChild(el);
  }

  function shell() {
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Mind map</h1><p class="ws-sub">Think freely. Drag the canvas to move around, drag nodes where you want them, select one to add children or connect it.</p></div>' + (canEdit() ? '<button class="btn btn-white" id="mAdd">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' Add node</button>' : '') + '</div>' +
      '<div class="wm-stage" id="mStage"><div class="wm-world" id="mWorld"><svg class="wm-svg" id="mEdges" aria-hidden="true"></svg><div id="mNodes"></div></div>' +
      '<div class="wm-empty" id="mEmpty" hidden><div>' + WS.emptyState('map', 'A blank canvas', canEdit() ? 'Start with one idea in the middle, then grow it outwards.' : 'Nothing has been mapped yet.', canEdit() ? '<button class="btn btn-white btn-sm mt-4" id="mFirst">Add the first node</button>' : '') + '</div></div>' +
      '<div class="wm-help">Drag to pan · scroll to zoom · double-click to add · select a node for actions</div>' +
      '<div class="wm-hud"><button class="btn btn-ghost btn-sm" data-z="-1" aria-label="Zoom out">−</button><button class="btn btn-ghost btn-sm" id="mZoom" data-z="0" aria-label="Fit to screen">100%</button><button class="btn btn-ghost btn-sm" data-z="1" aria-label="Zoom in">+</button></div></div>';
    paint(); if (!M.fitted && M.nodes.length) { fit(); M.fitted = true; } else applyCam();
    WS.live.surface = {
      id: 'map', plane: function () { return $('mWorld'); }, scale: function () { return M.cam.k; },
      toBoard: function (cx, cy) { return toWorld(cx, cy); },
      move: function (id, x, y) { var n = byId(id); if (!n || (act && act.n && act.n.id === id)) return; n.x = x; n.y = y; var el = stage().querySelector('.wm-node[data-id="' + id + '"]'); if (el) { el.style.left = x + 'px'; el.style.top = y + 'px'; paintEdges(); } },
      nodeSel: function (id) { return '.wm-node[data-id="' + id + '"]'; }
    };
  }

  // ── actions
  function addAt(x, y, extra) {
    var pane = WS.modal('<h3 class="text-lg font-semibold">New node</h3><form id="mForm" class="ws-form" autocomplete="off"><label>Name<input id="mLabel" class="field w-full" maxlength="80" placeholder="A topic, a question, a post idea" autofocus /></label><label>Note (optional)<input id="mNote" class="field w-full" maxlength="600" /></label><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Add</button></div></form>');
    pane.querySelector('#mForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var body = Object.assign({ action: 'node', label: $('mLabel').value, note: $('mNote').value, x: Math.round(x), y: Math.round(y) }, extra || {});
      WS.api('POST', '/api/cowork/map', body).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not add.', true); WS.close(); load().then(function () { M.sel = r.data.id; paint(); }); });
    });
  }
  function patch(id, f) { return WS.api('PATCH', '/api/cowork/map', Object.assign({ id: id }, f)).then(function (r) { if (!r.ok) { WS.toast(r.error || 'Could not save.', true); load().then(paint); } return r; }); }
  function edit(n) {
    var color = n.color;
    var pane = WS.modal('<h3 class="text-lg font-semibold">Edit node</h3><form id="mForm" class="ws-form" autocomplete="off"><label>Name<input id="mLabel" class="field w-full" maxlength="80" value="' + esc(n.label) + '" /></label><label>Note<textarea id="mNote" class="field w-full" rows="3" maxlength="600">' + esc(n.note) + '</textarea></label><label>Colour<span class="wi-swatches" id="mSw">' + Object.keys(COLORS).map(function (c) { return '<button type="button" data-c="' + c + '" style="background:' + COLORS[c] + '" aria-pressed="' + (c === n.color) + '" aria-label="' + c + '"></button>'; }).join('') + '</span></label><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Save</button></div></form>');
    pane.querySelector('#mSw').addEventListener('click', function (e) { var b = e.target.closest('[data-c]'); if (!b) return; color = b.getAttribute('data-c'); [].forEach.call(pane.querySelectorAll('#mSw button'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); });
    pane.querySelector('#mForm').addEventListener('submit', function (e) { e.preventDefault(); patch(n.id, { label: $('mLabel').value, note: $('mNote').value, color: color, was: { label: n.label, note: n.note, color: n.color } }).then(function (r) { if (r.ok) { WS.close(); load().then(paint); } }); });
  }
  function remove(n) {
    WS.confirm('Delete “' + n.label + '”?', 'Its links go with it. Other nodes stay.', 'Delete').then(function (ok) { if (!ok) return; WS.api('DELETE', '/api/cowork/map?id=' + encodeURIComponent(n.id)).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not delete.', true); M.sel = null; load().then(paint); }); });
  }
  function link(from, to) {
    M.connect = null;
    if (from === to) return paint();
    WS.api('POST', '/api/cowork/map', { action: 'edge', from: from, to: to }).then(function (r) { if (!r.ok) WS.toast(r.error || 'Could not connect.', true); else WS.toast('Connected.'); load().then(paint); });
  }
  function nextColor(n) { var k = Object.keys(COLORS); patch(n.id, { color: k[(k.indexOf(n.color) + 1) % k.length] }).then(function () { load().then(paint); }); }

  function wire() {
    var st = stage(), pts = {};
    function zoomAt(cx, cy, f) { var w = toWorld(cx, cy), k = Math.max(0.25, Math.min(2.2, M.cam.k * f)); var r = st.getBoundingClientRect(); M.cam.k = k; M.cam.x = cx - r.left - w.x * k; M.cam.y = cy - r.top - w.y * k; applyCam(); }
    st.addEventListener('wheel', function (e) { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 1 / 1.1); }, { passive: false });
    st.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.wm-tools,.wm-hud,.wm-empty button')) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (Object.keys(pts).length === 2) { var a = Object.keys(pts).map(function (k) { return pts[k]; }); act = { type: 'pinch', d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) }; return; }
      var nd = e.target.closest('.wm-node'), eh = e.target.closest('[data-edge]');
      if (eh) { M.selEdge = eh.getAttribute('data-edge'); M.sel = null; paintEdges(); tools(); edgeBar(); return; }
      if (nd && !nd.querySelector('input')) {
        var n = byId(nd.getAttribute('data-id'));
        if (M.connect) { link(M.connect, n.id); return; }
        M.sel = n.id; M.selEdge = null; act = { type: 'node', n: n, el: nd, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, moved: false };
        [].forEach.call(st.querySelectorAll('.wm-node.sel'), function (x) { x.classList.remove('sel'); }); nd.classList.add('sel'); paintEdges(); tools();
      } else { if (M.connect) { M.connect = null; paint(); } M.sel = null; M.selEdge = null; paint(); act = { type: 'pan', sx: e.clientX, sy: e.clientY, ox: M.cam.x, oy: M.cam.y }; st.classList.add('panning'); }
      try { st.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    });
    st.addEventListener('pointermove', function (e) {
      if (pts[e.pointerId]) pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (!act) return;
      if (act.type === 'pinch') { var a = Object.keys(pts).map(function (k) { return pts[k]; }); if (a.length < 2) return; var d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); zoomAt((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2, d / act.d); act.d = d; return; }
      if (act.type === 'pan') { M.cam.x = act.ox + e.clientX - act.sx; M.cam.y = act.oy + e.clientY - act.sy; applyCam(); return; }
      var dx = (e.clientX - act.sx) / M.cam.k, dy = (e.clientY - act.sy) / M.cam.k;
      if (!act.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!canEdit()) return;
      act.moved = true; act.el.classList.add('drag'); act.n.x = Math.round(act.ox + dx); act.n.y = Math.round(act.oy + dy); WS.live.node = act.n.id; WS.live.nx = act.n.x; WS.live.ny = act.n.y;
      act.el.style.left = act.n.x + 'px'; act.el.style.top = act.n.y + 'px'; paintEdges(); var t = $('mTools'); if (t) t.remove();
    });
    function end(e) {
      delete pts[e.pointerId]; var a = act; if (Object.keys(pts).length === 0) act = null; else if (a && a.type === 'pinch') act = null;
      st.classList.remove('panning');
      if (a && a.type === 'node') { WS.live.node = ''; a.el.classList.remove('drag'); if (a.moved) patch(a.n.id, { x: a.n.x, y: a.n.y }); tools(); }
    }
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    st.addEventListener('dblclick', function (e) {
      if (!canEdit()) return; var nd = e.target.closest('.wm-node');
      if (nd) return edit(byId(nd.getAttribute('data-id')));
      if (e.target.closest('.wm-tools,.wm-hud')) return;
      var w = toWorld(e.clientX, e.clientY); addAt(w.x, w.y);
    });
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('#mAdd,#mFirst,[data-z],[data-t],.wm-edge-bar button') : null; if (!t) return;
      if (t.id === 'mAdd' || t.id === 'mFirst') { var r = stage().getBoundingClientRect(), w = toWorld(r.left + r.width / 2, r.top + r.height / 2); return addAt(w.x, w.y); }
      if (t.hasAttribute('data-z')) { var z = Number(t.getAttribute('data-z')), r2 = stage().getBoundingClientRect(); return z === 0 ? fit() : zoomAt(r2.left + r2.width / 2, r2.top + r2.height / 2, z > 0 ? 1.2 : 1 / 1.2); }
      if (t.hasAttribute('data-t')) {
        var n = byId(M.sel); if (!n) return; var a = t.getAttribute('data-t');
        if (a === 'child') return addAt(n.x + 190, n.y + (Math.random() * 120 - 60), { parentId: n.id, color: n.color });
        if (a === 'connect') { M.connect = M.connect ? null : n.id; paint(); if (M.connect) WS.toast('Now click the node to connect to.'); return; }
        if (a === 'edit') return edit(n); if (a === 'color') return nextColor(n); if (a === 'del') return remove(n);
      }
      if (t.getAttribute('data-eb') === 'del' || t.hasAttribute('data-eb')) { /* handled in edgeBar */ }
    });
    if (!keyBound) { keyBound = true; document.addEventListener('keydown', onKey); }
  }
  function onKey(e) {
    if (!stage() || document.querySelector('#ws-pane,.ws-modal,.ws-drawer') || /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || '')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && canEdit()) { if (M.sel) { e.preventDefault(); remove(byId(M.sel)); } else if (M.selEdge) { e.preventDefault(); delEdge(M.selEdge); } }
    if (e.key === 'Escape') { M.sel = null; M.selEdge = null; M.connect = null; paint(); }
  }
  function delEdge(id) { WS.api('DELETE', '/api/cowork/map?edgeId=' + encodeURIComponent(id)).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not remove.', true); M.selEdge = null; load().then(paint); }); }
  function edgeBar() {
    var old = $('mTools'); if (old) old.remove(); if (!M.selEdge || !canEdit()) return;
    var e = M.edges.filter(function (x) { return x.id === M.selEdge; })[0], a = e && byId(e.from), b = e && byId(e.to); if (!a || !b) return;
    var el = document.createElement('div'); el.className = 'wm-tools'; el.id = 'mTools'; el.style.left = (((a.x + b.x) / 2) * M.cam.k + M.cam.x) + 'px'; el.style.top = (((a.y + b.y) / 2) * M.cam.k + M.cam.y - 10) + 'px';
    el.innerHTML = '<button data-ed="1">Remove link</button>'; el.addEventListener('click', function () { delEdge(M.selEdge); }); stage().appendChild(el);
  }

  WS.register({
    id: 'map', label: 'Mind map', icon: 'map', order: 25,
    render: function (v) {
      view = v; M.sel = null; M.selEdge = null; M.connect = null; M.fitted = false; shell(); wire();
      load().then(function () { if (!stage()) return; paint(); if (M.nodes.length) { fit(); M.fitted = true; } });
    },
    update: function () { if (view && stage() && !act && !document.querySelector('.ws-modal,.ws-drawer')) load().then(function () { if (!act) paint(); }); }
  });
})();
