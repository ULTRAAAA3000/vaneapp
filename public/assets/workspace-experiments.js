(function () {
  'use strict';
  // Experiments: one idea written two ways. Put posts on each side; once they are out, the day-one reactions are compared, honestly.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var X = { list: [] };
  var canEdit = function () { return WS.can('edit') && !WS.S.frozen; };
  var STATE = { hidden: ['', 'Results are not shared with your role'], waiting: ['', 'Waiting for results'], no_difference: ['', 'No clear difference'], leans: ['ok', 'Leans one way'] };

  function side(e, v) {
    var s = e[v];
    return '<div class="rounded-2xl bg-white/5 p-3' + (e.verdict.winner === v ? ' ring-1 ring-emerald-300/50' : '') + '"><div class="flex items-center justify-between gap-2"><b class="text-sm">' + esc(s.label) + '</b>' + (e.verdict.winner === v ? '<span class="ws-chip ok">ahead</span>' : '') + '</div><p class="mt-2 text-2xl font-semibold">' + (s.median === null ? '–' : s.median) + '</p><p class="text-xs text-white/45">typical reactions · ' + s.measured + ' measured of ' + s.posts + ' posts</p></div>';
  }
  function card(e, k) {
    var st = STATE[e.verdict.state];
    return '<div class="wp-card" style="animation-delay:' + Math.min(k * 50, 300) + 'ms"><div class="flex flex-wrap items-start justify-between gap-2"><div class="min-w-0"><b class="block text-base">' + esc(e.name) + '</b>' + (e.question ? '<span class="text-xs text-white/45">' + esc(e.question) + '</span>' : '') + '</div><span class="ws-chip ' + st[0] + '">' + st[1] + '</span></div>' +
      '<div class="mt-3 grid gap-2 sm:grid-cols-2">' + side(e, 'a') + side(e, 'b') + '</div><p class="mt-3 text-sm text-white/65">' + esc(e.verdict.text) + '</p>' +
      (e.items.length ? '<div class="mt-3 grid gap-1.5">' + e.items.map(function (i) { return '<div class="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-1.5 text-xs"><span class="ws-chip ' + (i.variant === 'a' ? '' : 'acc') + '">' + i.variant.toUpperCase() + '</span><button class="min-w-0 flex-1 truncate text-left text-white/70 hover:text-white" data-open="' + esc(i.id) + '">' + esc(i.text) + '</button><span class="text-white/35">' + esc(i.status) + (i.measured ? ' · measured' : '') + '</span>' + (canEdit() ? '<button class="text-white/35 hover:text-rose-300" data-remove="' + esc(i.id) + '" aria-label="Take out">✕</button>' : '') + '</div>'; }).join('') + '</div>' : '') +
      (canEdit() ? '<div class="mt-4 flex gap-2"><button class="btn btn-ghost btn-sm" data-add="' + esc(e.id) + '">Add a post</button><button class="btn btn-ghost btn-sm" data-del="' + esc(e.id) + '">Delete</button></div>' : '') + '</div>';
  }
  function paint() {
    var b = $('xBody'); if (!b) return;
    b.innerHTML = X.list.length ? '<div class="grid gap-3 lg:grid-cols-2">' + X.list.map(card).join('') + '</div><p class="mt-4 max-w-2xl text-xs text-white/35">For a fair test, run both versions on the same channels at similar times, and write them so that only one thing differs. Posts in an experiment go through approval like any other; nothing is posted for you.</p>'
      : WS.emptyState('spark', 'No experiments yet', canEdit() ? 'Pick one question, like “does a picture help?”, write the post both ways a few times, and Vane compares the results when they are in.' : 'Nothing has been started yet.', canEdit() ? '<button class="btn btn-white btn-sm mt-4" data-new="1">Start an experiment</button>' : '');
  }
  function shell() { view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Experiments</h1><p class="ws-sub">Test one thing at a time. You get a straight answer, including “no clear difference”.</p></div>' + (canEdit() ? '<button class="btn btn-white" data-new="1">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' New experiment</button>' : '') + '</div><div id="xBody"><div class="ws-skel h-40"></div></div>'; }
  function load() { return WS.api('GET', '/api/cowork/experiments').then(function (r) { if (r.ok) { X.list = r.data.experiments; paint(); } else if ($('xBody')) $('xBody').innerHTML = WS.emptyState('spark', 'Not available', r.error || 'Please try again in a moment.'); }); }
  function create() {
    var pane = WS.modal('<h3 class="text-lg font-semibold">New experiment</h3><form id="xForm" class="ws-form" autocomplete="off"><label>Name<input id="xName" class="field w-full" maxlength="80" placeholder="Picture or no picture" autofocus /></label><label>The question (optional)<input id="xQ" class="field w-full" maxlength="200" placeholder="Do posts with a picture get more reactions?" /></label><div class="grid gap-3 sm:grid-cols-2"><label>Version A<input id="xA" class="field w-full" maxlength="40" placeholder="Text only" /></label><label>Version B<input id="xB" class="field w-full" maxlength="40" placeholder="With a picture" /></label></div><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Start</button></div></form>');
    pane.querySelector('#xForm').addEventListener('submit', function (e) { e.preventDefault(); WS.api('POST', '/api/cowork/experiments', { name: $('xName').value, question: $('xQ').value, aLabel: $('xA').value, bLabel: $('xB').value }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not start.', true); WS.close(); load(); }); });
  }
  function addPost(id) {
    var used = {}; X.list.forEach(function (e) { e.items.forEach(function (i) { used[i.id] = 1; }); });
    var items = (WS.S.items || []).filter(function (i) { return !used[i.id] && (WS.S.role === 'owner' || i.authorId === WS.S.meId); });
    var e = X.list.filter(function (x) { return x.id === id; })[0];
    var pane = WS.modal('<h3 class="text-lg font-semibold">Add a post</h3><p class="mt-1 text-sm text-white/55">Pick a post from the board and say which version it is. Write the posts first on the Posts board.</p>' + (items.length ? '<form id="xAdd" class="ws-form"><label>Post<select id="xItem" class="field w-full">' + items.map(function (i) { return '<option value="' + esc(i.id) + '">' + esc(i.content.slice(0, 70)) + ' (' + esc(i.status) + ')</option>'; }).join('') + '</select></label><label>Version<select id="xVar" class="field w-full"><option value="a">A · ' + esc(e.a.label) + '</option><option value="b">B · ' + esc(e.b.label) + '</option></select></label><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Add</button></div></form>' : '<p class="mt-4 text-sm text-white/50">You have no free posts to add. <a class="underline" href="#/posts/new" data-close="1">Write one</a> first.</p>'));
    var f = pane.querySelector('#xAdd');
    if (f) f.addEventListener('submit', function (ev) { ev.preventDefault(); WS.api('POST', '/api/cowork/experiments', { action: 'add', experimentId: id, itemId: $('xItem').value, variant: $('xVar').value }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not add.', true); WS.close(); load(); }); });
  }
  function wire() {
    view.addEventListener('click', function (ev) {
      var t = ev.target.closest ? ev.target.closest('[data-new],[data-add],[data-del],[data-remove],[data-open]') : null; if (!t) return;
      if (t.hasAttribute('data-new')) return create();
      if (t.hasAttribute('data-add')) return addPost(t.getAttribute('data-add'));
      if (t.hasAttribute('data-open')) return WS.go('posts', t.getAttribute('data-open'));
      if (t.hasAttribute('data-remove')) return WS.api('POST', '/api/cowork/experiments', { action: 'remove', itemId: t.getAttribute('data-remove') }).then(function () { load(); });
      WS.confirm('Delete this experiment?', 'The posts stay; only the comparison goes.', 'Delete').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/experiments?id=' + encodeURIComponent(t.getAttribute('data-del'))).then(function () { load(); }); });
    });
  }
  WS.register({ id: 'experiments', label: 'Experiments', icon: 'flask', order: 41, render: function (v) { view = v; X.list = []; shell(); wire(); load(); }, update: function () { if (view && $('xBody') && !document.querySelector('.ws-modal,.ws-drawer')) load(); } });
})();
