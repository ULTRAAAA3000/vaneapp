(function () {
  'use strict';
  // Home: what needs ME, by role; the numbers; a first-steps checklist for the owner; the latest activity.
  var esc = WS.esc;
  var T = { created: 'proposed a post', edited: 'edited a post', submitted: 'sent a post to review', withdrawn: 'withdrew a post', approved: 'approved a post', returned: 'returned a post', scheduled: 'scheduled a post', commented: 'commented', deleted: 'deleted a post', client_approved: 'approved a post (client)', client_returned: 'returned a post (client)', client_commented: 'commented (client)', link_created: 'made a client link', link_revoked: 'revoked a client link' };
  WS.logText = function (l) { return T[l.action] || l.action; };
  var hello = function () { var h = new Date().getHours(); return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
  var count = function (st) { return WS.S.items.filter(function (i) { return i.status === st; }).length; };

  function needs() {
    var S = WS.S, mine = S.items.filter(function (i) { return i.authorId === S.meId; }), out = [];
    if (S.role === 'owner') {
      if (count('review')) out.push(['review', count('review') + ' post' + (count('review') === 1 ? '' : 's') + ' waiting for your decision', 'Review', 'posts/review']);
      if (count('approved')) out.push(['approved', count('approved') + ' approved, ready to schedule', 'Schedule', 'posts/approved']);
    } else if (S.role === 'manager' && count('review')) {
      out.push(['review', count('review') + ' post' + (count('review') === 1 ? '' : 's') + ' waiting for approval', 'Review', 'posts/review']);
    }
    if (S.role === 'editor' || S.role === 'manager') {
      var back = mine.filter(function (i) { return i.status === 'returned'; }).length;
      if (back) out.push(['returned', back + ' of your posts came back with a comment', 'Fix them', 'posts/returned']);
      var dr = mine.filter(function (i) { return i.status === 'draft'; }).length;
      if (dr) out.push(['draft', dr + ' draft' + (dr === 1 ? '' : 's') + ' not sent to review yet', 'Open drafts', 'posts/draft']);
    } else if (S.role !== 'owner' && count('review')) out.push(['review', count('review') + ' post' + (count('review') === 1 ? ' is' : 's are') + ' in review. You can read and comment.', 'Read', 'posts/review']);
    return out;
  }

  function steps(clientsCount) {
    var S = WS.S, list = [
      ['Connect a channel in Vane Post', S.channels.length > 0, WS.productUrl('post'), 'Open Vane Post'],
      ['Propose the first post', S.items.length > 0, '#/posts/new', 'Write']
    ];
    if (!S.solo) { list.splice(1, 0, ['Invite a teammate', S.members.length > 1 || S.invites.length > 0, '#/team', 'Invite']); list.push(['Send a post through review', S.items.some(function (i) { return i.status !== 'draft'; }), '#/posts', 'Open board']); }
    else list.push(['Schedule your first post', S.items.some(function (i) { return i.status === 'scheduled'; }), '#/posts', 'Open board']);
    if (WS.sections.some(function (s) { return s.id === 'clients'; })) list.push(['Add your first client', clientsCount > 0, '#/clients', 'Add']);
    return list;
  }

  // the way from draft to scheduled as one bar: how much is at each step, each part opens that column
  function pipeline() {
    var steps = WS.S.solo ? [['draft', 'Drafts', count('draft') + count('returned'), 'gray'], ['scheduled', 'Scheduled', count('scheduled'), 'blue']]
      : [['draft', 'Drafts', count('draft') + count('returned'), 'gray'], ['review', 'In review', count('review'), 'amber'], ['approved', 'Approved', count('approved'), 'green'], ['scheduled', 'Scheduled', count('scheduled'), 'blue']];
    var total = steps.reduce(function (a, x) { return a + x[2]; }, 0);
    return '<section class="wh-pipe" id="hStats"><div class="wh-pipe-bar">' + steps.map(function (x) { return x[2] ? '<i class="t-' + x[3] + '" style="flex:' + x[2] + '"></i>' : ''; }).join('') + (total ? '' : '<i class="t-gray" style="flex:1;opacity:.3"></i>') + '</div>' +
      '<div class="wh-pipe-steps">' + steps.map(function (x) { return '<a class="wh-step t-' + x[3] + '" href="#/posts"><b data-count="' + x[2] + '">0</b><span>' + x[1] + '</span></a>'; }).join('') + '</div></section>';
  }
  // the next posts that go out, as they will look
  function upcoming() {
    var now = Date.now() / 1000, next = WS.S.items.filter(function (i) { return i.scheduledAt && i.scheduledAt > now; }).sort(function (a, b) { return a.scheduledAt - b.scheduledAt; }).slice(0, 3);
    if (!next.length) return '<section class="ws-card wh-up"><h2 class="ws-h2">Coming up</h2><p class="text-sm text-white/45">Nothing has a time yet. Give a post a date and it shows up here.</p></section>';
    return '<section class="wh-up"><div class="wh-up-head"><h2 class="ws-h2">Coming up</h2><a class="text-xs text-white/50 hover:text-white" href="#/posts">All posts →</a></div><div class="wh-up-row">' + next.map(function (i) { return WS.postPreview(i); }).join('') + '</div></section>';
  }

  function render(view) {
    var S = WS.S, owner = S.role === 'owner';
    var nm = (S.me || '').split('@')[0];
    var n = needs();
    var html = WS.frozenHtml() +
      '<div class="ws-head"><div><h1 class="ws-h1">' + hello() + (nm ? ', ' + esc(nm) : '') + '</h1><p class="ws-sub">' +
      (owner ? 'You approve and schedule. Here is what the team is waiting for.' : S.role === 'manager' ? 'You prepare posts, and approve or return what the team sends; the owner schedules.' : S.role === 'editor' ? 'You prepare posts and ideas; the owner approves and schedules.' : S.role === 'analyst' ? 'You can read everything, Analytics included, and comment.' : 'You can read what the team prepares and comment on it.') + '</p></div>' +
      (WS.can('edit') && !S.frozen ? '<a class="btn btn-white" href="#/posts/new">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' New post</a>' : '') + '</div>' +
      pipeline() +
      '<div class="wh-grid">' +
      '<div class="wh-main">' +
      '<section class="ws-card" id="hNeeds"><h2 class="ws-h2">Needs you</h2>' + (n.length ? n.map(function (x) { return '<div class="ws-check"><span class="ws-chip acc">' + esc(x[0]) + '</span><span class="min-w-0 flex-1">' + esc(x[1]) + '</span><a class="btn btn-ghost btn-sm" href="#/' + x[3] + '">' + esc(x[2]) + '</a></div>'; }).join('') :
        '<div class="ws-check"><span class="ws-tick done">' + WS.icon('check') + '</span><span>Nothing is waiting for you. Nice.</span></div>') + '</section>' + upcoming() + '</div>' +
      '<aside class="wh-side">' +
      (owner ? '<section class="ws-card" id="hSteps"></section>' : '') +
      '<section class="ws-card"><h2 class="ws-h2">Latest activity</h2>' + (S.log.length ? '<ul class="ws-feed wh-feed">' + S.log.slice(0, 6).map(function (l) {
        return '<li>' + WS.avatar(l.email || 'client', 24) + '<span class="min-w-0 flex-1"><b class="font-medium text-white/85">' + esc(l.email ? WS.who(l.email) : 'The client') + '</b> ' + esc(WS.logText(l)) + '</span><span class="shrink-0 text-xs text-white/35">' + WS.ago(l.createdAt) + '</span></li>'; }).join('') + '</ul>' : '<p class="text-sm text-white/45">Nothing has happened yet.</p>') + '</section>' +
      (S.solo ? '' : '<section class="ws-card"><h2 class="ws-h2">Team</h2><div class="wh-team">' + S.members.map(function (m) { return '<span class="wh-mate">' + WS.avatar(m.email, 28) + '<span class="min-w-0"><b>' + esc(m.displayName || m.name || m.email.split('@')[0]) + '</b><small title="' + esc(m.duties || '') + '">' + esc(m.title || WS.roleName(m.role)) + '</small></span></span>'; }).join('') + '</div>' +
      '<p class="mt-3 text-xs text-white/40">' + S.members.length + ' of ' + (S.seats ? S.seats.limit : 5) + ' seats' + (S.invites.length ? ' · ' + S.invites.length + ' invited' : '') + '</p>' + (owner ? '<a class="btn btn-ghost btn-sm mt-3" href="#/team">Manage team</a>' : '') + '</section>') +
      '</aside></div>';
    view.innerHTML = html;
    view.onclick = function (e) { var t = e.target.closest ? e.target.closest('[data-open]') : null; if (t) location.hash = '#/posts/' + t.getAttribute('data-open'); };
    taskNeeds();
    WS.countUp(view);
    if (owner) {
      var done = function (c) {
        var list = steps(c), d = list.filter(function (x) { return x[1]; }).length, box = document.getElementById('hSteps');
        if (!box) return;
        if (d === list.length) { box.innerHTML = '<h2 class="ws-h2">First steps</h2><div class="ws-check"><span class="ws-tick done">' + WS.icon('check') + '</span><span>All set. Your workspace is up and running.</span></div>'; return; }
        box.innerHTML = '<h2 class="ws-h2">First steps · ' + d + ' of ' + list.length + '</h2><div class="ws-progress"><i style="width:0"></i></div>' + list.map(function (x) {
          return '<div class="ws-check"><span class="ws-tick' + (x[1] ? ' done' : '') + '">' + (x[1] ? WS.icon('check') : '') + '</span><span class="min-w-0 flex-1' + (x[1] ? ' text-white/40 line-through' : '') + '">' + esc(x[0]) + '</span>' + (x[1] ? '' : '<a class="btn btn-ghost btn-sm" href="' + x[2] + '">' + esc(x[3]) + '</a>') + '</div>'; }).join('');
        requestAnimationFrame(function () { var b = box.querySelector('.ws-progress i'); if (b) b.style.width = Math.round(d / list.length * 100) + '%'; });
      };
      done(0);
      if (WS.sections.some(function (s) { return s.id === 'clients'; })) WS.api('GET', '/api/cowork/clients').then(function (r) { if (r.ok) done(r.data.clients.length); });
    }
  }
  // tasks for me, added once they have loaded (the page does not wait for them)
  function taskNeeds() {
    if (!WS.sections.some(function (s) { return s.id === 'tasks'; })) return;
    WS.api('GET', '/api/cowork/tasks').then(function (r) {
      var box = document.getElementById('hNeeds'); if (!r.ok || !box) return;
      var today = new Date().toISOString().slice(0, 10), mine = r.data.tasks.filter(function (t) { return t.assigneeId === r.data.me && t.status !== 'done'; });
      if (!mine.length) return;
      var late = mine.filter(function (t) { return t.due && t.due < today; }).length;
      var empty = box.querySelector('.text-white\\/45, p');
      var row = '<div class="ws-check"><span class="ws-chip ' + (late ? 'bad' : 'acc') + '">tasks</span><span class="min-w-0 flex-1">' + mine.length + ' open task' + (mine.length === 1 ? '' : 's') + ' for you' + (late ? ', ' + late + ' late' : '') + '</span><a class="btn btn-ghost btn-sm" href="#/tasks">Open</a></div>';
      if (box.querySelector('.ws-check')) box.insertAdjacentHTML('beforeend', row);
      else { if (empty && empty.tagName === 'P') empty.remove(); box.insertAdjacentHTML('beforeend', row); }
    });
  }
  WS.register({ id: 'home', label: 'Home', icon: 'home', order: 0, render: render, update: function (v) { var y = window.scrollY; render(v); window.scrollTo(0, y); } });
})();
