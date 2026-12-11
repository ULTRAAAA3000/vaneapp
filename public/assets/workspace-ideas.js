(function () {
  'use strict';
  // Ideas: a shared board of sticky notes. Drag them around, vote, comment, and turn the good ones into draft posts or map nodes.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var COLORS = ['yellow', 'pink', 'blue', 'green', 'violet', 'orange'];
  var STATUS = { new: 'New', planned: 'Planned', used: 'Used', archived: 'Archived' };
  var I = { ideas: [], me: null, layout: window.innerWidth < 700 ? 'list' : 'board', filter: 'all', zoom: 1, sort: 'votes' }, drag = null;
  var tilt = function (id) { var h = 0, i; for (i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return ((h % 40) - 20) / 10; };   // −2° … +2°
  var shown = function () { return I.ideas.filter(function (i) { return I.filter === 'all' ? i.status !== 'archived' : i.status === I.filter; }); };
  var canEdit = function () { return WS.can('edit') && !WS.S.frozen; };

  function load() { return WS.api('GET', '/api/cowork/ideas').then(function (r) { if (r.ok) { I.ideas = r.data.ideas; I.me = r.data.me; } return r; }); }
  function slot() { var n = I.ideas.length; return { x: 60 + (n % 6) * 250, y: 60 + Math.floor(n / 6) * 210 }; }

  function note(i, k) {
    return '<div class="wi-note ' + i.color + ' ' + i.status + '" data-id="' + esc(i.id) + '" style="left:' + i.x + 'px;top:' + i.y + 'px;transform:rotate(' + tilt(i.id) + 'deg);animation-delay:' + Math.min(k * 30, 300) + 'ms" tabindex="0">' +
      '<b>' + esc(i.title) + '</b>' + (i.body ? '<p>' + esc(i.body) + '</p>' : '') +
      '<footer><button type="button" class="wi-vote' + (i.voted ? ' on' : '') + '" data-vote="' + esc(i.id) + '" aria-label="Vote" aria-pressed="' + i.voted + '">▲ ' + i.votes + '</button><span title="Comments">💬 ' + i.comments + '</span>' + (i.status !== 'new' ? '<span class="wi-tag">' + STATUS[i.status] + '</span>' : '') + '</footer></div>';
  }
  var SURF = {
    id: 'ideas', plane: function () { return $('iPlane'); }, scale: function () { return I.zoom; },
    toBoard: function (cx, cy) { var r = $('iPlane').getBoundingClientRect(); return { x: (cx - r.left) / I.zoom, y: (cy - r.top) / I.zoom }; },
    move: function (id, x, y) { if (drag && drag.idea.id === id) return; var el = $('iPlane') && $('iPlane').querySelector('.wi-note[data-id="' + id + '"]'); if (el) { el.style.transition = 'left .35s linear, top .35s linear'; el.style.left = x + 'px'; el.style.top = y + 'px'; clearTimeout(el._gl); el._gl = setTimeout(function () { el.style.transition = ''; }, 450); } },
    nodeSel: function (id) { return '.wi-note[data-id="' + id + '"]'; }
  };
  function paintBoard() {
    var list = shown(), box = $('iBody');
    if (!box) return;
    if (I.layout === 'list') {
      var s = list.slice().sort(function (a, b) { return I.sort === 'votes' ? b.votes - a.votes || b.createdAt - a.createdAt : b.createdAt - a.createdAt; });
      box.innerHTML = s.length ? '<div class="wi-list">' + s.map(function (i) { return '<div class="wi-row" data-id="' + esc(i.id) + '"><span class="wi-dot c-' + i.color + '"></span><div class="min-w-0 flex-1"><b class="block truncate text-sm">' + esc(i.title) + '</b><span class="text-xs text-white/45">' + esc(i.authorEmail ? WS.who(i.authorEmail) : 'someone') + ' · ' + WS.ago(i.createdAt) + ' · ' + STATUS[i.status] + '</span></div><button type="button" class="wi-vote ' + (i.voted ? 'on' : '') + '" style="color:' + (i.voted ? '#fff' : '#e5e7eb') + ';border-color:rgba(255,255,255,.25);background:' + (i.voted ? '#6366f1' : 'rgba(255,255,255,.06)') + '" data-vote="' + esc(i.id) + '" aria-pressed="' + i.voted + '">▲ ' + i.votes + '</button><span class="text-xs text-white/45">💬 ' + i.comments + '</span></div>'; }).join('') + '</div>' : empty();
      return;
    }
    if (!list.length) { box.innerHTML = empty(); return; }
    box.innerHTML = '<div class="wi-stage" id="iStage"><div class="wi-plane" id="iPlane" style="transform:scale(' + I.zoom + ')">' + list.map(note).join('') + '</div>' +
      '<div class="wi-hint">Drag a note to move it. Double-click empty space to add one.</div></div>' +
      '<div class="wi-zoom" style="position:relative;float:right;margin:-52px 14px 0 0;z-index:5"><button class="btn btn-ghost btn-sm" data-zoom="-0.2" aria-label="Zoom out">−</button><button class="btn btn-ghost btn-sm" data-zoom="0" aria-label="Reset zoom">' + Math.round(I.zoom * 100) + '%</button><button class="btn btn-ghost btn-sm" data-zoom="0.2" aria-label="Zoom in">+</button></div>';
  }
  function empty() { return WS.emptyState('ideas', 'No ideas here yet', canEdit() ? 'Add the first sticky. Anyone in the team can vote, comment and turn the best ones into posts.' : 'Nothing has been added yet.', canEdit() ? '<button class="btn btn-white btn-sm mt-4" data-add="1">Add an idea</button>' : ''); }
  function shell() {
    var chips = [['all', 'Active']].concat(Object.keys(STATUS).map(function (k) { return [k, STATUS[k]]; }));
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Ideas</h1><p class="ws-sub">A shared board for what to post about. Vote for what is good; turn it into a post when it is ready.</p></div>' + (canEdit() ? '<button class="btn btn-white" data-add="1">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' Add idea</button>' : '') + '</div>' +
      '<div class="wi-bar"><span class="ws-seg" role="group"><button data-layout="board" aria-pressed="' + (I.layout === 'board') + '">Board</button><button data-layout="list" aria-pressed="' + (I.layout === 'list') + '">List</button></span><span class="ws-seg" role="group">' + chips.map(function (c) { return '<button data-filter="' + c[0] + '" aria-pressed="' + (I.filter === c[0]) + '">' + c[1] + '</button>'; }).join('') + '</span>' +
      (I.layout === 'list' ? '<select class="field !w-auto !py-1.5 text-sm" id="iSort" aria-label="Sort"><option value="votes"' + (I.sort === 'votes' ? ' selected' : '') + '>Most votes</option><option value="new"' + (I.sort === 'new' ? ' selected' : '') + '>Newest</option></select>' : '') + '</div><div id="iBody"></div>';
    paintBoard();
  }

  // ── adding
  function addModal(at) {
    var pane = WS.modal('<h3 class="text-lg font-semibold">New idea</h3><form id="iForm" class="ws-form" autocomplete="off"><label>Title<input id="iTitle" class="field w-full" maxlength="120" placeholder="e.g. Behind-the-scenes reel" autofocus /></label><label>Details (optional)<textarea id="iBody2" class="field w-full" rows="4" maxlength="2000" placeholder="What is it, why would it work?"></textarea></label><label>Colour<span class="wi-swatches" id="iSw">' + COLORS.map(function (c, k) { return '<button type="button" class="c-' + c + '" data-c="' + c + '" aria-pressed="' + (k === 0) + '" aria-label="' + c + '"></button>'; }).join('') + '</span></label><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Add to the board</button></div></form>');
    var color = 'yellow';
    pane.querySelector('#iSw').addEventListener('click', function (e) { var b = e.target.closest('[data-c]'); if (!b) return; color = b.getAttribute('data-c'); [].forEach.call(pane.querySelectorAll('#iSw button'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); });
    pane.querySelector('#iForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var p = at || slot();
      WS.api('POST', '/api/cowork/ideas', { title: $('iTitle').value, body: $('iBody2').value, color: color, x: p.x, y: p.y }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not add.', true); WS.close(); WS.toast('Added to the board.'); load().then(function () { I.filter = I.filter === 'archived' ? 'all' : I.filter; shell(); }); });
    });
  }

  // ── one idea
  function openIdea(id) {
    WS.api('GET', '/api/cowork/ideas?id=' + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) return WS.toast(r.error || 'Not available.', true);
      var i = r.data.idea, cm = r.data.comments, mine = WS.S.role === 'owner' || i.authorId === WS.S.meId, ed = canEdit();
      var html = '<div class="flex items-start justify-between gap-3"><span class="ws-chip ' + (i.status === 'used' ? 'ok' : i.status === 'planned' ? 'acc' : '') + '">' + STATUS[i.status] + '</span><button class="btn btn-ghost btn-sm" data-close="1" aria-label="Close">' + WS.icon('x', 'inline h-4 w-4') + '</button></div>' +
        (mine && ed ? '<form id="iEdit" class="ws-form" autocomplete="off"><label>Title<input id="eTitle" class="field w-full" maxlength="120" value="' + esc(i.title) + '" /></label><label>Details<textarea id="eBody" class="field w-full" rows="5" maxlength="2000">' + esc(i.body) + '</textarea></label><label>Colour<span class="wi-swatches" id="eSw">' + COLORS.map(function (c) { return '<button type="button" class="c-' + c + '" data-c="' + c + '" aria-pressed="' + (c === i.color) + '" aria-label="' + c + '"></button>'; }).join('') + '</span></label><button class="btn btn-ghost btn-sm mt-3" type="submit">Save changes</button></form>' :
          '<h2 class="mt-3 text-xl font-semibold">' + esc(i.title) + '</h2><p class="mt-2 whitespace-pre-wrap text-sm text-white/70">' + esc(i.body || 'No details.') + '</p>') +
        '<p class="mt-3 text-xs text-white/40">' + esc(i.authorEmail || 'someone who left') + ' · ' + WS.ago(i.createdAt) + '</p>' +
        '<div class="mt-4 flex flex-wrap items-center gap-2"><button class="btn btn-' + (i.voted ? 'white' : 'ghost') + ' btn-sm" data-vote="' + esc(i.id) + '">▲ ' + i.votes + (i.voted ? ' voted' : ' vote') + '</button>' +
        (ed ? '<select id="eStatus" class="field !w-auto !py-1.5 text-xs" aria-label="Status">' + Object.keys(STATUS).map(function (k) { return '<option value="' + k + '"' + (k === i.status ? ' selected' : '') + '>' + STATUS[k] + '</option>'; }).join('') + '</select>' : '') + '</div>' +
        (ed ? '<div class="mt-3 flex flex-wrap gap-2"><button class="btn btn-white btn-sm" data-topost="' + esc(i.id) + '">' + (i.itemId ? 'Open the draft post' : 'Turn into a post') + '</button>' + (WS.sections.some(function (s) { return s.id === 'map'; }) ? '<button class="btn btn-ghost btn-sm" data-tomap="' + esc(i.id) + '">Add to the mind map</button>' : '') + (mine ? '<button class="btn btn-ghost btn-sm" data-del="' + esc(i.id) + '">Delete</button>' : '') + '</div>' : '') +
        '<h3 class="ws-h2 mt-6">Comments</h3>' + (cm.length ? cm.map(function (c) { return '<div class="ws-comment"><b class="text-white/85">' + esc(c.authorEmail ? WS.who(c.authorEmail) : 'someone') + '</b> <span class="text-white/35">' + WS.ago(c.createdAt) + '</span><br>' + esc(c.body) + '</div>'; }).join('') : '<p class="text-sm text-white/40">No comments yet.</p>') +
        '<form id="iCom" class="mt-3 flex gap-2"><input id="cText" class="field min-w-0 flex-1" maxlength="600" placeholder="Add to the discussion" aria-label="Comment" /><button class="btn btn-ghost btn-sm" type="submit">Send</button></form>';
      var pane = WS.drawer(html);
      var color = i.color, sw = pane.querySelector('#eSw');
      if (sw) sw.addEventListener('click', function (e) { var b = e.target.closest('[data-c]'); if (!b) return; color = b.getAttribute('data-c'); [].forEach.call(sw.querySelectorAll('button'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); });
      var ef = pane.querySelector('#iEdit');
      if (ef) ef.addEventListener('submit', function (e) { e.preventDefault(); WS.api('PATCH', '/api/cowork/ideas', { id: i.id, title: $('eTitle').value, body: $('eBody').value, color: color, was: { title: i.title, body: i.body, color: i.color } }).then(function (x) { if (!x.ok) return WS.toast(x.error || 'Could not save.', true); WS.toast('Saved.'); load().then(function () { paintBoard(); openIdea(i.id); }); }); });
      var st = pane.querySelector('#eStatus');
      if (st) st.addEventListener('change', function () { WS.api('PATCH', '/api/cowork/ideas', { id: i.id, status: st.value }).then(function (x) { if (!x.ok) return WS.toast(x.error || 'Could not change.', true); load().then(paintBoard); }); });
      pane.querySelector('#iCom').addEventListener('submit', function (e) { e.preventDefault(); var v = $('cText').value.trim(); if (!v) return; WS.api('POST', '/api/cowork/ideas', { action: 'comment', id: i.id, body: v }).then(function (x) { if (!x.ok) return WS.toast(x.error || 'Could not comment.', true); load().then(paintBoard); openIdea(i.id); }); });
      pane.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('[data-vote],[data-topost],[data-tomap],[data-del]') : null; if (!t) return;
        if (t.hasAttribute('data-vote')) return vote(i.id).then(function () { openIdea(i.id); });
        if (t.hasAttribute('data-topost')) return WS.api('POST', '/api/cowork/ideas', { action: 'to_post', id: i.id }).then(function (x) { if (!x.ok) return WS.toast(x.error || 'Could not make the draft.', true); WS.toast('A draft post was made. Nothing is sent.'); WS.refresh(); WS.go('posts', x.data.itemId); });
        if (t.hasAttribute('data-tomap')) return WS.api('POST', '/api/cowork/map', { action: 'node', ideaId: i.id, x: Math.round(i.x / 2), y: Math.round(i.y / 2) }).then(function (x) { if (!x.ok) return WS.toast(x.error || 'Could not add.', true); WS.toast('Added to the mind map.'); WS.go('map'); });
        WS.confirm('Delete this idea?', 'Its votes and comments go with it.', 'Delete').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/ideas?id=' + encodeURIComponent(i.id)).then(function (x) { if (!x.ok) return WS.toast(x.error || 'Could not delete.', true); WS.close(); load().then(shell); }); });
      });
    });
  }
  function vote(id) { return WS.api('POST', '/api/cowork/ideas', { action: 'vote', id: id }).then(function (r) { if (!r.ok) WS.toast(r.error || 'Could not vote.', true); return load().then(paintBoard); }); }

  // ── dragging stickies (pointer events: mouse, pen and touch)
  function wire() {
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-add],[data-layout],[data-filter],[data-zoom],[data-vote],.wi-row') : null;
      if (!t) return;
      if (t.hasAttribute('data-vote')) { e.stopPropagation(); return vote(t.getAttribute('data-vote')); }
      if (t.hasAttribute('data-add')) return addModal();
      if (t.hasAttribute('data-layout')) { I.layout = t.getAttribute('data-layout'); return shell(); }
      if (t.hasAttribute('data-filter')) { I.filter = t.getAttribute('data-filter'); return shell(); }
      if (t.hasAttribute('data-zoom')) { var d = Number(t.getAttribute('data-zoom')); I.zoom = d === 0 ? 1 : Math.max(0.4, Math.min(1.6, Math.round((I.zoom + d) * 10) / 10)); return paintBoard(); }
      if (t.classList.contains('wi-row')) openIdea(t.getAttribute('data-id'));
    });
    view.addEventListener('change', function (e) { if (e.target.id === 'iSort') { I.sort = e.target.value; paintBoard(); } });
    view.addEventListener('dblclick', function (e) {
      var st = $('iStage'); if (!st || !canEdit() || e.target.closest('.wi-note')) return;
      var r = $('iPlane').getBoundingClientRect(); addModal({ x: Math.round((e.clientX - r.left) / I.zoom - 110), y: Math.round((e.clientY - r.top) / I.zoom - 40) });
    });
    view.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('wi-note')) openIdea(e.target.getAttribute('data-id')); });
    view.addEventListener('pointerdown', function (e) {
      var n = e.target.closest ? e.target.closest('.wi-note') : null;
      if (!n || e.target.closest('[data-vote]') || e.button > 0) return;
      var idea = I.ideas.filter(function (x) { return x.id === n.getAttribute('data-id'); })[0]; if (!idea) return;
      drag = { n: n, idea: idea, sx: e.clientX, sy: e.clientY, ox: idea.x, oy: idea.y, moved: false, may: canEdit() };
      try { n.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    });
    view.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = (e.clientX - drag.sx) / I.zoom, dy = (e.clientY - drag.sy) / I.zoom;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!drag.may) return;
      drag.moved = true; drag.n.classList.add('drag'); drag.n.style.transition = 'none';
      drag.idea.x = Math.max(0, Math.round(drag.ox + dx)); drag.idea.y = Math.max(0, Math.round(drag.oy + dy));
      drag.n.style.left = drag.idea.x + 'px'; drag.n.style.top = drag.idea.y + 'px'; drag.n.style.transform = 'rotate(0deg) scale(1.04)'; WS.live.node = drag.idea.id; WS.live.nx = drag.idea.x; WS.live.ny = drag.idea.y;
    });
    function end() {
      if (!drag) return; var d = drag; drag = null; WS.live.node = ''; d.n.classList.remove('drag'); d.n.style.transform = 'rotate(' + tilt(d.idea.id) + 'deg)';
      if (!d.moved) return openIdea(d.idea.id);
      WS.api('PATCH', '/api/cowork/ideas', { id: d.idea.id, x: d.idea.x, y: d.idea.y }).then(function (r) { if (!r.ok) { WS.toast(r.error || 'Could not move it.', true); load().then(paintBoard); } });
    }
    view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end);
  }

  WS.register({
    id: 'ideas', label: 'Ideas', icon: 'ideas', order: 20,
    render: function (v, sub) { WS.live.surface = SURF; view = v; I.ideas = []; shell(); wire(); load().then(function () { shell(); if (/^[0-9a-f-]{36}$/.test(sub[0] || '')) openIdea(sub[0]); }); },
    update: function () { if (view && !drag && !$('ws-pane')) load().then(paintBoard); }
  });
})();
