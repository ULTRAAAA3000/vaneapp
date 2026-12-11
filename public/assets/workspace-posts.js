(function () {
  'use strict';
  // Posts: the board (drag a card to move it along the way), the calendar, and one drawer for reading, editing, deciding and talking about a post.
  // The server decides what each role may do; the buttons and drops only mirror it.
  var esc = WS.esc, $ = function (id) { return document.getElementById(id); };
  var COLS = [['draft', 'Draft', 'Ideas on their way to review'], ['review', 'In review', 'Waiting for the owner'], ['approved', 'Approved', 'Ready to schedule'], ['scheduled', 'Scheduled', 'Handed over to Vane Post']];
  var FLOW = ['draft', 'review', 'approved', 'scheduled'];
  var DONE = { submit: 'Sent to review.', withdraw: 'Withdrawn.', approve: 'Approved.', 'return': 'Returned with your comment.', schedule: 'Scheduled. It is now a post in Vane Post.' };
  var P = { items: [], clients: [], client: '', layout: 'feed', month: new Date(), week: 0, pulse: '', media: null, lib: null }, view = null;

  var colOf = function (i) { return i.status === 'returned' ? 'draft' : i.status; };
  var mayTouch = function (i) { return WS.S.role === 'owner' || ((WS.S.role === 'editor' || WS.S.role === 'manager') && i.authorId === WS.S.meId); };
  var names = function (ids) { return ids.length ? ids.map(WS.chanName).join(', ') : 'no channel'; };

  function load() {
    var q = P.client ? '?client=' + encodeURIComponent(P.client) : '';
    return WS.api('GET', '/api/cowork/items' + q).then(function (r) { if (r.ok) { P.items = r.data.items; if (!P.client) { WS.S.items = r.data.items; WS.S.channels = r.data.channels; WS.S.log = r.data.log; } } return r; });
  }
  function loadClients() {
    if (WS.S.role !== 'owner' || !WS.sections.some(function (s) { return s.id === 'clients'; })) return Promise.resolve();
    return WS.api('GET', '/api/cowork/clients').then(function (r) { P.clients = r.ok ? r.data.clients : []; });
  }

  // ── cards, board, calendar
  function card(i, k) {
    var returned = i.status === 'returned';
    return '<article class="ws-post" draggable="' + (WS.can('edit') && !WS.S.frozen ? 'true' : 'false') + '" data-open="' + esc(i.id) + '" data-status="' + esc(i.status) + '" tabindex="0" style="animation-delay:' + Math.min(k * 40, 320) + 'ms">' +
      (returned ? '<span class="ws-chip warn mb-2">Returned</span>' : '') + '<p>' + esc(i.content || 'Empty post') + '</p>' +
      '<footer>' + WS.avatar(i.authorEmail, 22) + '<span class="min-w-0 flex-1 truncate">' + esc(WS.who(i.authorEmail)) + '</span>' + (i.mediaUrl ? '<span title="Has a file">📎</span>' : '') + '<span title="' + esc(names(i.channelIds)) + '">' + i.channelIds.length + ' ch</span>' + (i.scheduledAt ? '<span>' + new Date(i.scheduledAt * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' }) + '</span>' : '') + '</footer></article>';
  }
  function board() {
    var cols = WS.S.solo ? COLS.filter(function (c) { return c[0] === 'draft' || c[0] === 'scheduled'; }) : COLS;   // Pro Lab: a draft or a scheduled post, nobody in between
    return '<div class="ws-board' + (WS.S.solo ? ' two' : '') + '">' + cols.map(function (c) {
      var list = P.items.filter(function (i) { return colOf(i) === c[0]; });
      return '<section class="ws-col' + (P.pulse === c[0] ? ' over' : '') + '" data-col="' + c[0] + '"><h3>' + c[1] + '<span>' + list.length + '</span></h3>' + (list.length ? list.map(card).join('') : '<p class="px-2 py-6 text-center text-xs text-white/30">' + esc(c[2]) + '</p>') + '</section>';
    }).join('') + '</div>';
  }
  function calendar() {
    var m = P.month, y = m.getFullYear(), mo = m.getMonth(), first = new Date(y, mo, 1), start = new Date(y, mo, 1 - ((first.getDay() + 6) % 7)), today = new Date().toDateString(), cells = [], d, i;
    var by = {};
    P.items.forEach(function (it) { if (it.scheduledAt) { var k = new Date(it.scheduledAt * 1000).toDateString(); (by[k] = by[k] || []).push(it); } });
    for (i = 0; i < 42; i++) { d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i); cells.push(d); }
    var undated = P.items.filter(function (it) { return !it.scheduledAt; });
    return '<div class="mb-3 flex items-center justify-between"><b class="text-sm">' + m.toLocaleDateString([], { month: 'long', year: 'numeric' }) + '</b><span class="flex gap-1"><button class="btn btn-ghost btn-sm" data-month="-1" aria-label="Previous month">‹</button><button class="btn btn-ghost btn-sm" data-month="0">Today</button><button class="btn btn-ghost btn-sm" data-month="1" aria-label="Next month">›</button></span></div>' +
      '<div class="ws-month">' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (w) { return '<div class="ws-dow">' + w + '</div>'; }).join('') + cells.map(function (c) {
        var its = by[c.toDateString()] || [];
        return '<div class="ws-day' + (c.getMonth() !== mo ? ' out' : '') + (c.toDateString() === today ? ' today' : '') + '"><span class="text-white/50">' + c.getDate() + '</span>' + its.slice(0, 3).map(function (it) { return '<button type="button" data-open="' + esc(it.id) + '" title="' + esc(it.content.slice(0, 80)) + '">' + esc(it.content.slice(0, 40)) + '</button>'; }).join('') + (its.length > 3 ? '<span class="mt-1 block text-white/40">+' + (its.length - 3) + ' more</span>' : '') + '</div>';
      }).join('') + '</div>' + (undated.length ? '<h2 class="ws-h2 mt-5">No time yet · ' + undated.length + '</h2><div class="flex flex-wrap gap-2">' + undated.map(function (it) { return '<button type="button" class="ws-chip" data-open="' + esc(it.id) + '">' + esc(it.content.slice(0, 40)) + '</button>'; }).join('') + '</div>' : '');
  }
  // ── feed: the week at a glance, then every post as it will look on its network, by day
  function monday(off) { var t = new Date(), d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7) + off * 7); return d; }
  function quick(i) {
    if (WS.S.frozen) return '';
    var owner = WS.S.role === 'owner', approver = owner || WS.S.role === 'manager';
    if (WS.S.solo) return owner && (i.status === 'draft' || i.status === 'returned') ? '<button class="btn btn-white btn-sm" data-act="schedule" data-id="' + esc(i.id) + '">Schedule</button>' : '';
    if (i.status === 'review' && approver) return '<button class="btn btn-white btn-sm" data-act="approve" data-id="' + esc(i.id) + '">Approve</button>';
    if (i.status === 'approved' && owner) return '<button class="btn btn-white btn-sm" data-act="schedule" data-id="' + esc(i.id) + '">Schedule</button>';
    if ((i.status === 'draft' || i.status === 'returned') && mayTouch(i)) return '<button class="btn btn-ghost btn-sm" data-act="submit" data-id="' + esc(i.id) + '">Send to review</button>';
    return '';
  }
  function week() {
    var m = monday(P.week), today = new Date().toDateString(), days = [], d, k;
    for (k = 0; k < 7; k++) { d = new Date(m.getFullYear(), m.getMonth(), m.getDate() + k); days.push(d); }
    var end = new Date(m.getFullYear(), m.getMonth(), m.getDate() + 6);
    return '<section class="wv-week"><div class="wv-week-head"><b>' + m.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' – ' + end.toLocaleDateString([], { day: 'numeric', month: 'short' }) + '</b><span class="flex gap-1"><button class="btn btn-ghost btn-sm" data-week="-1" aria-label="Previous week">‹</button><button class="btn btn-ghost btn-sm" data-week="0">This week</button><button class="btn btn-ghost btn-sm" data-week="1" aria-label="Next week">›</button></span></div>' +
      '<div class="wv-days">' + days.map(function (day) {
        var its = P.items.filter(function (i) { return i.scheduledAt && new Date(i.scheduledAt * 1000).toDateString() === day.toDateString(); }).sort(function (a, b) { return a.scheduledAt - b.scheduledAt; });
        return '<div class="wv-day' + (day.toDateString() === today ? ' today' : '') + (day < new Date(new Date().toDateString()) ? ' past' : '') + '"><span class="wv-dname">' + day.toLocaleDateString([], { weekday: 'short' }) + '</span><span class="wv-dnum">' + day.getDate() + '</span>' +
          its.slice(0, 4).map(function (i) { var c = (i.channelIds || []).map(WS.chan).filter(Boolean)[0]; return '<button type="button" class="wv-slot" data-open="' + esc(i.id) + '" data-status="' + esc(i.status) + '" title="' + esc(i.content.slice(0, 90)) + '">' + (c ? WS.netBadge(c.type, 16) : '') + '<span>' + new Date(i.scheduledAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</span></button>'; }).join('') +
          (its.length > 4 ? '<span class="wv-more">+' + (its.length - 4) + '</span>' : '') + (its.length ? '' : '<span class="wv-free">free</span>') + '</div>';
      }).join('') + '</div></section>';
  }
  function feed() {
    var list = P.items.slice().sort(function (a, b) { return (a.scheduledAt || 9e12) - (b.scheduledAt || 9e12); }), groups = [], last = null;
    list.forEach(function (i) {
      var key = i.scheduledAt ? new Date(i.scheduledAt * 1000).toDateString() : 'none';
      if (key !== last) { groups.push({ key: key, label: i.scheduledAt ? WS.when(i.scheduledAt).split(' · ')[0] : 'No time yet', items: [] }); last = key; }
      groups[groups.length - 1].items.push(i);
    });
    var counts = ['review', 'approved', 'draft'].map(function (st) { var n = P.items.filter(function (i) { return colOf(i) === st; }).length; return n ? '<span class="wv-count t-' + ({ review: 'amber', approved: 'green', draft: 'gray' })[st] + '"><b>' + n + '</b> ' + ({ review: 'waiting for review', approved: 'ready to schedule', draft: 'drafts' })[st] + '</span>' : ''; }).join('');
    return week() + (counts ? '<div class="wv-counts">' + counts + '</div>' : '') + '<div class="wv-flow">' + groups.map(function (g) {
      return '<section class="wv-group"><h2 class="wv-gh"><span>' + esc(g.label) + '</span><i>' + g.items.length + '</i></h2><div class="wv-grid">' + g.items.map(function (i) { return WS.postPreview(i, quick(i)); }).join('') + '</div></section>';
    }).join('') + '</div>';
  }
  function paint() {
    if (!view) return;
    var body = $('pBody');
    if (!body) return;
    body.innerHTML = P.items.length || P.client ? (P.layout === 'feed' ? feed() : P.layout === 'board' ? board() : calendar()) :
      WS.emptyState('posts', 'No posts yet', WS.can('edit') ? 'Propose the first post. It starts as a draft only your team sees.' : 'The team has not proposed any post yet.', WS.can('edit') && !WS.S.frozen ? '<button class="btn btn-white btn-sm mt-4" data-new="1">New post</button>' : '');
    var c = body.querySelector('.ws-col.over'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }
  function shell() {
    var pick = P.clients.length ? '<select class="field !w-auto !py-2 text-sm" id="pClient" aria-label="Client"><option value="">All posts</option>' + P.clients.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === P.client ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>' : '';
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Posts</h1><p class="ws-sub">' + (WS.S.solo ? 'Write a draft, then schedule it. Drag a card to Scheduled, or open it for the ' : 'Draft, review, approve, schedule. Drag a card to the next column, or open it for the ') + 'details.</p></div><div class="flex flex-wrap items-center gap-2">' + pick +
      '<span class="ws-seg" role="group" aria-label="Layout"><button type="button" data-layout="feed" aria-pressed="' + (P.layout === 'feed') + '">Feed</button><button type="button" data-layout="board" aria-pressed="' + (P.layout === 'board') + '">Board</button><button type="button" data-layout="calendar" aria-pressed="' + (P.layout === 'calendar') + '">Calendar</button></span>' +
      (WS.can('edit') && !WS.S.frozen ? '<button class="btn btn-white btn-sm" data-new="1">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' New post</button>' : '') + '</div></div><div id="pBody"></div>';
    paint();
  }

  // ── actions
  function act(id, action, comment) {
    return WS.api('POST', '/api/cowork/items', { id: id, action: action, comment: comment }).then(function (r) {
      if (!r.ok) { WS.toast(r.error || 'Could not do that.', true); return r; }
      WS.toast(DONE[action] || 'Done.'); return refreshAll().then(function () { return r; });
    });
  }
  function refreshAll() { return Promise.all([WS.refresh(), load()]).then(paint); }
  function dropAction(from, to, item) {
    if (from === to) return null;
    var owner = WS.S.role === 'owner', approver = owner || WS.S.role === 'manager';
    if (WS.S.solo) return owner && from === 'draft' && to === 'scheduled' && (item.status === 'draft' || item.status === 'returned') ? 'schedule' : null;   // Pro Lab: draft straight to scheduled
    if (from === 'draft' && to === 'review') return item.status === 'draft' || item.status === 'returned' ? 'submit' : null;
    if ((from === 'review' || from === 'approved') && to === 'draft') return 'withdraw';
    if (from === 'review' && to === 'approved' && approver) return 'approve';
    if (from === 'approved' && to === 'scheduled' && owner) return 'schedule';
    return null;
  }

  // ── the post drawer
  var openId = null;
  function openPost(id) {
    openId = id;
    WS.api('GET', '/api/cowork/items?id=' + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) { openId = null; return WS.toast(r.error || 'This post is not available.', true); }
      drawPost(r.data.item, r.data.comments, r.data.log);
    });
  }
  // brand rules warn, never block: the issues of a text, shown under it
  function brandHtml(issues) {
    issues = issues || [];
    return issues.length ? '<div class="ws-brand-warn" role="status"><b>Brand check</b>' + issues.map(function (i) { return '<span>' + (i.type === 'banned' ? 'Avoid “' + esc(i.word) + '”' : 'Add ' + esc(i.tag)) + '</span>'; }).join('') + '</div>' : '';
  }
  function checkBrand(text, box) {
    if (!box || !text.trim()) { if (box) box.innerHTML = ''; return; }
    WS.api('POST', '/api/cowork/brand', { text: text }).then(function (r) { if (r.ok && box.isConnected) box.innerHTML = brandHtml(r.data.issues); });
  }
  function drawPost(it, comments, log, mode) {
    var S = WS.S, owner = S.role === 'owner', st = it.status, touch = mayTouch(it) && !S.frozen, b = [];
    if (touch && (st === 'draft' || st === 'returned')) { b.push(['edit', 'Edit', 'ghost']); b.push(S.solo && owner ? ['schedule', 'Schedule', 'white'] : ['submit', 'Send to review', 'white']); }   // Pro Lab: nobody to ask, so a draft goes straight to the schedule
    if (touch && (st === 'review' || st === 'approved')) b.push(['withdraw', 'Withdraw', 'ghost']);
    if ((owner || S.role === 'manager') && !S.frozen && st === 'review') { b.push(['approve', 'Approve', 'white']); b.push(['return', 'Return with a comment', 'ghost']); if (owner) b.push(['link', 'Link for a client', 'ghost']); }
    if (owner && !S.frozen && st === 'approved') b.push(['schedule', 'Schedule', 'white']);
    if (touch && st !== 'scheduled') b.push(['delete', 'Delete', 'ghost']);
    if (WS.notion && WS.notion.on && WS.can('edit') && !S.frozen && mode !== 'edit') b.push(['notion', WS.notion.sent[it.id] ? 'In Notion ↗' : 'Send to Notion', 'ghost']);
    var at = FLOW.indexOf(colOf(it));
    var html = '<div class="flex items-start justify-between gap-3"><div><span class="ws-chip ' + (st === 'returned' ? 'warn' : st === 'approved' || st === 'scheduled' ? 'ok' : 'acc') + '">' + esc(st) + '</span></div><button class="btn btn-ghost btn-sm" data-close="1" aria-label="Close">' + WS.icon('x', 'inline h-4 w-4') + '</button></div>' +
      '<div class="ws-flow" aria-hidden="true">' + FLOW.map(function (f, k) { return '<i class="' + (k <= at ? 'on' : '') + '"></i>'; }).join('') + '</div>';
    if (mode === 'edit') { html += form(it); }
    else {
      html += '<p class="whitespace-pre-wrap text-[.95rem] leading-relaxed">' + esc(it.content) + '</p><div id="pBrand"></div>' +
        (it.mediaUrl ? (/\.(jpe?g|png|webp|gif)$/i.test(it.mediaUrl) ? '<img class="mt-3 max-h-56 rounded-2xl border border-white/10" src="' + esc(it.mediaUrl) + '" alt="Attached picture" />' : '<p class="mt-3 text-sm"><a class="underline" href="' + esc(it.mediaUrl) + '" target="_blank" rel="noopener noreferrer">Attached file</a></p>') : '<p class="mt-3 text-xs text-white/35">No file attached.</p>') +
        '<dl class="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm"><dt class="text-white/45">Author</dt><dd class="flex items-center gap-2">' + WS.avatar(it.authorEmail, 20) + esc(WS.who(it.authorEmail)) + '</dd><dt class="text-white/45">Channels</dt><dd>' + esc(names(it.channelIds)) + '</dd><dt class="text-white/45">Wanted time</dt><dd>' + esc(WS.when(it.scheduledAt)) + '</dd></dl>' +
        '<div class="mt-4 flex flex-wrap gap-2">' + b.map(function (x) { return '<button type="button" class="btn btn-' + x[2] + ' btn-sm" data-do="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div><div id="pLink"></div>' +
        (mode === 'return' ? '<form id="retForm" class="mt-3"><textarea id="retText" class="field w-full" rows="3" maxlength="1000" placeholder="What should change?" aria-label="Comment" autofocus></textarea><button type="submit" class="btn btn-white btn-sm mt-2">Return</button></form>' : '') +
        '<h3 class="ws-h2 mt-6">Comments</h3>' + (comments.length ? comments.map(function (c) { return '<div class="ws-comment"><b class="text-white/85">' + esc(WS.who(c.authorEmail)) + '</b> <span class="text-white/35">' + WS.ago(c.createdAt) + '</span><br>' + esc(c.body) + '</div>'; }).join('') : '<p class="text-sm text-white/40">No comments yet.</p>') +
        '<form id="comForm" class="mt-3 flex gap-2"><input id="comText" class="field min-w-0 flex-1" maxlength="1000" placeholder="Write a comment" aria-label="Comment" /><button type="submit" class="btn btn-ghost btn-sm">Send</button></form>' +
        '<h3 class="ws-h2 mt-6">History</h3><ul class="ws-feed">' + (log.length ? log.slice(0, 8).map(function (l) { return '<li>' + WS.avatar(l.email || 'client', 20) + '<span class="min-w-0 flex-1">' + esc(l.email ? WS.who(l.email) : 'The client') + ' ' + esc(WS.logText(l)) + '</span><span class="text-xs text-white/35">' + WS.ago(l.createdAt) + '</span></li>'; }).join('') : '<li>No history yet.</li>') + '</ul>';
    }
    var pane = WS.drawer(html, function () { openId = null; if (location.hash.split('/')[1] && /^#\/posts\/./.test(location.hash)) history.replaceState(null, '', '#/posts'); });
    if (mode !== 'edit') checkBrand(it.content, pane.querySelector('#pBrand'));
    pane.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-do],[data-cancel]') : null;
      if (!t) return;
      if (t.hasAttribute('data-cancel')) return drawPost(it, comments, log);
      var a = t.getAttribute('data-do');
      if (a === 'notion') { if (WS.notion.sent[it.id]) { window.open(WS.notion.sent[it.id], '_blank', 'noopener,noreferrer'); return; } t.disabled = true; return WS.notion.send(it.id).then(function () { drawPost(it, comments, log); }); }
      if (a === 'edit') return drawPost(it, comments, log, 'edit');
      if (a === 'return') return drawPost(it, comments, log, 'return');
      if (a === 'delete') return WS.confirm('Delete this post?', 'It is removed for everyone. Comments go with it.', 'Delete').then(function (ok) { if (!ok) return; WS.api('DELETE', '/api/cowork/items?id=' + encodeURIComponent(it.id)).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not delete.', true); WS.toast('Deleted.'); WS.close(); refreshAll(); }); });
      if (a === 'link') return WS.api('POST', '/api/cowork/links', { itemIds: [it.id], label: '' }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not make the link.', true); $('pLink').innerHTML = '<p class="mt-3 text-xs text-white/55">Send this link to your client. It is shown once and works for 14 days. They can approve, return with a comment, or comment, without an account.</p><input class="field mt-1 w-full" readonly value="' + esc(r.data.link) + '" aria-label="Client link" />'; var i = $('pLink').querySelector('input'); i.focus(); i.select(); });
      var go = function () { act(it.id, a).then(function (r) { if (r && r.ok) { if (a === 'schedule' || a === 'approve' || a === 'withdraw' || a === 'submit') openPost(it.id); } }); };
      if (a === 'schedule') return WS.confirm('Schedule this post?', 'It becomes a real scheduled post in the owner’s Vane Post, on ' + names(it.channelIds) + ', at ' + WS.when(it.scheduledAt) + '.', 'Schedule').then(function (ok) { if (ok) go(); });
      go();
    });
    var rf = pane.querySelector('#retForm');
    if (rf) rf.addEventListener('submit', function (e) { e.preventDefault(); var v = $('retText').value.trim(); if (!v) return $('retText').focus(); act(it.id, 'return', v).then(function (r) { if (r && r.ok) openPost(it.id); }); });
    var cf = pane.querySelector('#comForm');
    if (cf) cf.addEventListener('submit', function (e) { e.preventDefault(); var v = $('comText').value.trim(); if (!v) return; WS.api('POST', '/api/cowork/comments', { itemId: it.id, body: v }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not comment.', true); openPost(it.id); }); });
    if (mode === 'edit') bindForm(pane, it);
  }

  // ── the editor
  function form(it) {
    var sel = it ? it.channelIds : [], S = WS.S;
    return '<form id="itForm" class="ws-form" autocomplete="off"><label>Text<textarea id="itText" class="field w-full" rows="7" maxlength="5000" placeholder="What should this post say?" autofocus>' + esc(it ? it.content : '') + '</textarea></label><div class="mt-1 flex items-center justify-between text-xs text-white/40"><span id="itCount">0 / 5000</span><select id="itLib" class="field !w-auto !py-1 text-xs" aria-label="Insert from the library"><option value="">Insert from library…</option></select></div>' +
      '<label>Channels (the owner’s)' + (S.channels.length ? '<span class="ws-pick">' + S.channels.map(function (c) { return '<label><input type="checkbox" name="ch" value="' + esc(c.id) + '"' + (sel.indexOf(c.id) !== -1 ? ' checked' : '') + ' /> ' + esc(c.name) + '</label>'; }).join('') + '</span>' : '<span class="mt-1 block text-white/40">No channels yet. The owner connects them in Vane Post.</span>') + '</label>' +
      '<label>Picture or video from the owner’s Library<select id="itMedia" class="field w-full" data-current="' + esc(it && it.mediaUrl ? it.mediaUrl : '') + '"><option value="">No file</option></select></label>' +
      '<label>Wanted time<input id="itTime" type="datetime-local" class="field w-full" value="' + WS.localValue(it && it.scheduledAt) + '" /></label>' +
      '<div class="mt-4 flex flex-wrap gap-2"><button type="submit" class="btn btn-white btn-sm">' + (it ? 'Save' : 'Save draft') + '</button>' + (it ? '<button type="button" class="btn btn-ghost btn-sm" data-cancel="1">Cancel</button>' : '<button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button>') + '</div></form>';
  }
  function bindForm(pane, it) {
    var ta = $('itText'), cnt = $('itCount'), upd = function () { cnt.textContent = ta.value.length + ' / 5000'; };
    var bx = document.createElement('div'); ta.parentNode.parentNode.insertBefore(bx, ta.parentNode.nextSibling); var bt = null;
    ta.addEventListener('input', function () { upd(); clearTimeout(bt); bt = setTimeout(function () { checkBrand(ta.value, bx); }, 450); }); upd(); checkBrand(ta.value, bx);
    if (WS.ai && WS.can('edit') && !WS.S.frozen) WS.ai.attach(bx.nextSibling || bx, ta, function () {
      var types = {}; [].forEach.call(pane.querySelectorAll('input[name="ch"]:checked'), function (x) { var c = WS.S.channels.filter(function (k) { return k.id === x.value; })[0]; if (c && c.type) types[c.type] = 1; });
      return Object.keys(types);
    }, function () { upd(); checkBrand(ta.value, bx); });
    var sel = $('itMedia'), cur = sel.getAttribute('data-current');
    var put = function (list) { if (cur && !list.some(function (a) { return a.url === cur; })) list = [{ url: cur, name: 'Attached file', kind: '' }].concat(list); sel.innerHTML = '<option value="">No file</option>' + list.map(function (a) { return '<option value="' + esc(a.url) + '"' + (a.url === cur ? ' selected' : '') + '>' + esc(a.name) + (a.kind ? ' (' + a.kind + ')' : '') + '</option>'; }).join(''); };
    if (P.media) put(P.media); else WS.api('GET', '/api/cowork/media').then(function (r) { P.media = r.ok ? r.data.assets : []; if (r.ok && r.data.restricted) P.restricted = true; put(P.media); });
    var lib = $('itLib');
    var fill = function (entries) { lib.innerHTML = '<option value="">Insert from library…</option>' + entries.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.title) + (x.kind === 'hashtags' ? ' (hashtags)' : '') + '</option>'; }).join(''); };
    var entries = P.lib || null;
    if (entries) fill(entries); else WS.api('GET', '/api/cowork/library').then(function (r) { P.lib = r.ok ? r.data.entries : []; fill(P.lib); });
    lib.addEventListener('change', function () { var x = (P.lib || []).filter(function (e) { return e.id === lib.value; })[0]; if (x) { ta.value += (ta.value && !/\s$/.test(ta.value) ? '\n' : '') + x.body; upd(); } lib.value = ''; });
    $('itForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var ch = [].map.call(pane.querySelectorAll('input[name="ch"]:checked'), function (x) { return x.value; }), t = $('itTime').value;
      var body = { content: ta.value, channelIds: ch, mediaUrl: sel.value || null, scheduledAt: t ? Math.floor(new Date(t).getTime() / 1000) : null };
      var req = it ? WS.api('PATCH', '/api/cowork/items', Object.assign({ id: it.id, ifUpdated: it.updatedAt }, body)) : WS.api('POST', '/api/cowork/items', body);
      req.then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.toast('Saved.'); var id = it ? it.id : r.data.id; refreshAll().then(function () { openPost(id); }); });
    });
  }
  function openNew() { var pane = WS.drawer('<div class="flex items-center justify-between"><h2 class="text-lg font-semibold">New post</h2><button class="btn btn-ghost btn-sm" data-close="1" aria-label="Close">' + WS.icon('x', 'inline h-4 w-4') + '</button></div><p class="mt-1 mb-2 text-sm text-white/50">It starts as a draft. Send it to review when it is ready.</p>' + form(null), function () { if (/^#\/posts\/new/.test(location.hash)) history.replaceState(null, '', '#/posts'); }); bindForm(pane, null); }

  // ── wiring
  function wire() {
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-act],[data-week],[data-open],[data-new],[data-layout],[data-month]') : null;
      if (!t) return;
      if (t.hasAttribute('data-act')) { e.stopPropagation(); t.disabled = true; return act(t.getAttribute('data-id'), t.getAttribute('data-act')).then(function (r) { if (!r || !r.ok) t.disabled = false; }); }
      if (t.hasAttribute('data-week')) { var w = Number(t.getAttribute('data-week')); P.week = w === 0 ? 0 : P.week + w; return paint(); }
      if (t.hasAttribute('data-new')) return openNew();
      if (t.hasAttribute('data-open')) return openPost(t.getAttribute('data-open'));
      if (t.hasAttribute('data-layout')) { P.layout = t.getAttribute('data-layout'); return shell(); }
      var d = Number(t.getAttribute('data-month')); P.month = d === 0 ? new Date() : new Date(P.month.getFullYear(), P.month.getMonth() + d, 1); paint();
    });
    view.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.matches && e.target.matches('.ws-post, .wv-post')) openPost(e.target.getAttribute('data-open')); });
    view.addEventListener('change', function (e) { if (e.target.id === 'pClient') { P.client = e.target.value; load().then(paint); } });
    var dragId = null, dragFrom = null;
    view.addEventListener('dragstart', function (e) { var c = e.target.closest ? e.target.closest('.ws-post') : null; if (!c) return; dragId = c.getAttribute('data-open'); dragFrom = c.closest('.ws-col').getAttribute('data-col'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragId); } catch (x) { /* old browsers */ } c.style.opacity = '.45'; WS.live.item = dragId; WS.live.dragging = true; });
    view.addEventListener('dragend', function (e) { WS.live.item = ''; WS.live.dragging = false; if (e.target.style) e.target.style.opacity = ''; [].forEach.call(view.querySelectorAll('.ws-col.over'), function (c) { c.classList.remove('over'); }); });
    view.addEventListener('dragover', function (e) { var col = e.target.closest ? e.target.closest('.ws-col') : null; if (!col || !dragId) return; var it = P.items.filter(function (i) { return i.id === dragId; })[0]; if (it && dropAction(dragFrom, col.getAttribute('data-col'), it)) { e.preventDefault(); col.classList.add('over'); } });
    view.addEventListener('dragleave', function (e) { var col = e.target.closest ? e.target.closest('.ws-col') : null; if (col && !col.contains(e.relatedTarget)) col.classList.remove('over'); });
    view.addEventListener('drop', function (e) {
      var col = e.target.closest ? e.target.closest('.ws-col') : null; if (!col || !dragId) return; e.preventDefault(); col.classList.remove('over');
      var it = P.items.filter(function (i) { return i.id === dragId; })[0], a = it && dropAction(dragFrom, col.getAttribute('data-col'), it); dragId = null;
      if (!a) return WS.toast('That move is not possible for this post.', true);
      if (a === 'schedule') return WS.confirm('Schedule this post?', 'It becomes a real scheduled post in the owner’s Vane Post, on ' + names(it.channelIds) + ', at ' + WS.when(it.scheduledAt) + '.', 'Schedule').then(function (ok) { if (ok) act(it.id, a); });
      act(it.id, a);
    });
  }

  WS.register({
    id: 'posts', label: 'Posts', icon: 'posts', order: 10,
    badge: function () { return WS.S.role === 'owner' || WS.S.role === 'manager' ? WS.S.items.filter(function (i) { return i.status === 'review'; }).length : 0; },
    render: function (v, sub) {
      view = v; P.items = WS.S.items.slice(); P.pulse = FLOW.indexOf(sub[0]) !== -1 || sub[0] === 'returned' ? (sub[0] === 'returned' ? 'draft' : sub[0]) : '';
      shell(); wire();
      Promise.all([loadClients(), load()]).then(function () { shell(); if (sub[0] === 'new') openNew(); else if (/^[0-9a-f-]{36}$/.test(sub[0] || '')) openPost(sub[0]); });
    },
    update: function () { if (view && !$('ws-pane')) load().then(paint); }
  });
})();
