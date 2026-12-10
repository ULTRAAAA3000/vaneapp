(function () {
  'use strict';
  // Cowork: the Team tab. Everything here is real (/api/cowork): the workspace, its members and invites (stage 2),
  // the posts a team proposes, their approval, comments and the journal (stage 3). The server decides what each role may do; the buttons only mirror it.
  var pipeline = document.getElementById('teamPipeline');
  if (!pipeline) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  var STAGES = [['draft', 'Draft'], ['review', 'In review'], ['approved', 'Approved'], ['scheduled', 'Scheduled']];
  var T = { created: 'created a post', edited: 'edited a post', submitted: 'sent a post to review', withdrawn: 'withdrew a post', approved: 'approved a post', returned: 'returned a post', scheduled: 'scheduled a post', commented: 'commented', deleted: 'deleted a post', client_approved: 'approved a post (client)', client_returned: 'returned a post (client)', client_commented: 'commented (client)', link_created: 'made a client link', link_revoked: 'revoked a client link' };
  var D = { items: [], channels: [], log: [], role: null, userId: null, ready: false }, openId = null, detail = null, mode = 'view', clientFilter = '', CL = [];   // mode: view | new | edit | return

  function note(t, bad) { if (window.Vane && Vane.toast) Vane.toast(bad ? 'err' : 'ok', t); }
  function when(sec) { return sec ? new Date(sec * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'no time set'; }
  function localValue(sec) { if (!sec) return ''; var d = new Date(sec * 1000), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function chanNames(ids) { return ids.map(function (id) { var c = D.channels.filter(function (x) { return x.id === id; })[0]; return c ? c.name : 'removed channel'; }).join(', ') || 'no channel'; }
  function canEdit() { return D.role === 'owner' || D.role === 'editor'; }
  function mayTouch(it) { return D.role === 'owner' || (D.role === 'editor' && it.authorId === D.userId); }

  var layout = 'board';
  function drawCalendar() {
    var dated = D.items.filter(function (p) { return p.scheduledAt; }).sort(function (a, b) { return a.scheduledAt - b.scheduledAt; });
    var undated = D.items.filter(function (p) { return !p.scheduledAt; }), days = [], by = {};
    dated.forEach(function (p) { var k = new Date(p.scheduledAt * 1000).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); if (!by[k]) { by[k] = []; days.push(k); } by[k].push(p); });
    var row = function (p) { return '<button type="button" data-post="' + p.id + '" class="mt-1.5 flex w-full items-center justify-between gap-2 rounded-xl bg-white/[0.05] px-3 py-2 text-left text-xs text-white/75 hover:bg-white/10"><span class="min-w-0 truncate"><span class="text-white/45">' + new Date(p.scheduledAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</span> ' + esc(p.content.slice(0, 70)) + '</span><span class="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/55">' + p.status + '</span></button>'; };
    pipeline.className = 'mt-3';
    pipeline.innerHTML = (days.length ? days.map(function (d) { return '<div class="mb-3"><div class="text-xs font-semibold text-white/70">' + esc(d) + '</div>' + by[d].map(row).join('') + '</div>'; }).join('') : '<p class="text-xs text-white/45">No posts have a time yet.</p>') +
      (undated.length ? '<div class="text-xs font-semibold text-white/70">No time yet</div>' + undated.map(function (p) { return '<button type="button" data-post="' + p.id + '" class="mt-1.5 block w-full rounded-xl bg-white/[0.05] px-3 py-2 text-left text-xs text-white/60 hover:bg-white/10">' + esc(p.content.slice(0, 80)) + '</button>'; }).join('') : '');
  }
  function drawBoard() {
    pipeline.className = 'mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4';
    if (D.ready && layout === 'calendar') return drawCalendar();
    if (!D.ready) { pipeline.innerHTML = '<p class="text-xs text-white/45 sm:col-span-2 xl:col-span-4">Loading…</p>'; return; }
    pipeline.innerHTML = STAGES.map(function (s) {
      var items = D.items.filter(function (p) { return p.status === s[0] || (s[0] === 'draft' && p.status === 'returned'); });
      return '<div class="rounded-2xl border border-white/10 p-3"><div class="flex items-center justify-between text-xs text-white/55"><span class="font-semibold text-white/80">' + s[1] + '</span><span>' + items.length + '</span></div>' +
        items.map(function (p) { return '<button type="button" data-post="' + p.id + '" class="mt-2 block w-full rounded-xl bg-white/[0.05] p-2.5 text-left text-xs leading-snug text-white/75 hover:bg-white/10"' + (p.id === openId ? ' aria-current="true"' : '') + '>' + (p.status === 'returned' ? '<span class="mr-1 rounded-full bg-amber-400/20 px-1.5 text-[10px] text-amber-200">returned</span>' : '') + esc(p.content.slice(0, 60)) + (p.content.length > 60 ? '…' : '') + '</button>'; }).join('') + '</div>';
    }).join('');
  }

  function form(it) {
    var sel = it ? it.channelIds : [];
    return '<form id="itForm" class="space-y-3" autocomplete="off"><textarea id="itText" class="field w-full" rows="5" maxlength="5000" placeholder="The text of the post" aria-label="Text">' + esc(it ? it.content : '') + '</textarea>' +
      (D.channels.length ? '<fieldset><legend class="text-xs text-white/50">Channels (the owner’s)</legend><div class="mt-1 flex flex-wrap gap-2">' + D.channels.map(function (c) { return '<label class="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1 text-xs"><input type="checkbox" name="ch" value="' + esc(c.id) + '"' + (sel.indexOf(c.id) >= 0 ? ' checked' : '') + ' /> ' + esc(c.name) + ' <span class="text-white/40">' + esc(c.type) + '</span></label>'; }).join('') + '</div></fieldset>' : '<p class="text-xs text-amber-200">The owner has no connected channels yet.</p>') +
      '<label class="block text-xs text-white/50">Picture or video from the owner’s Library<select id="itMedia" class="field mt-1 w-full" data-current="' + esc(it && it.mediaUrl ? it.mediaUrl : '') + '"><option value="">No file</option></select></label>' +
      '<label class="block text-xs text-white/50">Wanted time<input id="itTime" type="datetime-local" class="field mt-1 w-full" value="' + localValue(it && it.scheduledAt) + '" /></label>' +
      '<div class="flex gap-2"><button type="submit" class="btn btn-white btn-sm">' + (it ? 'Save' : 'Save draft') + '</button><button type="button" class="btn btn-ghost btn-sm" data-cancel="1">Cancel</button></div></form>';
  }
  function formBody() {
    var ch = [].map.call(document.querySelectorAll('#itForm input[name="ch"]:checked'), function (x) { return x.value; });
    var t = $('itTime').value;
    return { content: $('itText').value, channelIds: ch, mediaUrl: $('itMedia').value || null, scheduledAt: t ? Math.floor(new Date(t).getTime() / 1000) : null };
  }

  function drawPost() {
    var box = $('teamPost');
    if (!D.ready) { box.innerHTML = ''; return; }
    if (mode === 'new') { box.innerHTML = form(null); return; }
    var pick = CL.length ? '<select class="field !py-1 text-xs" data-client-filter aria-label="Client"><option value="">All clients</option>' + CL.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === clientFilter ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>' : '';
    var head = '<div class="mb-3 flex items-center justify-between gap-2"><span class="text-xs text-white/45">' + D.items.length + ' posts</span>' + pick + '<span class="flex gap-1"><button type="button" class="btn btn-' + (layout === 'board' ? 'white' : 'ghost') + ' btn-sm" data-layout="board">Board</button><button type="button" class="btn btn-' + (layout === 'calendar' ? 'white' : 'ghost') + ' btn-sm" data-layout="calendar">Calendar</button></span>' + (canEdit() ? '<button type="button" class="btn btn-white btn-sm" data-new="1">New post</button>' : '') + '</div>';
    if (!openId || !detail) { box.innerHTML = head + '<p class="text-sm text-white/45">' + (D.items.length ? 'Pick a post on the board.' : 'No posts yet. ' + (canEdit() ? 'Press “New post” to propose the first one.' : 'The team has not proposed any.')) + '</p>'; return; }
    var it = detail.item;
    if (mode === 'edit') { box.innerHTML = head + form(it); return; }
    var owner = D.role === 'owner', st = it.status, touch = mayTouch(it), b = [];
    if (touch && (st === 'draft' || st === 'returned')) { b.push(['edit', 'Edit', 'ghost']); b.push(['submit', 'Send to review', 'white']); }
    if (touch && (st === 'review' || st === 'approved')) b.push(['withdraw', 'Withdraw', 'ghost']);
    if (owner && st === 'review') { b.push(['approve', 'Approve', 'white']); b.push(['return', 'Return with comment', 'ghost']); b.push(['link', 'Link for a client', 'ghost']); }
    if (owner && st === 'approved') b.push(['schedule', 'Schedule', 'white']);
    if (touch && st !== 'scheduled') b.push(['delete', 'Delete', 'ghost']);
    box.innerHTML = head +
      '<p class="whitespace-pre-wrap text-sm leading-relaxed text-white/85">' + esc(it.content) + '</p>' +
      (it.mediaUrl ? '<p class="mt-2 text-xs text-white/55">Attached file: <a class="underline" href="' + esc(it.mediaUrl) + '" target="_blank" rel="noopener noreferrer">open</a></p>' + (/\.(jpg|png|webp)$/i.test(it.mediaUrl) ? '<img class="mt-2 max-h-48 rounded-xl border border-white/10" src="' + esc(it.mediaUrl) + '" alt="Attached picture" loading="lazy" />' : '') : '<p class="mt-2 text-xs text-white/35">No file attached.</p>') +
      '<p class="mt-2 text-xs text-white/40">' + esc(it.authorEmail) + ' · ' + esc(chanNames(it.channelIds)) + ' · ' + esc(when(it.scheduledAt)) + ' · <span class="text-white/70">' + st + '</span></p>' +
      '<div class="mt-3 flex flex-wrap gap-2">' + b.map(function (x) { return '<button type="button" class="btn btn-' + x[2] + ' btn-sm" data-do="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>' +
      '<div id="itLink"></div>' + (mode === 'return' ? '<form id="retForm" class="mt-3 space-y-2"><textarea id="retText" class="field w-full" rows="3" maxlength="1000" placeholder="What should change?" aria-label="Comment"></textarea><button type="submit" class="btn btn-white btn-sm">Return</button></form>' : '') +
      '<h4 class="mt-4 text-xs font-semibold text-white/70">Comments</h4>' +
      (detail.comments.length ? '<ul class="mt-2 space-y-1.5">' + detail.comments.map(function (c) { return '<li class="rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/70"><span class="font-semibold text-white/85">' + esc(c.authorEmail) + ':</span> ' + esc(c.body) + '</li>'; }).join('') + '</ul>' : '<p class="mt-1 text-xs text-white/40">No comments yet.</p>') +
      '<form id="comForm" class="mt-2 flex gap-2"><input id="comText" class="field min-w-0 flex-1" maxlength="1000" placeholder="Write a comment" aria-label="Comment" /><button type="submit" class="btn btn-ghost btn-sm">Send</button></form>';
  }

  function drawLog() {
    $('teamLog').innerHTML = D.log.length ? D.log.slice(0, 10).map(function (l) { return '<li>' + esc(l.email || (/^client_/.test(l.action) ? 'The client' : 'Someone')) + ' ' + esc(T[l.action] || l.action) + '</li>'; }).join('') : '<li>Nothing yet.</li>';
  }
  function loadReport(days) {
    var box = $('teamReport');
    if (!box) return;
    if (D.role !== 'owner') { box.innerHTML = ''; return; }
    days = days || 7;
    Vane.api('GET', '/api/cowork/report?days=' + days).then(function (r) {
      if (!r.ok) { box.innerHTML = ''; return; }
      var x = r.data.report, t = x.totals;
      box.innerHTML = '<div class="mt-6 flex items-center justify-between"><h3 class="text-sm font-semibold">Report</h3><span class="flex gap-1"><button type="button" class="btn btn-' + (days === 7 ? 'white' : 'ghost') + ' btn-sm" data-rep="7">7 days</button><button type="button" class="btn btn-' + (days === 30 ? 'white' : 'ghost') + ' btn-sm" data-rep="30">30 days</button></span></div>' +
        '<ul class="mt-2 space-y-1 text-xs text-white/60"><li>Proposed: ' + t.created + ' · to review: ' + t.submitted + '</li><li>Approved: ' + (t.approved + t.client_approved) + ' (client ' + t.client_approved + ') · returned: ' + (t.returned + t.client_returned) + '</li><li>Scheduled: ' + t.scheduled + ' · comments: ' + (t.commented + t.client_commented) + '</li><li>' + (x.reviewHours === null ? 'No decisions yet' : 'Average time to a decision: ' + x.reviewHours + ' h') + '</li>' +
        (x.byMember.length ? '<li>Most active: ' + x.byMember.slice(0, 3).map(function (m) { return esc(m.email || 'someone') + ' (' + m.actions + ')'; }).join(', ') + '</li>' : '') + '</ul>' +
        '<button type="button" class="btn btn-ghost btn-sm mt-2" data-rep-send="' + days + '">Send it to me</button><p class="mt-1 text-[11px] text-white/35">It also arrives on Monday morning when the week was not quiet.</p>';
    });
  }
  function loadProcess(days) {
    var box = $('teamProcess');
    if (!box) return;
    if (D.role !== 'owner') { box.innerHTML = ''; return; }
    days = days || 30;
    Vane.api('GET', '/api/cowork/process?days=' + days).then(function (r) {
      if (!r.ok) { box.innerHTML = ''; return; }
      var x = r.data.stats, q = x.rounds;
      var btn = function (d) { return '<button type="button" class="btn btn-' + (days === d ? 'white' : 'ghost') + ' btn-sm" data-proc="' + d + '">' + d + ' days</button>'; };
      var steps = x.steps.map(function (s) { return '<li>' + esc(s.label) + ': ' + (s.medianHours === null ? '<span class="text-white/35">too few cases (' + s.n + ')</span>' : '<b>' + s.medianHours + ' h</b> <span class="text-white/35">typical, ' + s.n + ' posts</span>') + '</li>'; }).join('');
      var max = Math.max.apply(null, x.load.map(function (d) { return d.count; }).concat([1]));
      var bars = x.load.map(function (d) { return '<span title="' + esc(d.date) + ': ' + d.count + '" class="inline-block w-3 rounded-sm ' + (d.count ? 'bg-white/50' : 'bg-white/10') + '" style="height:' + (4 + Math.round(d.count / max * 20)) + 'px"></span>'; }).join('<span class="inline-block w-0.5"></span>');
      box.innerHTML = '<div class="mt-6 flex items-center justify-between"><h3 class="text-sm font-semibold">How approval is going</h3><span class="flex gap-1">' + btn(7) + btn(30) + btn(90) + '</span></div>' +
        '<ul class="mt-2 space-y-1 text-xs text-white/60"><li>Trips to review: ' + q.total + (q.returnShare === null ? ' <span class="text-white/35">(too few for a share)</span>' : ' · returned: <b>' + q.returnShare + '%</b>') + '</li>' + steps +
        '<li>' + (x.editsBeforeApproval.median === null ? 'Edits before approval: <span class="text-white/35">too few cases</span>' : 'Edits before approval: <b>' + x.editsBeforeApproval.median + '</b> typical') + '</li>' +
        '<li>' + (x.bottleneck ? 'Slowest step: <b>' + esc(x.bottleneck.label) + '</b>' : '<span class="text-white/35">No single step stands out yet.</span>') + '</li>' +
        '<li>In review now: ' + x.waiting.total + (x.waiting.total ? ' · oldest ' + x.waiting.oldestHours + ' h' + (x.waiting.overDay ? ' · ' + x.waiting.overDay + ' over a day' : '') : '') + '</li></ul>' +
        (x.authors.length ? '<p class="mt-3 text-[11px] uppercase tracking-wide text-white/35">By author (alphabetical, not a ranking)</p><ul class="mt-1 space-y-1 text-xs text-white/60">' + x.authors.map(function (a) { return '<li>' + esc(a.email || 'someone') + ': ' + a.proposed + ' proposed' + (a.decided ? ', ' + a.firstTime + ' of ' + a.decided + ' decisions approved at once' : '') + '</li>'; }).join('') + '</ul>' : '') +
        '<p class="mt-3 text-[11px] uppercase tracking-wide text-white/35">Next 14 days · lined up' + (x.gaps ? ' · ' + x.gaps + ' empty' : '') + '</p><div class="mt-1 flex items-end h-6">' + bars + '</div><p class="mt-1 text-[11px] text-white/35">Times are typical (median) values from the journal; with fewer than 3 cases no number is shown.</p>';
    });
  }
  $('teamProcess').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-proc]') : null;
    if (t) loadProcess(Number(t.getAttribute('data-proc')));
  });
  $('teamReport').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-rep],[data-rep-send]') : null;
    if (!t) return;
    if (t.hasAttribute('data-rep')) return loadReport(Number(t.getAttribute('data-rep')));
    Vane.api('POST', '/api/cowork/report', { days: Number(t.getAttribute('data-rep-send')) }).then(function (r) { if (!r.ok) return note(r.error || 'Could not send.', true); note(r.data.sent.email || r.data.sent.telegram ? 'Sent.' : 'Nothing was sent: switch on e-mail or link Telegram first.', !(r.data.sent.email || r.data.sent.telegram)); });
  });
  var media = null;
  function fillMedia() {
    var sel = $('itMedia');
    if (!sel) return;
    var put = function () {
      var cur = sel.getAttribute('data-current') || '', list = media.slice();
      if (cur && !list.some(function (a) { return a.url === cur; })) list.unshift({ url: cur, name: 'Attached file', kind: '' });
      sel.innerHTML = '<option value="">No file</option>' + list.map(function (a) { return '<option value="' + esc(a.url) + '"' + (a.url === cur ? ' selected' : '') + '>' + esc(a.name) + (a.kind ? ' (' + a.kind + ')' : '') + '</option>'; }).join('');
    };
    if (media) return put();
    Vane.api('GET', '/api/cowork/media').then(function (r) { media = r.ok ? r.data.assets : []; put(); });
  }
  function draw() { drawBoard(); drawPost(); drawLog(); fillMedia(); }

  // ── the shared library: snippets and hashtag sets of the team ──
  var lib = { entries: [], userId: null, editing: null };
  function drawLibrary() {
    var box = $('teamLibrary');
    if (!box) return;
    if (!D.ready) { box.innerHTML = ''; return; }
    var e = lib.editing;
    box.innerHTML = '<div class="mt-6 flex items-center justify-between"><h3 class="text-sm font-semibold">Shared library</h3>' + (canEdit() ? '<button type="button" class="btn btn-ghost btn-sm" data-lib-new="1">Add</button>' : '') + '</div>' +
      (e ? '<form id="libForm" class="mt-2 space-y-2" autocomplete="off"><select id="libKind" class="field w-full"' + (e.id ? ' disabled' : '') + '><option value="snippet"' + (e.kind === 'snippet' ? ' selected' : '') + '>Snippet</option><option value="hashtags"' + (e.kind === 'hashtags' ? ' selected' : '') + '>Hashtags</option></select>' +
        '<input id="libTitle" class="field w-full" maxlength="60" placeholder="Name" value="' + esc(e.title || '') + '" aria-label="Name" /><textarea id="libBody" class="field w-full" rows="3" maxlength="2000" placeholder="The text" aria-label="Text">' + esc(e.body || '') + '</textarea>' +
        '<div class="flex gap-2"><button type="submit" class="btn btn-white btn-sm">Save</button><button type="button" class="btn btn-ghost btn-sm" data-lib-cancel="1">Cancel</button></div></form>' : '') +
      (lib.entries.length ? lib.entries.map(function (x) {
        var mine = D.role === 'owner' || (D.role === 'editor' && x.createdBy === lib.userId);
        return '<div class="mt-2 rounded-xl border border-white/10 px-3 py-2 text-xs"><div class="flex items-center justify-between gap-2"><span class="min-w-0 truncate font-medium text-white/80">' + esc(x.title) + ' <span class="font-normal text-white/40">' + (x.kind === 'hashtags' ? 'hashtags' : 'snippet') + '</span></span>' +
          '<span class="flex shrink-0 gap-1"><button type="button" class="btn btn-white btn-sm" data-lib-use="' + esc(x.id) + '">Use</button>' + (mine ? '<button type="button" class="btn btn-ghost btn-sm" data-lib-edit="' + esc(x.id) + '">Edit</button><button type="button" class="btn btn-ghost btn-sm" data-lib-del="' + esc(x.id) + '">Delete</button>' : '') + '</span></div>' +
          '<p class="mt-1 line-clamp-2 whitespace-pre-wrap text-white/50">' + esc(x.body) + '</p></div>';
      }).join('') : '<p class="mt-2 text-xs text-white/40">Nothing shared yet.</p>');
  }
  function loadLibrary() {
    Vane.api('GET', '/api/cowork/library').then(function (r) { if (r.ok) { lib.entries = r.data.entries; lib.userId = r.data.userId; } drawLibrary(); });
  }
  $('teamLibrary').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-lib-new],[data-lib-cancel],[data-lib-use],[data-lib-edit],[data-lib-del]') : null;
    if (!t) return;
    var id = t.getAttribute('data-lib-use') || t.getAttribute('data-lib-edit') || t.getAttribute('data-lib-del');
    var x = lib.entries.filter(function (y) { return y.id === id; })[0];
    if (t.hasAttribute('data-lib-new')) { lib.editing = { kind: 'snippet' }; return drawLibrary(); }
    if (t.hasAttribute('data-lib-cancel')) { lib.editing = null; return drawLibrary(); }
    if (t.hasAttribute('data-lib-edit') && x) { lib.editing = x; return drawLibrary(); }
    if (t.hasAttribute('data-lib-del')) return Vane.api('DELETE', '/api/cowork/library?id=' + encodeURIComponent(id)).then(function (r) { if (!r.ok) note(r.error || 'Could not delete.', true); loadLibrary(); });
    if (t.hasAttribute('data-lib-use') && x) {
      var ta = $('itText');
      if (ta) { ta.value = (ta.value ? ta.value + (x.kind === 'hashtags' ? ' ' : '\n') : '') + x.body; ta.focus(); note('Inserted.'); }
      else if (navigator.clipboard) navigator.clipboard.writeText(x.body).then(function () { note('Copied. Paste it into a post.'); });
    }
  });
  $('teamLibrary').addEventListener('submit', function (e) {
    e.preventDefault();
    var ed = lib.editing, body = { title: $('libTitle').value, body: $('libBody').value };
    var p = ed && ed.id ? Vane.api('PATCH', '/api/cowork/library', Object.assign({ id: ed.id }, body)) : Vane.api('POST', '/api/cowork/library', Object.assign({ kind: $('libKind').value }, body));
    p.then(function (r) { if (!r.ok) return note(r.error || 'Could not save.', true); lib.editing = null; loadLibrary(); });
  });

  function loadLinks() {
    var box = $('teamLinks');
    if (!box) return;
    if (D.role !== 'owner') { box.innerHTML = ''; return; }
    Vane.api('GET', '/api/cowork/links').then(function (r) {
      if (!r.ok) { box.innerHTML = ''; return; }
      box.innerHTML = '<h3 class="mt-6 text-sm font-semibold">Client links</h3>' + (r.data.links.length ? r.data.links.map(function (l) {
        return '<div class="mt-2 flex items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2 text-xs"><span class="min-w-0 truncate">' + esc(l.label || 'Client') + ' · ' + l.itemCount + ' post' + (l.itemCount === 1 ? '' : 's') + ' · ' + (l.lastUsedAt ? 'opened' : 'not opened yet') + '</span><button type="button" class="btn btn-ghost btn-sm" data-unlink="' + esc(l.id) + '">Revoke</button></div>';
      }).join('') : '<p class="mt-2 text-xs text-white/40">No active links.</p>');
    });
  }
  function loadClients() {
    var box = $('teamClients');
    if (!box) return;
    if (D.role !== 'owner') { box.innerHTML = ''; CL = []; return; }
    Vane.api('GET', '/api/cowork/clients').then(function (r) {
      if (!r.ok) { box.innerHTML = r.status === 503 ? '<p class="mt-6 text-xs text-white/40">Clients are not set up yet.</p>' : ''; return; }
      var hadFilter = CL.length === 0 && r.data.clients.length > 0;
      CL = r.data.clients;
      var chans = r.data.channels, names = {}; chans.forEach(function (c) { names[c.id] = c.name; });
      var links = r.data.links;
      box.innerHTML = '<h3 class="mt-6 text-sm font-semibold">Clients</h3>' +
        (CL.length ? CL.map(function (c) {
          var mine = links.filter(function (l) { return l.clientId === c.id; });
          return '<div class="mt-2 rounded-xl border border-white/10 px-3 py-2 text-xs"><div class="flex items-center justify-between gap-2"><span class="min-w-0 truncate"><b>' + esc(c.name) + '</b> · ' + c.channelIds.map(function (i) { return esc(names[i] || 'channel'); }).join(', ') + '</span><span class="flex shrink-0 gap-1"><button type="button" class="btn btn-ghost btn-sm" data-cl-link="' + esc(c.id) + '">Report link</button><button type="button" class="btn btn-ghost btn-sm" data-cl-del="' + esc(c.id) + '">Delete</button></span></div>' +
            mine.map(function (l) { return '<div class="mt-1 flex items-center justify-between gap-2 text-white/45"><span>Report link · ' + l.days + ' days · until ' + new Date(l.expiresAt * 1000).toLocaleDateString() + '</span><button type="button" class="btn btn-ghost btn-sm" data-cl-revoke="' + esc(l.id) + '">Revoke</button></div>'; }).join('') + '</div>';
        }).join('') : '<p class="mt-2 text-xs text-white/40">No clients yet. A client is a group of your channels with its own results page.</p>') +
        '<form id="clForm" class="mt-3 rounded-xl border border-white/10 p-3" autocomplete="off"><input class="field w-full" name="name" maxlength="60" placeholder="Client name" aria-label="Client name" />' +
        '<div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/65">' + chans.map(function (c) { return '<label class="flex items-center gap-1"><input type="checkbox" name="ch" value="' + esc(c.id) + '" /> ' + esc(c.name) + '</label>'; }).join('') + '</div>' +
        '<button type="submit" class="btn btn-white btn-sm mt-2">Add client</button></form><div id="clLink"></div>';
      if (hadFilter) draw();
    });
  }
  $('teamClients').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, ids = Array.prototype.slice.call(f.querySelectorAll('input[name=ch]:checked')).map(function (i) { return i.value; });
    Vane.api('POST', '/api/cowork/clients', { name: f.elements.name.value, channelIds: ids }).then(function (r) { if (!r.ok) return note(r.error || 'Could not add.', true); note('Client added.'); loadClients(); });
  });
  $('teamClients').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-cl-link],[data-cl-del],[data-cl-revoke]') : null;
    if (!t) return;
    if (t.hasAttribute('data-cl-del')) { if (!window.confirm('Delete this client and its report links? Posts stay.')) return; if (clientFilter === t.getAttribute('data-cl-del')) clientFilter = ''; return Vane.api('DELETE', '/api/cowork/clients?id=' + encodeURIComponent(t.getAttribute('data-cl-del'))).then(function (r) { if (!r.ok) note(r.error || 'Could not delete.', true); CL = []; loadItems(true); }); }
    if (t.hasAttribute('data-cl-revoke')) return Vane.api('DELETE', '/api/cowork/clients?linkId=' + encodeURIComponent(t.getAttribute('data-cl-revoke'))).then(function (r) { if (!r.ok) note(r.error || 'Could not revoke.', true); loadClients(); });
    Vane.api('POST', '/api/cowork/clients', { action: 'report_link', clientId: t.getAttribute('data-cl-link'), days: 30, validDays: 30 }).then(function (r) {
      if (!r.ok) return note(r.error || 'Could not make the link.', true);
      var box = $('clLink'); if (box) { box.innerHTML = '<p class="mt-3 text-xs text-white/55">Send this link to your client. It is shown once, shows the last 30 days and works for 30 days:</p><input class="field mt-1 w-full" readonly value="' + esc(r.data.link) + '" />'; var i = box.querySelector('input'); if (i) { i.focus(); i.select(); } }
      loadClients();
    });
  });
  $('viewTeam').addEventListener('change', function (e) {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-client-filter')) { clientFilter = e.target.value; loadItems(true); }
  });
  function loadItems(keep) {
    return Vane.api('GET', '/api/cowork/items' + (clientFilter ? '?client=' + encodeURIComponent(clientFilter) : '')).then(function (r) {
      if (!r.ok) { D.ready = false; pipeline.innerHTML = ''; $('teamPost').innerHTML = '<p class="text-xs text-white/45">' + (r.status === 404 ? 'Create a workspace to start.' : esc(r.error || 'Could not load.')) + '</p>'; return; }
      D.items = r.data.items; D.channels = r.data.channels; D.log = r.data.log; D.role = r.data.role; D.userId = r.data.userId; D.ready = true;
      loadLinks(); loadLibrary(); loadReport(); loadProcess(); if (!clientFilter) loadClients();
      if (openId && !D.items.some(function (i) { return i.id === openId; })) { openId = null; detail = null; }
      return openId ? open(openId, true) : draw();
    });
  }
  function open(id, quiet) {
    openId = id; if (!quiet) mode = 'view';
    return Vane.api('GET', '/api/cowork/items?id=' + encodeURIComponent(id)).then(function (r) { detail = r.ok ? r.data : null; draw(); });
  }
  function done(r, msg) { if (!r.ok) { note(r.error || 'Could not do that.', true); return Promise.resolve(); } if (msg) note(msg); mode = 'view'; return loadItems(true); }
  function act(action, comment) { return Vane.api('POST', '/api/cowork/items', { id: openId, action: action, comment: comment }).then(function (r) { return done(r, { submit: 'Sent to review.', withdraw: 'Withdrawn.', approve: 'Approved.', 'return': 'Returned.', schedule: 'Scheduled.' }[action]); }); }

  var teamBox = $('viewTeam');
  teamBox.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-post],[data-new],[data-do],[data-cancel],[data-unlink],[data-layout]') : null;
    if (!t) return;
    if (t.hasAttribute('data-layout')) { layout = t.getAttribute('data-layout'); return draw(); }
    if (t.hasAttribute('data-unlink')) return Vane.api('DELETE', '/api/cowork/links?id=' + encodeURIComponent(t.getAttribute('data-unlink'))).then(function (r) { if (!r.ok) note(r.error || 'Could not revoke.', true); loadLinks(); loadItems(true); });
    if (t.hasAttribute('data-post')) return open(t.getAttribute('data-post'));
    if (t.hasAttribute('data-new')) { mode = 'new'; return draw(); }
    if (t.hasAttribute('data-cancel')) { mode = 'view'; return draw(); }
    var a = t.getAttribute('data-do');
    if (a === 'link') return Vane.api('POST', '/api/cowork/links', { itemIds: [openId], label: window.prompt('Who is it for? (shown to the client, optional)', '') || '' }).then(function (r) {
      if (!r.ok) return note(r.error || 'Could not make the link.', true);
      var box = $('itLink'); if (box) { box.innerHTML = '<p class="mt-3 text-xs text-white/55">Send this link to your client. It is shown once and works for 14 days:</p><input class="field mt-1 w-full text-xs" readonly value="' + esc(r.data.link) + '" aria-label="Client link" />'; box.querySelector('input').select(); }
      loadLinks();
    });
    if (a === 'edit') { mode = 'edit'; return draw(); }
    if (a === 'return') { mode = 'return'; return draw(); }
    if (a === 'delete') { if (!window.confirm('Delete this post?')) return; return Vane.api('DELETE', '/api/cowork/items?id=' + encodeURIComponent(openId)).then(function (r) { openId = null; detail = null; return done(r, 'Deleted.'); }); }
    return act(a);
  });
  teamBox.addEventListener('submit', function (e) {
    var id = e.target.id;
    if (id === 'itForm') {
      e.preventDefault();
      if (mode === 'new') Vane.api('POST', '/api/cowork/items', formBody()).then(function (r) { if (r.ok) openId = r.data.id; return done(r, 'Saved.'); }).then(function () { if (openId) open(openId); });
      else Vane.api('PATCH', '/api/cowork/items', Object.assign({ id: openId }, formBody())).then(function (r) { return done(r, 'Saved.'); });
    } else if (id === 'retForm') {
      e.preventDefault(); act('return', $('retText').value);
    } else if (id === 'comForm') {
      e.preventDefault();
      var v = $('comText').value;
      if (v.trim()) Vane.api('POST', '/api/cowork/comments', { itemId: openId, body: v }).then(function (r) { return done(r); });
    }
  });

  // ── the workspace: real data ──
  var ws = null, prefs = null, chanEdit = '';
  var box = $('teamMembers'), seats = $('teamSeats');
  function note(t, bad) { if (window.Vane && Vane.toast) Vane.toast(bad ? 'err' : 'ok', t); }
  function rolePill(r) { return '<span class="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">' + r + '</span>'; }

  function drawWorkspace() {
    if (!ws) { box.innerHTML = '<p class="text-xs text-white/45">Loading…</p>'; return; }
    if (!ws.workspace) {
      seats.textContent = '';
      if (ws.canCreate === false) {
        box.innerHTML = '<div class="rounded-2xl border border-white/10 p-4 text-sm"><div class="font-semibold">Cowork: work on posts together</div>' +
          '<p class="mt-1 text-xs text-white/55">Your team prepares posts, you approve and schedule them, and your client approves by a link without an account. 5 seats are included. If someone invited you, open their invite link instead: you do not need a plan to join.</p>' +
          '<a href="/checkout?plan=cowork" class="btn btn-white btn-sm mt-3">Get Cowork</a> <a href="/pricing" class="btn btn-ghost btn-sm mt-3">See the plan</a></div>';
        return;
      }
      box.innerHTML = '<form id="wsCreate" class="space-y-2" autocomplete="off"><p class="text-xs text-white/50">You have no workspace yet. Create one to invite your team.</p>' +
        '<input id="wsName" class="field w-full" maxlength="60" placeholder="Workspace name" aria-label="Workspace name" /><button type="submit" class="btn btn-white btn-sm">Create workspace</button></form>';
      return;
    }
    var owner = ws.role === 'owner', me = ws.me;
    seats.textContent = '· ' + ws.seats.used + ' of ' + ws.seats.limit + ' seats';
    var banner = ws.frozen ? '<div class="mb-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">' + (owner ? 'Your Cowork plan has ended, so the workspace is paused: nothing is deleted, and your team can still read and comment. <a class="underline" href="/checkout?plan=cowork">Renew Cowork</a> to continue.' : 'This workspace is paused because the owner’s plan has ended. You can still read and comment.') + '</div>' : '';
    var planLine = owner && ws.plan && ws.plan.active && ws.plan.endsAt ? '<p class="mt-1 text-[11px] text-white/35">Cowork plan active until ' + new Date(ws.plan.endsAt * 1000).toLocaleDateString() + '</p>' : '';
    box.innerHTML = banner + '<p class="text-xs text-white/45">' + esc(ws.workspace.name) + ' · you are ' + ws.role + '</p>' + planLine +
      ws.members.map(function (m) {
        var mine = m.userId === me;
        var ctl = m.role === 'owner' ? rolePill('owner')
          : owner ? '<select class="field !py-1 text-xs" data-role="' + esc(m.userId) + '" aria-label="Role of ' + esc(m.email) + '"><option value="editor"' + (m.role === 'editor' ? ' selected' : '') + '>editor</option><option value="viewer"' + (m.role === 'viewer' ? ' selected' : '') + '>viewer</option></select>'
          : rolePill(m.role);
        var chBtn = owner && m.role !== 'owner' ? '<button type="button" class="btn btn-ghost btn-sm" data-chan="' + esc(m.userId) + '" title="Which channels this person may use">' + (m.channelIds ? m.channelIds.length + ' ch' : 'All ch') + '</button>' : '';
        var act = chBtn + (m.role === 'owner' ? '' : owner ? '<button type="button" class="btn btn-ghost btn-sm" data-remove="' + esc(m.userId) + '">Remove</button>' : mine ? '<button type="button" class="btn btn-ghost btn-sm" data-remove="' + esc(m.userId) + '">Leave</button>' : '');
        var edit = chanEdit === m.userId ? '<form class="mt-1 rounded-xl border border-white/10 p-3 text-xs" data-chanform="' + esc(m.userId) + '"><label class="mb-1 flex items-center gap-1.5"><input type="checkbox" name="all"' + (m.channelIds ? '' : ' checked') + ' /> All channels</label>' + D.channels.map(function (c) { return '<label class="flex items-center gap-1.5"><input type="checkbox" name="c" value="' + esc(c.id) + '"' + (m.channelIds && m.channelIds.indexOf(c.id) >= 0 ? ' checked' : '') + ' /> ' + esc(c.name) + '</label>'; }).join('') + '<button type="submit" class="btn btn-white btn-sm mt-2">Save</button></form>' : '';
        return '<div class="flex items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm"><span class="min-w-0 truncate">' + esc(m.name || m.email) + '</span><span class="flex shrink-0 items-center gap-2">' + ctl + act + '</span></div>' + edit;
      }).join('') +
      (prefs ? '<div class="mt-3 rounded-xl border border-white/10 p-3 text-xs text-white/60"><div class="mb-1 font-semibold text-white/75">Tell me about my team’s posts</div><label class="flex items-center gap-1.5"><input type="checkbox" data-pref="email"' + (prefs.email ? ' checked' : '') + ' /> by e-mail</label><label class="flex items-center gap-1.5"><input type="checkbox" data-pref="telegram"' + (prefs.telegram ? ' checked' : '') + ' /> in Telegram' + (prefs.telegramLinked ? '' : ' <span class="text-white/35">(link the bot in Analytics first)</span>') + '</label></div>' : '') +
      (owner ? ws.invites.map(function (i) {
        return '<div class="flex items-center justify-between gap-2 rounded-xl border border-dashed border-white/15 px-3 py-2 text-xs text-white/55"><span class="min-w-0 truncate">' + esc(i.email) + ' · invited as ' + i.role + '</span><button type="button" class="btn btn-ghost btn-sm" data-revoke="' + esc(i.id) + '">Revoke</button></div>';
      }).join('') +
      '<form id="wsInvite" class="mt-3 space-y-2" autocomplete="off"><input id="wsEmail" type="email" class="field w-full" maxlength="254" placeholder="teammate@example.com" aria-label="E-mail to invite" />' +
      '<div class="flex gap-2"><select id="wsRole" class="field" aria-label="Role"><option value="editor">editor</option><option value="viewer">viewer</option></select><button type="submit" class="btn btn-white btn-sm">Invite</button></div>' +
      '<p class="text-[11px] text-white/35">We e-mail the invite. You also get the link to send yourself. It works once, for 7 days, for that e-mail only.</p></form><div id="wsLink"></div>' : '');
  }

  function load() {
    loadItems();
    Vane.api('GET', '/api/cowork/workspace').then(function (r) {
      if (!r.ok) { box.innerHTML = '<p class="text-xs text-white/45">' + esc(r.error || 'Could not load the workspace.') + '</p>'; return; }
      ws = r.data;
      ws.me = ws.meId;
      Vane.api('GET', '/api/cowork/prefs').then(function (p) { if (p.ok) { prefs = p.data; drawWorkspace(); } });
      drawWorkspace();
    });
  }

  box.addEventListener('submit', function (e) {
    e.preventDefault();
    if (e.target.getAttribute && e.target.getAttribute('data-chanform')) {
      var f = e.target, all = f.querySelector('input[name="all"]').checked, ids = [].map.call(f.querySelectorAll('input[name="c"]:checked'), function (x) { return x.value; });
      return Vane.api('PATCH', '/api/cowork/members', { userId: f.getAttribute('data-chanform'), channelIds: all ? null : ids }).then(function (r) { if (!r.ok) return note(r.error || 'Could not save.', true); chanEdit = ''; load(); });
    }
    if (e.target.id === 'wsCreate') {
      Vane.api('POST', '/api/cowork/workspace', { name: $('wsName').value }).then(function (r) { if (!r.ok) return note(r.error || 'Could not create.', true); load(); });
    } else if (e.target.id === 'wsInvite') {
      Vane.api('POST', '/api/cowork/invites', { email: $('wsEmail').value, role: $('wsRole').value }).then(function (r) {
        if (!r.ok) return note(r.error || 'Could not invite.', true);
        load();
        setTimeout(function () { var l = $('wsLink'); if (l) l.innerHTML = '<p class="mt-2 text-xs text-white/55">' + (r.data.emailed ? 'We e-mailed the invite. You can also send this link yourself (shown once):' : 'Send this link (shown once):') + '</p><input class="field mt-1 w-full text-xs" readonly value="' + esc(r.data.link) + '" aria-label="Invite link" />'; var i = $('wsLink'); if (i) i.querySelector('input').select(); }, 400);
      });
    }
  });
  box.addEventListener('click', function (e) {
    var c = e.target.closest ? e.target.closest('[data-chan]') : null;
    if (c) { chanEdit = chanEdit === c.getAttribute('data-chan') ? '' : c.getAttribute('data-chan'); return drawWorkspace(); }
    var t = e.target.closest ? e.target.closest('[data-remove],[data-revoke]') : null;
    if (!t) return;
    var p = t.hasAttribute('data-remove') ? Vane.api('DELETE', '/api/cowork/members?userId=' + encodeURIComponent(t.getAttribute('data-remove'))) : Vane.api('DELETE', '/api/cowork/invites?id=' + encodeURIComponent(t.getAttribute('data-revoke')));
    p.then(function (r) { if (!r.ok) return note(r.error || 'Could not do that.', true); load(); });
  });
  box.addEventListener('change', function (e) {
    var pf = e.target.getAttribute && e.target.getAttribute('data-pref');
    if (pf) { var body = {}; body[pf] = e.target.checked; return Vane.api('PATCH', '/api/cowork/prefs', body).then(function (r) { if (r.ok) prefs = r.data; else note(r.error || 'Could not save.', true); }); }
    var id = e.target.getAttribute && e.target.getAttribute('data-role');
    if (id) Vane.api('PATCH', '/api/cowork/members', { userId: id, role: e.target.value }).then(function (r) { if (!r.ok) note(r.error || 'Could not change the role.', true); load(); });
  });

  // An invite link is /app#team/<token>: the token is read here, taken out of the address bar and offered for acceptance.
  function invite() {
    var m = /^#team\/([0-9a-f]{64})$/.exec(location.hash);
    if (!m) return;
    var token = m[1];
    history.replaceState(null, '', location.pathname + location.search + '#team');
    if (!window.confirm('You were invited to a Cowork workspace. Join it?')) return;
    Vane.api('POST', '/api/cowork/invites', { accept: token }).then(function (r) { note(r.ok ? 'You joined the workspace.' : (r.error || 'This invite does not work.'), !r.ok); load(); });
  }

  document.addEventListener('vane:team', function () { invite(); load(); });
  if (location.hash.indexOf('#team') === 0) { invite(); load(); }
})();
