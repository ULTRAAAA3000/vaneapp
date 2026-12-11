(function () {
  'use strict';
  // What works: the few honest findings from the owner's results, each one a click away from a task for a person
  // or a line in the team playbook. Nothing here posts anything.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var D = null;
  var CONF = { high: 'ok', medium: 'acc', low: '' };
  var canAct = function () { return WS.can('edit') && !WS.S.frozen; };

  function card(i, k) {
    return '<div class="wp-card" style="animation-delay:' + Math.min(k * 60, 300) + 'ms"><div class="flex flex-wrap items-center gap-2"><span class="ws-chip ' + (CONF[i.confidence] || '') + '">' + esc(i.confidence) + ' confidence</span><span class="text-xs text-white/40">' + i.n + ' posts vs ' + i.nRest + ' others</span></div>' +
      '<h3 class="mt-2 text-base font-semibold leading-snug">' + esc(i.claim) + '</h3><p class="mt-1 text-sm text-white/60">' + esc(i.suggestion) + '</p>' +
      (i.evidence && i.evidence.length ? '<details class="mt-3 text-xs text-white/55"><summary class="cursor-pointer select-none hover:text-white/80">See the posts behind it</summary><ul class="mt-2 space-y-1.5">' + i.evidence.slice(0, 5).map(function (e) { return '<li class="rounded-lg bg-white/5 px-3 py-2">' + esc(e.snippet) + ' <span class="text-white/35">· ' + e.reactions + ' reactions</span></li>'; }).join('') + '</ul></details>' : '') +
      (canAct() ? '<div class="mt-4 flex flex-wrap gap-2"><button class="btn btn-white btn-sm" data-task="' + esc(i.id) + '">Make a task</button><button class="btn btn-ghost btn-sm" data-keep="' + esc(i.id) + '">Keep in playbook</button></div>' : '') + '</div>';
  }
  function playbook() {
    var pb = D.playbook || [];
    if (D.playbookHidden) return '<h2 class="ws-h2 mt-8">Team playbook</h2><p class="text-sm text-white/45">The playbook is built from the owner\u2019s Analytics. It is shown to people who may open Analytics and see every channel.</p>';
    return '<h2 class="ws-h2 mt-8">Team playbook</h2>' + (pb.length ? '<div class="grid gap-3 md:grid-cols-2">' + pb.map(function (p) { return '<div class="wp-card"><div class="flex items-start justify-between gap-2"><b class="text-sm leading-snug">' + esc(p.claim) + '</b>' + (canAct() ? '<button class="text-xs text-white/40 hover:text-rose-300" data-drop="' + esc(p.id) + '" aria-label="Remove">✕</button>' : '') + '</div><p class="mt-1 text-sm text-white/55">' + esc(p.advice) + '</p><p class="mt-2 text-xs text-white/35">' + p.n + ' posts · ' + esc(p.confidence) + ' confidence' + (p.savedByEmail ? ' · kept by ' + esc(p.savedByEmail.split('@')[0]) : '') + '</p></div>'; }).join('') + '</div>'
      : '<p class="text-sm text-white/45">What the team has learned and agreed to keep doing will collect here, so nobody has to rediscover it.</p>');
  }
  function paint() {
    var box = $('fBody'); if (!box) return;
    var head;
    if (!D.canSee) head = '<p class="text-sm text-white/55">Findings are for owners and editors. The playbook below is for people who may open Analytics.</p>';
    else if (D.pro === false) head = WS.emptyState('spark', 'Findings need Analytics Pro', 'Findings compare your posts honestly, and they run on the owner’s Analytics Pro plan.', WS.S.role === 'owner' ? '<a class="btn btn-white btn-sm mt-4" href="' + WS.productUrl('analytics') + '?from=workspace#plans">See the plans</a>' : '');
    else if (!D.findings || !D.findings.enough || !D.findings.insights.length) head = '<div class="wp-card"><b>Not enough yet</b><p class="mt-1 text-sm text-white/55">' + esc(D.findings ? D.findings.note || 'Nothing stands out clearly yet. That is an honest answer: a pattern is only shown when it is clear and rests on enough posts.' : 'No results to read yet.') + '</p>' + (D.findings ? '<div class="wp-meter"><i style="width:' + Math.min(100, Math.round(D.findings.measured / D.findings.need * 100)) + '%"></i></div><p class="mt-1 text-xs text-white/35">' + D.findings.measured + ' of about ' + D.findings.need + ' posts with results</p>' : '') + '</div>';
    else head = '<div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">' + D.findings.insights.map(card).join('') + '</div><p class="mt-3 text-xs text-white/35">' + D.findings.checked + ' comparisons were checked to find these, so a pattern that is only luck is unlikely to make the list. It is a signal, not a promise.</p>';
    box.innerHTML = head + playbook();
  }
  function shell() { view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">What works</h1><p class="ws-sub">A few findings from your own results, with the numbers behind them. Turn one into a task, or keep it where the whole team can see it.</p></div></div><div id="fBody"><div class="ws-skel h-40"></div></div>'; }
  function load() { return WS.api('GET', '/api/cowork/insights').then(function (r) { if (r.ok) { D = r.data; paint(); } else if ($('fBody')) $('fBody').innerHTML = WS.emptyState('spark', 'Not available', r.error || 'Please try again in a moment.'); }); }
  function taskModal(id) {
    var pane = WS.modal('<h3 class="text-lg font-semibold">Make a task</h3><p class="mt-1 text-sm text-white/55">It lands on the Tasks board with the finding and its numbers in the notes.</p><form id="fForm" class="ws-form"><div class="grid gap-3 sm:grid-cols-2"><label>Who<select id="fWho" class="field w-full"><option value="">Nobody yet</option>' + WS.S.members.map(function (m) { return '<option value="' + esc(m.userId) + '">' + esc(m.name || m.email) + '</option>'; }).join('') + '</select></label><label>Due<input id="fDue" type="date" class="field w-full" /></label></div><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Create task</button></div></form>');
    pane.querySelector('#fForm').addEventListener('submit', function (e) { e.preventDefault(); WS.api('POST', '/api/cowork/insights', { action: 'task', insightId: id, assigneeId: $('fWho').value || null, due: $('fDue').value || null }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not make it.', true); WS.close(); WS.toast('Task added.'); WS.go('tasks'); }); });
  }
  function wire() {
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-task],[data-keep],[data-drop]') : null; if (!t) return;
      if (t.hasAttribute('data-task')) return taskModal(t.getAttribute('data-task'));
      if (t.hasAttribute('data-keep')) return WS.api('POST', '/api/cowork/insights', { action: 'keep', insightId: t.getAttribute('data-keep') }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not keep it.', true); WS.toast('Kept in the playbook.'); load(); });
      WS.api('DELETE', '/api/cowork/insights?id=' + encodeURIComponent(t.getAttribute('data-drop'))).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not remove.', true); load(); });
    });
  }
  WS.register({ id: 'insights', label: 'What works', icon: 'spark', order: 40, render: function (v) { view = v; D = null; shell(); wire(); load(); } });
})();
