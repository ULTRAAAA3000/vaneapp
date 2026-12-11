(function () {
  'use strict';
  // Tasks: who does what by when. Three columns; drag a card or tick it off. Everyone sees them; people tick their own.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var COLS = [['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']];
  var T = { tasks: [], me: null, mine: false, campaigns: [] }, dragId = null;
  var canEdit = function () { return WS.can('edit') && !WS.S.frozen; };
  var mayMove = function (t) { return !WS.S.frozen && (canEdit() || t.assigneeId === T.me); };
  var today = function () { var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  function dueHtml(t) {
    if (!t.due) return '';
    var d = today(), cls = t.status !== 'done' && t.due < d ? 'late' : t.status !== 'done' && t.due <= new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) ? 'soon' : '';
    return '<span class="wt-due ' + cls + '">' + new Date(t.due + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' }) + (cls === 'late' ? ' · late' : '') + '</span>';
  }
  function card(t, k) {
    return '<div class="wt-task ' + t.status + '" draggable="' + mayMove(t) + '" data-id="' + esc(t.id) + '" style="animation-delay:' + Math.min(k * 35, 280) + 'ms" tabindex="0">' +
      '<div class="flex items-start gap-2">' + (mayMove(t) ? '<button type="button" class="wt-tick' + (t.status === 'done' ? ' on' : '') + '" data-tick="' + esc(t.id) + '" aria-label="' + (t.status === 'done' ? 'Mark as not done' : 'Mark as done') + '">' + WS.icon('check') + '</button>' : '') + '<b class="min-w-0 flex-1 break-words font-medium">' + esc(t.title) + '</b></div>' +
      '<footer>' + (t.assigneeEmail ? WS.avatar(t.assigneeEmail, 20) + '<span class="truncate">' + esc(WS.who(t.assigneeEmail)) + '</span>' : '<span>Unassigned</span>') + '<span class="ml-auto"></span>' + dueHtml(t) + '</footer></div>';
  }
  function paint() {
    var box = $('tBody'); if (!box) return;
    var list = T.tasks.filter(function (t) { return !T.mine || t.assigneeId === T.me; });
    if (!T.tasks.length) { box.innerHTML = WS.emptyState('tasks', 'No tasks yet', canEdit() ? 'Add what needs doing and who does it. Everyone sees it, and people tick off their own.' : 'Nothing has been assigned yet.', canEdit() ? '<button class="btn btn-white btn-sm mt-4" data-add="1">Add a task</button>' : ''); return; }
    box.innerHTML = '<div class="wt-board">' + COLS.map(function (c) {
      var its = list.filter(function (t) { return t.status === c[0]; });
      return '<section class="ws-col" data-col="' + c[0] + '"><h3>' + c[1] + ' <span>' + its.length + '</span></h3>' + its.map(card).join('') + (its.length ? '' : '<p class="px-2 py-6 text-center text-xs text-white/30">Nothing here</p>') + '</section>';
    }).join('') + '</div>';
  }
  function shell() {
    var open = T.tasks.filter(function (t) { return t.status !== 'done'; }).length, late = T.tasks.filter(function (t) { return t.status !== 'done' && t.due && t.due < today(); }).length;
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Tasks</h1><p class="ws-sub">' + open + ' open' + (late ? ' · <span style="color:var(--ws-bad)">' + late + ' late</span>' : '') + '. Drag a card between columns or tick it off.</p></div>' + (canEdit() ? '<button class="btn btn-white" data-add="1">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' Add task</button>' : '') + '</div>' +
      '<div class="mb-4"><span class="ws-seg" role="group"><button data-mine="0" aria-pressed="' + !T.mine + '">Everyone</button><button data-mine="1" aria-pressed="' + T.mine + '">Mine</button></span></div><div id="tBody"></div>';
    paint();
  }
  function load() {
    return Promise.all([WS.api('GET', '/api/cowork/tasks'), WS.api('GET', '/api/cowork/plan')]).then(function (r) { if (r[0].ok) { T.tasks = r[0].data.tasks; T.me = r[0].data.me; } if (r[1].ok) T.campaigns = r[1].data.campaigns; });
  }
  function move(id, status) {
    var t = T.tasks.filter(function (x) { return x.id === id; })[0]; if (!t || t.status === status || !mayMove(t)) return;
    var old = t.status; t.status = status; paint();
    WS.api('PATCH', '/api/cowork/tasks', { id: id, status: status }).then(function (r) { if (!r.ok) { t.status = old; paint(); WS.toast(r.error || 'Could not move it.', true); } else if (status === 'done') WS.toast('Done. Nice.'); });
  }
  function form(t) {
    var members = WS.S.members, mine = t || {};
    var pane = (t ? WS.drawer : WS.modal)('<h3 class="text-lg font-semibold">' + (t ? 'Task' : 'New task') + '</h3><form id="tForm" class="ws-form" autocomplete="off"><label>What needs doing<input id="tTitle" class="field w-full" maxlength="140" value="' + esc(mine.title || '') + '" autofocus /></label><label>Notes<textarea id="tNotes" class="field w-full" rows="3" maxlength="2000">' + esc(mine.notes || '') + '</textarea></label>' +
      '<div class="grid gap-3 sm:grid-cols-2"><label>Who<select id="tWho" class="field w-full"><option value="">Nobody yet</option>' + members.map(function (m) { return '<option value="' + esc(m.userId) + '"' + (m.userId === mine.assigneeId ? ' selected' : '') + '>' + esc(m.name || m.email) + '</option>'; }).join('') + '</select></label><label>Due<input id="tDue" type="date" class="field w-full" value="' + esc(mine.due || '') + '" /></label></div>' +
      '<label>Campaign<select id="tCamp" class="field w-full"><option value="">None</option>' + T.campaigns.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === mine.campaignId ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label>' +
      '<div class="mt-5 flex flex-wrap justify-between gap-2"><span>' + (t ? '<button type="button" class="btn btn-ghost btn-sm" id="tDel">Delete</button>' : '') + '</span><span class="flex gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">' + (t ? 'Save' : 'Add task') + '</button></span></div></form>');
    pane.querySelector('#tForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var body = { title: $('tTitle').value, notes: $('tNotes').value, assigneeId: $('tWho').value || null, due: $('tDue').value || null, campaignId: $('tCamp').value || null };
      if (t) { body.id = t.id; body.was = { title: t.title, notes: t.notes, assigneeId: t.assigneeId, due: t.due, campaignId: t.campaignId }; }
      WS.api(t ? 'PATCH' : 'POST', '/api/cowork/tasks', body).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.close(); load().then(shell); });
    });
    var del = pane.querySelector('#tDel');
    if (del) del.addEventListener('click', function () { WS.confirm('Delete this task?', 'It is removed for everyone.', 'Delete').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/tasks?id=' + encodeURIComponent(t.id)).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not delete.', true); WS.close(); load().then(shell); }); }); });
  }
  function wire() {
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-add],[data-mine],[data-tick],.wt-task') : null; if (!t) return;
      if (t.hasAttribute('data-add')) return form(null);
      if (t.hasAttribute('data-mine')) { T.mine = t.getAttribute('data-mine') === '1'; return shell(); }
      if (t.hasAttribute('data-tick')) { e.stopPropagation(); var x = T.tasks.filter(function (k) { return k.id === t.getAttribute('data-tick'); })[0]; return x && move(x.id, x.status === 'done' ? 'todo' : 'done'); }
      var task = T.tasks.filter(function (k) { return k.id === t.getAttribute('data-id'); })[0];
      if (!task) return;
      if (canEdit()) form(task); else WS.toast(task.notes || task.title);
    });
    view.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('wt-task')) e.target.click(); });
    view.addEventListener('dragstart', function (e) { var c = e.target.closest ? e.target.closest('.wt-task') : null; if (!c) return; dragId = c.getAttribute('data-id'); c.classList.add('drag'); WS.live.item = dragId; WS.live.dragging = true; try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* ignore */ } });
    view.addEventListener('dragend', function () { dragId = null; WS.live.item = ''; WS.live.dragging = false; [].forEach.call(view.querySelectorAll('.drag,.over'), function (n) { n.classList.remove('drag', 'over'); }); });
    view.addEventListener('dragover', function (e) { var c = e.target.closest ? e.target.closest('.ws-col') : null; if (!c || !dragId) return; e.preventDefault(); c.classList.add('over'); });
    view.addEventListener('dragleave', function (e) { var c = e.target.closest ? e.target.closest('.ws-col') : null; if (c && !c.contains(e.relatedTarget)) c.classList.remove('over'); });
    view.addEventListener('drop', function (e) { var c = e.target.closest ? e.target.closest('.ws-col') : null; if (!c || !dragId) return; e.preventDefault(); c.classList.remove('over'); move(dragId, c.getAttribute('data-col')); });
  }
  WS.register({
    id: 'tasks', label: 'Tasks', icon: 'tasks', order: 30,
    render: function (v) { view = v; T.tasks = []; shell(); wire(); load().then(shell); },
    update: function () { if (view && $('tBody') && !dragId && !document.querySelector('.ws-modal,.ws-drawer')) load().then(function () { if ($('tBody')) shell(); }); }
  });
})();
