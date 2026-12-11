/* Workspace search: Ctrl/Cmd+K or "/" or the Search button. Looks through posts, ideas, tasks and the library, and opens the match. */
(function () {
  'use strict';
  var WS = window.WS, esc = WS.esc, pane = null, pool = [], loaded = false, sel = 0, shown = [];
  var KIND = { post: 'Post', idea: 'Idea', task: 'Task', snippet: 'Library' };
  function norm(s) { return String(s || '').toLowerCase(); }
  function gather() {
    var out = [];
    WS.S.items.forEach(function (it) { out.push({ kind: 'post', title: String(it.content || '').slice(0, 90), text: it.content, meta: it.status, go: ['posts', it.id] }); });
    return out;
  }
  function loadMore() {
    if (loaded) return Promise.resolve();
    loaded = true;
    var get = function (p) { return WS.api('GET', p).then(function (r) { return r.ok ? r.data : {}; }, function () { return {}; }); };
    return Promise.all([get('/api/cowork/ideas'), get('/api/cowork/tasks'), get('/api/cowork/library')]).then(function (r) {
      (r[0].ideas || []).forEach(function (i) { pool.push({ kind: 'idea', title: i.title, text: i.title + ' ' + (i.body || ''), meta: i.status, go: ['ideas'] }); });
      (r[1].tasks || []).forEach(function (t) { pool.push({ kind: 'task', title: t.title, text: t.title + ' ' + (t.note || ''), meta: t.done ? 'done' : '', go: ['tasks'] }); });
      (r[2].entries || []).forEach(function (e) { pool.push({ kind: 'snippet', title: e.title, text: e.title + ' ' + (e.body || ''), meta: e.kind, go: ['library'] }); });
    });
  }
  function find(q) {
    q = norm(q).trim();
    var all = gather().concat(pool);
    if (!q) return all.slice(0, 8);
    var words = q.split(/\s+/);
    return all.filter(function (x) { var t = norm(x.text); return words.every(function (w) { return t.indexOf(w) !== -1; }); })
      .sort(function (a, b) { return (norm(b.title).indexOf(q) !== -1 ? 1 : 0) - (norm(a.title).indexOf(q) !== -1 ? 1 : 0); }).slice(0, 12);
  }
  function list() {
    var q = pane.querySelector('#wsq').value;
    shown = find(q); if (sel >= shown.length) sel = 0;
    pane.querySelector('#wsqList').innerHTML = shown.length ? shown.map(function (x, i) {
      return '<button type="button" class="ws-sr' + (i === sel ? ' on' : '') + '" data-i="' + i + '"><span class="ws-sr-k">' + KIND[x.kind] + '</span><span class="ws-sr-t">' + esc(x.title || '(empty)') + '</span>' + (x.meta ? '<span class="ws-sr-m">' + esc(x.meta) + '</span>' : '') + '</button>';
    }).join('') : '<p class="ws-sr-none">Nothing found.</p>';
  }
  function pick(i) { var x = shown[i]; if (!x) return; WS.close(); WS.go(x.go[0], x.go[1]); }
  WS.search = function () {
    if (!WS.S.ready || document.getElementById('ws-pane')) return;
    sel = 0;
    pane = WS.modal('<h2 class="ws-sr-h">Search</h2><input id="wsq" class="ws-sr-in" type="search" autocomplete="off" placeholder="Search posts, ideas, tasks, library…" aria-label="Search"><div id="wsqList" class="ws-sr-list" role="listbox"></div><p class="ws-sr-hint">↑ ↓ to move · Enter to open · Esc to close</p>');
    pane.classList.add('ws-sr-pane');
    list();
    loadMore().then(function () { if (document.getElementById('wsqList')) list(); });
    pane.addEventListener('input', function () { sel = 0; list(); });
    pane.addEventListener('click', function (e) { var b = e.target.closest('[data-i]'); if (b) pick(+b.getAttribute('data-i')); });
    pane.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length; list(); var on = pane.querySelector('.ws-sr.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' }); } }
      else if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
    });
  };
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || '')) || e.target.isContentEditable;
    if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); WS.search(); }
    else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); WS.search(); }
  });
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-search]')) { var s = document.getElementById('wsSide'); if (s) s.classList.remove('open'); var c = document.getElementById('wsScrim'); if (c) c.classList.remove('open'); WS.search(); } });
})();
