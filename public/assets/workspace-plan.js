(function () {
  'use strict';
  // Plan: one calendar for posts, tasks and campaigns, with goals beside it.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var COLORS = { violet: '#a78bfa', blue: '#60a5fa', green: '#4ade80', yellow: '#fbbf24', pink: '#f472b6', orange: '#fb923c' };
  var P = { campaigns: [], goals: [], tasks: [], month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), show: { posts: true, tasks: true } };
  var canEdit = function () { return WS.can('edit') && !WS.S.frozen; };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var key = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var camp = function (id) { return P.campaigns.filter(function (c) { return c.id === id; })[0]; };

  function load() {
    return Promise.all([WS.api('GET', '/api/cowork/plan'), WS.api('GET', '/api/cowork/tasks')]).then(function (r) { if (r[0].ok) { P.campaigns = r[0].data.campaigns; P.goals = r[0].data.goals; } if (r[1].ok) P.tasks = r[1].data.tasks; });
  }
  function calendar() {
    var m = P.month, y = m.getFullYear(), mo = m.getMonth(), first = new Date(y, mo, 1), start = new Date(y, mo, 1 - ((first.getDay() + 6) % 7)), tk = key(new Date()), cells = [], i, by = {}, tby = {};
    (WS.S.items || []).forEach(function (it) { if (it.scheduledAt && P.show.posts) { var k = key(new Date(it.scheduledAt * 1000)); (by[k] = by[k] || []).push(it); } });
    P.tasks.forEach(function (t) { if (t.due && P.show.tasks && t.status !== 'done') (tby[t.due] = tby[t.due] || []).push(t); });
    for (i = 0; i < 42; i++) cells.push(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    return '<div class="mb-3 flex flex-wrap items-center justify-between gap-2"><b class="text-sm">' + m.toLocaleDateString([], { month: 'long', year: 'numeric' }) + '</b><span class="flex flex-wrap items-center gap-2"><span class="ws-seg" role="group"><button data-show="posts" aria-pressed="' + P.show.posts + '">Posts</button><button data-show="tasks" aria-pressed="' + P.show.tasks + '">Tasks</button></span><button class="btn btn-ghost btn-sm" data-month="-1" aria-label="Previous month">‹</button><button class="btn btn-ghost btn-sm" data-month="0">Today</button><button class="btn btn-ghost btn-sm" data-month="1" aria-label="Next month">›</button></span></div>' +
      '<div class="ws-month">' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (w) { return '<div class="ws-dow">' + w + '</div>'; }).join('') + cells.map(function (c) {
        var k = key(c), its = by[k] || [], ts = tby[k] || [], cs = P.campaigns.filter(function (x) { return x.starts <= k && k <= x.ends; });
        return '<div class="ws-day' + (c.getMonth() !== mo ? ' out' : '') + (k === tk ? ' today' : '') + '"' + (canEdit() ? ' data-day="' + k + '"' : '') + '><span class="text-white/50">' + c.getDate() + '</span>' +
          cs.map(function (x) { return '<span class="wp-bar" style="--cc:' + (COLORS[x.color] || COLORS.violet) + '" title="' + esc(x.name) + '"></span>'; }).join('') +
          its.slice(0, 2).map(function (it) { return '<button type="button" data-post="' + esc(it.id) + '" title="' + esc(it.content.slice(0, 80)) + '">' + esc(it.content.slice(0, 40)) + '</button>'; }).join('') +
          ts.slice(0, 2).map(function (t) { return '<button type="button" class="wp-task" data-task="' + esc(t.id) + '" title="' + esc(t.title) + '">✓ ' + esc(t.title) + '</button>'; }).join('') +
          (its.length + ts.length > 4 ? '<span class="mt-1 block text-white/40">+' + (its.length + ts.length - 4) + '</span>' : '') + '</div>';
      }).join('') + '</div>';
  }
  function side() {
    return '<div class="wp-card"><div class="flex items-center justify-between"><h2 class="ws-h2 !mb-0">Campaigns</h2>' + (canEdit() ? '<button class="btn btn-ghost btn-sm" data-newc="1">+ Add</button>' : '') + '</div>' +
      (P.campaigns.length ? P.campaigns.map(function (c) { return '<button type="button" class="mt-3 flex w-full items-center gap-3 text-left" data-editc="' + esc(c.id) + '"><span class="wi-dot" style="background:' + (COLORS[c.color] || COLORS.violet) + '"></span><span class="min-w-0 flex-1"><b class="block truncate text-sm font-medium">' + esc(c.name) + '</b><span class="text-xs text-white/45">' + esc(c.starts) + ' → ' + esc(c.ends) + '</span></span></button>'; }).join('') : '<p class="mt-3 text-sm text-white/40">A campaign is a named stretch of the calendar, like “Winter menu”. It shows as a coloured line on the days it runs.</p>') + '</div>' +
      '<div class="wp-card"><div class="flex items-center justify-between"><h2 class="ws-h2 !mb-0">Goals</h2>' + (canEdit() ? '<button class="btn btn-ghost btn-sm" data-newg="1">+ Add</button>' : '') + '</div>' +
      (P.goals.length ? P.goals.map(function (g) { var pc = g.target ? Math.min(100, Math.round(g.current / g.target * 100)) : 0, c = g.campaignId && camp(g.campaignId); return '<button type="button" class="mt-4 block w-full text-left" data-editg="' + esc(g.id) + '"><span class="flex items-baseline justify-between gap-2"><b class="truncate text-sm font-medium">' + esc(g.title) + '</b><span class="text-xs text-white/55">' + g.current + ' / ' + g.target + ' ' + esc(g.unit) + '</span></span><span class="wp-meter"><i style="width:' + pc + '%"></i></span><span class="mt-1 block text-xs text-white/40">' + pc + '%' + (g.due ? ' · by ' + esc(g.due) : '') + (c ? ' · ' + esc(c.name) : '') + '</span></button>'; }).join('') : '<p class="mt-3 text-sm text-white/40">A goal is a number to reach, like “20 posts in December”. Update the progress as you go.</p>') + '</div>';
  }
  function paint() { var b = $('pBody2'); if (b) b.innerHTML = '<div class="wp-grid"><div>' + calendar() + '</div><div>' + side() + '</div></div>'; }
  function shell() {
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Plan</h1><p class="ws-sub">Posts, tasks and campaigns on one calendar, with the goals you are working towards.</p></div></div><div id="pBody2"></div>';
    paint();
  }

  function campForm(c) {
    var color = c ? c.color : 'violet', t = key(new Date());
    var pane = WS.modal('<h3 class="text-lg font-semibold">' + (c ? 'Campaign' : 'New campaign') + '</h3><form id="cForm" class="ws-form" autocomplete="off"><label>Name<input id="cName" class="field w-full" maxlength="80" value="' + esc(c ? c.name : '') + '" autofocus /></label><div class="grid gap-3 sm:grid-cols-2"><label>Starts<input id="cFrom" type="date" class="field w-full" value="' + esc(c ? c.starts : t) + '" /></label><label>Ends<input id="cTo" type="date" class="field w-full" value="' + esc(c ? c.ends : t) + '" /></label></div><label>Note<input id="cNote" class="field w-full" maxlength="2000" value="' + esc(c ? c.note : '') + '" /></label><label>Colour<span class="wi-swatches" id="cSw">' + Object.keys(COLORS).map(function (k) { return '<button type="button" data-c="' + k + '" style="background:' + COLORS[k] + '" aria-pressed="' + (k === color) + '" aria-label="' + k + '"></button>'; }).join('') + '</span></label><div class="mt-5 flex flex-wrap justify-between gap-2"><span>' + (c ? '<button type="button" class="btn btn-ghost btn-sm" id="cDel">Delete</button>' : '') + '</span><span class="flex gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Save</button></span></div></form>');
    pane.querySelector('#cSw').addEventListener('click', function (e) { var b = e.target.closest('[data-c]'); if (!b) return; color = b.getAttribute('data-c'); [].forEach.call(pane.querySelectorAll('#cSw button'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); });
    pane.querySelector('#cForm').addEventListener('submit', function (e) { e.preventDefault(); var body = { kind: 'campaign', name: $('cName').value, starts: $('cFrom').value, ends: $('cTo').value, note: $('cNote').value, color: color }; if (c) body.id = c.id; WS.api(c ? 'PATCH' : 'POST', '/api/cowork/plan', body).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.close(); load().then(paint); }); });
    var d = pane.querySelector('#cDel'); if (d) d.addEventListener('click', function () { WS.confirm('Delete this campaign?', 'Its goals and tasks stay, just not linked to it.', 'Delete').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/plan?kind=campaign&id=' + encodeURIComponent(c.id)).then(function () { WS.close(); load().then(paint); }); }); });
  }
  function goalForm(g) {
    var pane = WS.modal('<h3 class="text-lg font-semibold">' + (g ? 'Goal' : 'New goal') + '</h3><form id="gForm" class="ws-form" autocomplete="off"><label>Goal<input id="gTitle" class="field w-full" maxlength="80" placeholder="e.g. Publish 20 posts" value="' + esc(g ? g.title : '') + '" autofocus /></label><div class="grid gap-3 sm:grid-cols-3"><label>Target<input id="gTarget" type="number" min="0" class="field w-full" value="' + (g ? g.target : '') + '" /></label><label>So far<input id="gCur" type="number" min="0" class="field w-full" value="' + (g ? g.current : 0) + '" /></label><label>Unit<input id="gUnit" class="field w-full" maxlength="24" placeholder="posts" value="' + esc(g ? g.unit : '') + '" /></label></div><div class="grid gap-3 sm:grid-cols-2"><label>By<input id="gDue" type="date" class="field w-full" value="' + esc(g && g.due ? g.due : '') + '" /></label><label>Campaign<select id="gCamp" class="field w-full"><option value="">None</option>' + P.campaigns.map(function (c) { return '<option value="' + esc(c.id) + '"' + (g && g.campaignId === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label></div><div class="mt-5 flex flex-wrap justify-between gap-2"><span>' + (g ? '<button type="button" class="btn btn-ghost btn-sm" id="gDel">Delete</button>' : '') + '</span><span class="flex gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Save</button></span></div></form>');
    pane.querySelector('#gForm').addEventListener('submit', function (e) { e.preventDefault(); var body = { kind: 'goal', title: $('gTitle').value, target: Number($('gTarget').value), current: Number($('gCur').value || 0), unit: $('gUnit').value, due: $('gDue').value || null, campaignId: $('gCamp').value || null }; if (g) body.id = g.id; WS.api(g ? 'PATCH' : 'POST', '/api/cowork/plan', body).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.close(); load().then(paint); }); });
    var d = pane.querySelector('#gDel'); if (d) d.addEventListener('click', function () { WS.confirm('Delete this goal?', '', 'Delete').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/plan?kind=goal&id=' + encodeURIComponent(g.id)).then(function () { WS.close(); load().then(paint); }); }); });
  }
  function wire() {
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-show],[data-month],[data-post],[data-task],[data-newc],[data-editc],[data-newg],[data-editg]') : null;
      if (!t) { var day = e.target.closest ? e.target.closest('[data-day]') : null; if (day && canEdit()) { WS.go('posts', 'new'); } return; }
      if (t.hasAttribute('data-show')) { var s = t.getAttribute('data-show'); P.show[s] = !P.show[s]; return paint(); }
      if (t.hasAttribute('data-month')) { var d = Number(t.getAttribute('data-month')), now = new Date(); P.month = d === 0 ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(P.month.getFullYear(), P.month.getMonth() + d, 1); return paint(); }
      if (t.hasAttribute('data-post')) return WS.go('posts', t.getAttribute('data-post'));
      if (t.hasAttribute('data-task')) return WS.go('tasks');
      if (t.hasAttribute('data-newc')) return campForm(null);
      if (t.hasAttribute('data-newg')) return goalForm(null);
      if (t.hasAttribute('data-editc') && canEdit()) return campForm(camp(t.getAttribute('data-editc')));
      if (t.hasAttribute('data-editg') && canEdit()) return goalForm(P.goals.filter(function (g) { return g.id === t.getAttribute('data-editg'); })[0]);
    });
  }
  WS.register({
    id: 'plan', label: 'Plan', icon: 'plan', order: 40,
    render: function (v) { view = v; shell(); wire(); load().then(paint); },
    update: function () { if (view && $('pBody2') && !document.querySelector('.ws-modal,.ws-drawer')) load().then(paint); }
  });
})();
