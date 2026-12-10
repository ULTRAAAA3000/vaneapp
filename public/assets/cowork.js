(function () {
  'use strict';
  // Cowork, closed preview: the Team tab. The approval board is still SAMPLE data (stage 3); the workspace, members and invites are real (/api/cowork).
  var pipeline = document.getElementById('teamPipeline');
  if (!pipeline) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  var STAGES = [['draft', 'Draft'], ['review', 'In review'], ['approved', 'Approved'], ['scheduled', 'Scheduled']];
  var posts = [
    { id: 1, text: 'Autumn menu is live. Three new dishes, all made with local produce.', stage: 'draft', by: 'Anna K.', comments: [] },
    { id: 2, text: 'Meet the team behind the bar: a short story about how we pick our coffee.', stage: 'review', by: 'Mark S.', comments: [{ who: 'Client', text: 'Please use the new logo.' }] },
    { id: 3, text: 'Friday night: live music from 8 pm. Book a table in the link.', stage: 'approved', by: 'Anna K.', comments: [] },
    { id: 4, text: 'Thank you for a great month. See you in November!', stage: 'scheduled', by: 'Mark S.', comments: [] }
  ];
  var log = ['Anna K. sent “Meet the team…” to review', 'Client left a comment on “Meet the team…”', 'You approved “Friday night…”'];
  var openId = 2;

  function draw() {
    pipeline.innerHTML = STAGES.map(function (s) {
      var items = posts.filter(function (p) { return p.stage === s[0]; });
      return '<div class="rounded-2xl border border-white/10 p-3"><div class="flex items-center justify-between text-xs text-white/55"><span class="font-semibold text-white/80">' + s[1] + '</span><span>' + items.length + '</span></div>' +
        items.map(function (p) { return '<button type="button" data-post="' + p.id + '" class="mt-2 block w-full rounded-xl bg-white/[0.05] p-2.5 text-left text-xs leading-snug text-white/75 hover:bg-white/10"' + (p.id === openId ? ' aria-current="true"' : '') + '>' + esc(p.text.slice(0, 60)) + (p.text.length > 60 ? '…' : '') + '</button>'; }).join('') + '</div>';
    }).join('');

    var p = posts.filter(function (x) { return x.id === openId; })[0];
    var next = { draft: ['review', 'Send to review'], review: ['approved', 'Approve'], approved: ['scheduled', 'Schedule'] }[p.stage];
    $('teamPost').innerHTML = '<p class="text-sm leading-relaxed text-white/85">' + esc(p.text) + '</p><p class="mt-1 text-xs text-white/40">By ' + esc(p.by) + '</p>' +
      (p.comments.length ? '<ul class="mt-3 space-y-1.5">' + p.comments.map(function (c) { return '<li class="rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/70"><span class="font-semibold text-white/85">' + esc(c.who) + ':</span> ' + esc(c.text) + '</li>'; }).join('') + '</ul>' : '<p class="mt-3 text-xs text-white/40">No comments yet.</p>') +
      '<div class="mt-3 flex flex-wrap gap-2">' + (next ? '<button type="button" class="btn btn-white btn-sm" data-move="' + next[0] + '">' + next[1] + '</button>' : '') +
      '<button type="button" class="btn btn-ghost btn-sm" data-comment="1">Add a comment</button></div>' +
      '<p class="mt-3 text-[11px] text-white/35">An editor can only send a post to review: approving and scheduling are for the owner or the client by link.</p>';

    $('teamLog').innerHTML = log.slice(0, 6).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('');
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-post],[data-move],[data-comment]') : null;
    if (!t || !pipeline) return;
    var p = posts.filter(function (x) { return x.id === openId; })[0];
    if (t.hasAttribute('data-post')) openId = Number(t.getAttribute('data-post'));
    else if (t.hasAttribute('data-move')) { p.stage = t.getAttribute('data-move'); log.unshift('You moved “' + p.text.slice(0, 24) + '…” to ' + p.stage); }
    else if (t.hasAttribute('data-comment')) { p.comments.push({ who: 'You', text: 'Sample comment' }); log.unshift('You commented on “' + p.text.slice(0, 24) + '…”'); }
    else return;
    draw();
  });
  draw();

  // ── the workspace: real data ──
  var ws = null;
  var box = $('teamMembers'), seats = $('teamSeats');
  function note(t, bad) { if (window.Vane && Vane.toast) Vane.toast(bad ? 'err' : 'ok', t); }
  function rolePill(r) { return '<span class="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">' + r + '</span>'; }

  function drawWorkspace() {
    if (!ws) { box.innerHTML = '<p class="text-xs text-white/45">Loading…</p>'; return; }
    if (!ws.workspace) {
      seats.textContent = '';
      box.innerHTML = '<form id="wsCreate" class="space-y-2" autocomplete="off"><p class="text-xs text-white/50">You have no workspace yet. Create one to invite your team.</p>' +
        '<input id="wsName" class="field w-full" maxlength="60" placeholder="Workspace name" aria-label="Workspace name" /><button type="submit" class="btn btn-white btn-sm">Create workspace</button></form>';
      return;
    }
    var owner = ws.role === 'owner', me = ws.me;
    seats.textContent = '· ' + ws.seats.used + ' of ' + ws.seats.limit + ' seats';
    box.innerHTML = '<p class="text-xs text-white/45">' + esc(ws.workspace.name) + ' · you are ' + ws.role + '</p>' +
      ws.members.map(function (m) {
        var mine = m.userId === me;
        var ctl = m.role === 'owner' ? rolePill('owner')
          : owner ? '<select class="field !py-1 text-xs" data-role="' + esc(m.userId) + '" aria-label="Role of ' + esc(m.email) + '"><option value="editor"' + (m.role === 'editor' ? ' selected' : '') + '>editor</option><option value="viewer"' + (m.role === 'viewer' ? ' selected' : '') + '>viewer</option></select>'
          : rolePill(m.role);
        var act = m.role === 'owner' ? '' : owner ? '<button type="button" class="btn btn-ghost btn-sm" data-remove="' + esc(m.userId) + '">Remove</button>' : mine ? '<button type="button" class="btn btn-ghost btn-sm" data-remove="' + esc(m.userId) + '">Leave</button>' : '';
        return '<div class="flex items-center justify-between gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm"><span class="min-w-0 truncate">' + esc(m.name || m.email) + '</span><span class="flex shrink-0 items-center gap-2">' + ctl + act + '</span></div>';
      }).join('') +
      (owner ? ws.invites.map(function (i) {
        return '<div class="flex items-center justify-between gap-2 rounded-xl border border-dashed border-white/15 px-3 py-2 text-xs text-white/55"><span class="min-w-0 truncate">' + esc(i.email) + ' · invited as ' + i.role + '</span><button type="button" class="btn btn-ghost btn-sm" data-revoke="' + esc(i.id) + '">Revoke</button></div>';
      }).join('') +
      '<form id="wsInvite" class="mt-3 space-y-2" autocomplete="off"><input id="wsEmail" type="email" class="field w-full" maxlength="254" placeholder="teammate@example.com" aria-label="E-mail to invite" />' +
      '<div class="flex gap-2"><select id="wsRole" class="field" aria-label="Role"><option value="editor">editor</option><option value="viewer">viewer</option></select><button type="submit" class="btn btn-white btn-sm">Invite</button></div>' +
      '<p class="text-[11px] text-white/35">You get a link to send yourself. It works once, for 7 days, for that e-mail only.</p></form><div id="wsLink"></div>' : '');
  }

  function load() {
    Vane.api('GET', '/api/cowork/workspace').then(function (r) {
      if (!r.ok) { box.innerHTML = '<p class="text-xs text-white/45">' + esc(r.error || 'Could not load the workspace.') + '</p>'; return; }
      ws = r.data;
      ws.me = ws.meId;
      drawWorkspace();
    });
  }

  box.addEventListener('submit', function (e) {
    e.preventDefault();
    if (e.target.id === 'wsCreate') {
      Vane.api('POST', '/api/cowork/workspace', { name: $('wsName').value }).then(function (r) { if (!r.ok) return note(r.error || 'Could not create.', true); load(); });
    } else if (e.target.id === 'wsInvite') {
      Vane.api('POST', '/api/cowork/invites', { email: $('wsEmail').value, role: $('wsRole').value }).then(function (r) {
        if (!r.ok) return note(r.error || 'Could not invite.', true);
        load();
        setTimeout(function () { var l = $('wsLink'); if (l) l.innerHTML = '<p class="mt-2 text-xs text-white/55">Send this link. It is shown once:</p><input class="field mt-1 w-full text-xs" readonly value="' + esc(r.data.link) + '" aria-label="Invite link" />'; var i = $('wsLink'); if (i) i.querySelector('input').select(); }, 400);
      });
    }
  });
  box.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-remove],[data-revoke]') : null;
    if (!t) return;
    var p = t.hasAttribute('data-remove') ? Vane.api('DELETE', '/api/cowork/members?userId=' + encodeURIComponent(t.getAttribute('data-remove'))) : Vane.api('DELETE', '/api/cowork/invites?id=' + encodeURIComponent(t.getAttribute('data-revoke')));
    p.then(function (r) { if (!r.ok) return note(r.error || 'Could not do that.', true); load(); });
  });
  box.addEventListener('change', function (e) {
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
