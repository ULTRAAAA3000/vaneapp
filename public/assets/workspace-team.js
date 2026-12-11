(function () {
  'use strict';
  // Team: who is in the workspace and what each role may do, invitations, channel access, how I am notified, and (for the owner) how approval is going.
  var esc = WS.esc, view = null, prefs = null;
  var ROLES = [['owner', 'Owner', 'Approves, schedules, manages people, clients, Notion and the plan. Pays for the workspace.'], ['manager', 'Manager', 'Does what an editor does, and also approves or returns posts. Cannot schedule or manage the team.'], ['editor', 'Editor', 'Writes posts and ideas, sends them to review, comments. Cannot approve or schedule.'], ['analyst', 'Analyst', 'Reads everything, Analytics and the insights included, and comments. Changes nothing.'], ['viewer', 'Viewer', 'Reads what they are allowed to see and comments. Nothing else.']];

  function render(v) {
    view = v; paint();
    if (WS.S.role === 'owner') WS.api('GET', '/api/cowork/settings').then(function (r) { var c = document.getElementById('tViewers'); if (r.ok && c) c.checked = !!r.data.analyticsViewers; });
    WS.api('GET', '/api/cowork/prefs').then(function (r) { if (r.ok) { prefs = r.data; paintPrefs(); } });
    if (WS.S.role === 'owner') { loadProcess(30); loadReport(7); }
  }
  function paint() {
    var S = WS.S, owner = S.role === 'owner', used = S.members.length + S.invites.length, lim = S.seats ? S.seats.limit : 5;
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Team</h1><p class="ws-sub">' + (owner ? 'Invite people, choose what each may do and which channels they may write for.' : 'The people in ' + esc(S.ws.name) + ' and what each may do.') + '</p></div></div>' +
      '<div class="ws-grid c2"><section class="ws-card"><h2 class="ws-h2">Roles</h2><div class="ws-roles">' + ROLES.map(function (r) { return '<div class="ws-role">' + WS.avatar(r[1], 30) + '<div><b>' + r[1] + (S.role === r[0] ? ' <span class="ws-chip acc ml-1">you</span>' : '') + '</b>' + esc(r[2]) + '</div></div>'; }).join('') + '</div></section>' +
      '<section class="ws-card"><h2 class="ws-h2">Seats · ' + used + ' of ' + lim + '</h2><div class="ws-progress"><i style="width:' + Math.round(used / lim * 100) + '%"></i></div><p class="mt-2 text-xs text-white/45">5 seats are included. Only the owner pays; everybody invited works for free.</p>' +
      (owner ? '<form id="invForm" class="ws-form mt-3" autocomplete="off"><label>Invite by e-mail<input id="invMail" class="field w-full" type="email" maxlength="254" placeholder="name@company.com" /></label><label>Role<select id="invRole" class="field w-full"><option value="editor">Editor: writes posts</option><option value="manager">Manager: writes, approves and returns posts</option><option value="analyst">Analyst: reads everything, Analytics too</option><option value="viewer">Viewer: reads and comments</option></select></label><label>What they do <span class="text-white/35">(optional)</span><input id="invTitle" class="field w-full" maxlength="60" placeholder="Copywriter, Instagram" /></label><button class="btn btn-white btn-sm mt-3" type="submit"' + (S.frozen ? ' disabled' : '') + '>Send invitation</button><p class="mt-2 text-xs text-white/40">If the person already uses Vane they see the invitation at the top of Vane. Otherwise they get an e-mail with a link.</p><div id="invOut"></div></form>' : '') + '</section></div>' +
      (owner ? '<section class="ws-card mt-4" id="tAccess"><h2 class="ws-h2">Analytics for the team</h2><p class="text-sm text-white/60">Owners, managers, editors and analysts open Analytics from the sidebar and see the results of the channels they are allowed to work with. It is read-only, and it uses your Analytics plan.</p><label class="ws-check mt-3 cursor-pointer"><input type="checkbox" id="tViewers" class="accent-indigo-400" /><span>Let viewers open Analytics too</span></label></section>' : '') +
      '<h2 class="ws-h2 mt-6">People</h2><div id="tMembers" class="ws-grid c2"></div>' +
      (owner && S.invites.length ? '<h2 class="ws-h2 mt-6">Waiting for an answer</h2><div class="ws-grid c2" id="tInvites"></div>' : '') +
      '<div class="ws-grid c2 mt-6"><section class="ws-card" id="tPrefs"></section></div>' +
      (owner ? '<div class="ws-grid c2 mt-4"><section class="ws-card" id="tProc"><div class="ws-skel h-40"></div></section><section class="ws-card" id="tRep"><div class="ws-skel h-40"></div></section></div>' : '');
    members(); invites(); paintPrefs();
    var f = document.getElementById('invForm');
    if (f) f.addEventListener('submit', function (e) {
      e.preventDefault();
      WS.api('POST', '/api/cowork/invites', { email: document.getElementById('invMail').value, role: document.getElementById('invRole').value, title: document.getElementById('invTitle').value }).then(function (r) {
        if (!r.ok) return WS.toast(r.error || 'Could not invite.', true);
        WS.toast(r.data.emailed ? 'Invitation sent.' : 'Invitation created.');
        document.getElementById('invOut').innerHTML = '<p class="mt-3 text-xs text-white/55">' + (r.data.emailed ? 'We e-mailed it. You can also send this link yourself:' : 'E-mail is not set up here. Send this link yourself:') + '</p><input class="field mt-1 w-full" readonly value="' + esc(r.data.link) + '" aria-label="Invite link" />';
        document.getElementById('invMail').value = ''; WS.refresh().then(function () { members(); invites(); });
      });
    });
    view.onclick = function (e) {
      var t = e.target.closest ? e.target.closest('[data-chan],[data-rm],[data-revoke],[data-prof]') : null;
      if (!t) return;
      if (t.hasAttribute('data-prof')) return profModal(t.getAttribute('data-prof'));
      if (t.hasAttribute('data-revoke')) return WS.api('DELETE', '/api/cowork/invites?id=' + encodeURIComponent(t.getAttribute('data-revoke'))).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not revoke.', true); WS.refresh().then(function () { paint(); }); });
      if (t.hasAttribute('data-rm')) { var id = t.getAttribute('data-rm'), me = id === S.meId; return WS.confirm(me ? 'Leave this workspace?' : 'Remove this person?', me ? 'You lose access. The owner can invite you again.' : 'They lose access to the workspace. Their posts stay.', me ? 'Leave' : 'Remove').then(function (ok) { if (!ok) return; WS.api('DELETE', '/api/cowork/members?userId=' + encodeURIComponent(id)).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not do that.', true); if (me) return location.reload(); WS.refresh().then(function () { paint(); }); }); }); }
      chanModal(t.getAttribute('data-chan'));
    };
    view.onchange = function (e) {
      var uid = e.target.getAttribute && e.target.getAttribute('data-role');
      if (uid) return WS.api('PATCH', '/api/cowork/members', { userId: uid, role: e.target.value }).then(function (r) { if (!r.ok) WS.toast(r.error || 'Could not change the role.', true); else WS.toast('Role changed.'); WS.refresh().then(paint); });
      if (e.target.id === 'tViewers') { var on = e.target.checked; return WS.api('PATCH', '/api/cowork/settings', { analyticsViewers: on }).then(function (r) { if (!r.ok) { e.target.checked = !on; WS.toast(r.error || 'Could not save.', true); } else { WS.toast(on ? 'Viewers can open Analytics.' : 'Analytics is closed to viewers.'); WS.refresh(); } }); }
      var pf = e.target.getAttribute && e.target.getAttribute('data-pref');
      if (pf) { var b = {}; b[pf] = e.target.checked; WS.api('PATCH', '/api/cowork/prefs', b).then(function (r) { if (r.ok) prefs = r.data; else WS.toast(r.error || 'Could not save.', true); }); }
    };
  }
  function members() {
    var S = WS.S, owner = S.role === 'owner', box = document.getElementById('tMembers');
    if (!box) return;
    box.innerHTML = S.members.map(function (m, k) {
      var me = m.userId === S.meId, access = m.role === 'owner' ? 'All channels' : (S.role !== 'owner' && !me ? '' : m.channelIds === null ? 'All channels' : m.channelIds.length + ' channel' + (m.channelIds.length === 1 ? '' : 's'));
      return '<div class="ws-card hover flex flex-wrap items-center gap-3" style="animation:ws-in .4s ' + (k * 50) + 'ms both">' + WS.avatar(m.email, 38) + '<div class="min-w-[150px] flex-1"><p class="truncate text-sm font-medium">' + esc(m.displayName || m.name || m.email.split('@')[0]) + (me ? ' <span class="ws-chip acc ml-1">you</span>' : '') + (m.title ? ' <span class="text-xs font-normal text-white/50">· ' + esc(m.title) + '</span>' : '') + '</p><p class="truncate text-xs text-white/45">' + esc(m.email) + (access ? ' · ' + esc(access) : '') + '</p>' + (m.duties ? '<p class="mt-1 text-xs text-white/60">' + esc(m.duties) + '</p>' : '') + '</div>' +
        (owner && m.role !== 'owner' ? '<select class="field !w-auto !py-1.5 text-xs" data-role="' + esc(m.userId) + '" aria-label="Role"><option value="manager"' + (m.role === 'manager' ? ' selected' : '') + '>Manager</option><option value="editor"' + (m.role === 'editor' ? ' selected' : '') + '>Editor</option><option value="analyst"' + (m.role === 'analyst' ? ' selected' : '') + '>Analyst</option><option value="viewer"' + (m.role === 'viewer' ? ' selected' : '') + '>Viewer</option></select><button class="btn btn-ghost btn-sm" data-prof="' + esc(m.userId) + '">Name &amp; duties</button><button class="btn btn-ghost btn-sm" data-chan="' + esc(m.userId) + '">Channels</button><button class="btn btn-ghost btn-sm" data-rm="' + esc(m.userId) + '" aria-label="Remove">' + WS.icon('x', 'inline h-4 w-4') + '</button>' :
          '<span class="ws-chip ' + (m.role === 'owner' ? 'acc' : '') + '">' + esc(WS.roleName(m.role)) + '</span>' + ((me ? '<button class="btn btn-ghost btn-sm" data-prof="' + esc(m.userId) + '">My name</button>' : '') + (me && m.role !== 'owner' ? '<button class="btn btn-ghost btn-sm" data-rm="' + esc(m.userId) + '">Leave</button>' : ''))) + '</div>';
    }).join('');
  }
  function invites() {
    var box = document.getElementById('tInvites');
    if (!box) return;
    box.innerHTML = WS.S.invites.map(function (i) { return '<div class="ws-card flex items-center gap-3 !border-dashed">' + WS.avatar(i.email, 34) + '<div class="min-w-0 flex-1"><p class="truncate text-sm">' + esc(i.email) + '</p><p class="text-xs text-white/45">Invited as ' + esc(i.role) + ' · expires ' + new Date(i.expiresAt * 1000).toLocaleDateString() + '</p></div><button class="btn btn-ghost btn-sm" data-revoke="' + esc(i.id) + '">Revoke</button></div>'; }).join('');
  }
  /** A person's name for the team (themselves or the owner), and the title and duties the owner gives them. */
  function profModal(uid) {
    var m = WS.S.members.filter(function (x) { return x.userId === uid; })[0]; if (!m) return;
    var owner = WS.S.role === 'owner', me = uid === WS.S.meId;
    var pane = WS.modal('<h3 class="text-lg font-semibold">' + esc(m.displayName || m.name || m.email.split('@')[0]) + '</h3><p class="mt-1 text-sm text-white/50">' + esc(m.email) + ' · ' + esc(WS.roleName(m.role)) + '</p><form id="prForm" class="ws-form" autocomplete="off">' +
      '<label>Name shown to the team<input id="prName" class="field w-full" maxlength="40" value="' + esc(m.displayName || '') + '" placeholder="' + esc(m.name || m.email.split('@')[0]) + '" /></label>' +
      (owner ? '<label>Title<input id="prTitle" class="field w-full" maxlength="60" value="' + esc(m.title || '') + '" placeholder="Copywriter, Instagram" /></label><label>Duties<textarea id="prDuties" class="field w-full" rows="4" maxlength="400" placeholder="Writes the weekly posts, checks the facts, answers the comments.">' + esc(m.duties || '') + '</textarea></label>' : (m.title || m.duties ? '<p class="mt-3 text-sm text-white/65"><b>' + esc(m.title) + '</b><br>' + esc(m.duties) + '</p>' : '')) +
      '<div class="mt-4 flex gap-2"><button class="btn btn-white btn-sm" type="submit">Save</button><button class="btn btn-ghost btn-sm" type="button" data-close="1">Cancel</button></div></form>');
    pane.querySelector('#prForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var body = { userId: uid, displayName: pane.querySelector('#prName').value };
      if (owner) { body.title = pane.querySelector('#prTitle').value; body.duties = pane.querySelector('#prDuties').value; }
      WS.api('PATCH', '/api/cowork/members', body).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.toast('Saved.'); WS.close(); WS.refresh().then(function () { members(); }); });
    });
    if (!owner && !me) WS.close();
  }
  function chanModal(uid) {
    var m = WS.S.members.filter(function (x) { return x.userId === uid; })[0]; if (!m) return;
    var all = m.channelIds === null;
    var pane = WS.modal('<h3 class="text-lg font-semibold">Channels for ' + esc(m.email.split('@')[0]) + '</h3><p class="mt-1 text-sm text-white/50">They can only write for the channels you tick, and only see posts on those channels (and their own).</p><form id="chForm" class="ws-form"><div class="ws-pick"><label><input type="checkbox" id="chAll"' + (all ? ' checked' : '') + ' /> All channels</label></div><div class="ws-pick" id="chList">' + WS.S.channels.map(function (c) { return '<label><input type="checkbox" name="c" value="' + esc(c.id) + '"' + (all || (m.channelIds || []).indexOf(c.id) !== -1 ? ' checked' : '') + ' /> ' + esc(c.name) + '</label>'; }).join('') + '</div><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Save</button></div></form>');
    var allBox = pane.querySelector('#chAll'), boxes = [].slice.call(pane.querySelectorAll('input[name=c]'));
    allBox.addEventListener('change', function () { boxes.forEach(function (b) { b.checked = allBox.checked; }); });
    pane.querySelector('#chForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var ids = boxes.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
      if (!allBox.checked && !ids.length) return WS.toast('Choose at least one channel, or All channels.', true);
      WS.api('PATCH', '/api/cowork/members', { userId: uid, channelIds: allBox.checked || ids.length === boxes.length ? null : ids }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.toast('Saved.'); WS.close(); WS.refresh().then(function () { members(); }); });
    });
  }
  function paintPrefs() {
    var box = document.getElementById('tPrefs');
    if (!box) return;
    if (!prefs) { box.innerHTML = '<div class="ws-skel h-24"></div>'; return; }
    box.innerHTML = '<h2 class="ws-h2">How you are told</h2><label class="ws-check cursor-pointer"><input type="checkbox" data-pref="email"' + (prefs.email ? ' checked' : '') + ' class="accent-indigo-400" /><span>E-mail me when something needs me</span></label>' +
      '<label class="ws-check cursor-pointer"><input type="checkbox" data-pref="telegram"' + (prefs.telegram ? ' checked' : '') + (prefs.telegramLinked ? '' : ' disabled') + ' class="accent-indigo-400" /><span>Telegram message' + (prefs.telegramLinked ? '' : ' <span class="text-white/40">(link the Telegram bot in Analytics first)</span>') + '</span></label>';
  }
  function loadProcess(days) {
    WS.api('GET', '/api/cowork/process?days=' + days).then(function (r) {
      var box = document.getElementById('tProc'); if (!box) return;
      if (!r.ok) { box.innerHTML = '<h2 class="ws-h2">How approval is going</h2><p class="text-sm text-white/45">' + esc(r.error || 'Not available.') + '</p>'; return; }
      var x = r.data.stats, q = x.rounds, seg = [7, 30, 90].map(function (d) { return '<button type="button" data-proc="' + d + '" aria-pressed="' + (d === days) + '">' + d + 'd</button>'; }).join('');
      var max = Math.max.apply(null, x.load.map(function (d) { return d.count; }).concat([1]));
      box.innerHTML = '<div class="mb-3 flex items-center justify-between"><h2 class="ws-h2 !mb-0">How approval is going</h2><span class="ws-seg">' + seg + '</span></div><ul class="space-y-1.5 text-sm text-white/65"><li>Trips to review: <b class="text-white">' + q.total + '</b>' + (q.returnShare === null ? ' <span class="text-white/35">(too few for a share)</span>' : ' · returned <b class="text-white">' + q.returnShare + '%</b>') + '</li>' +
        x.steps.map(function (s) { return '<li>' + esc(s.label) + ': ' + (s.medianHours === null ? '<span class="text-white/35">too few cases</span>' : '<b class="text-white">' + s.medianHours + ' h</b> <span class="text-white/35">typical</span>') + '</li>'; }).join('') +
        '<li>' + (x.bottleneck ? 'Slowest step: <b class="text-white">' + esc(x.bottleneck.label) + '</b>' : '<span class="text-white/35">No single step stands out yet.</span>') + '</li><li>In review now: ' + x.waiting.total + (x.waiting.total ? ' · oldest ' + x.waiting.oldestHours + ' h' : '') + '</li></ul>' +
        '<p class="ws-h2 mt-4">Next 14 days · ' + x.gaps + ' empty</p><div class="flex h-10 items-end gap-1">' + x.load.map(function (d) { return '<i title="' + esc(d.date) + ': ' + d.count + '" style="display:block;flex:1;border-radius:4px;background:' + (d.count ? '#818cf8' : 'rgba(255,255,255,.1)') + ';height:' + (6 + Math.round(d.count / max * 34)) + 'px"></i>'; }).join('') + '</div>' +
        '<p class="mt-2 text-[11px] text-white/35">Typical (median) values from the journal; under 3 cases no number is shown.</p>';
      box.onclick = function (e) { var t = e.target.closest ? e.target.closest('[data-proc]') : null; if (t) loadProcess(Number(t.getAttribute('data-proc'))); };
    });
  }
  function loadReport(days) {
    WS.api('GET', '/api/cowork/report?days=' + days).then(function (r) {
      var box = document.getElementById('tRep'); if (!box) return;
      if (!r.ok) { box.innerHTML = ''; return; }
      var x = r.data.report, t = x.totals, seg = [7, 30].map(function (d) { return '<button type="button" data-rep="' + d + '" aria-pressed="' + (d === days) + '">' + d + 'd</button>'; }).join('');
      box.innerHTML = '<div class="mb-3 flex items-center justify-between"><h2 class="ws-h2 !mb-0">Team report</h2><span class="ws-seg">' + seg + '</span></div><div class="ws-grid c4 !gap-2">' + [['Proposed', t.created], ['Approved', t.approved + t.client_approved], ['Returned', t.returned + t.client_returned], ['Scheduled', t.scheduled]].map(function (a) { return '<div class="ws-card ws-stat !p-3"><b class="!text-2xl">' + a[1] + '</b><span>' + a[0] + '</span></div>'; }).join('') + '</div>' +
        '<p class="mt-3 text-sm text-white/60">' + (x.reviewHours === null ? 'No decisions yet.' : 'Average time to a decision: <b class="text-white">' + x.reviewHours + ' h</b>') + '</p>' + (x.byMember.length ? '<p class="mt-1 text-xs text-white/45">Most active: ' + x.byMember.slice(0, 3).map(function (m) { return esc((m.email || 'someone').split('@')[0]) + ' (' + m.actions + ')'; }).join(', ') + '</p>' : '') +
        '<button class="btn btn-ghost btn-sm mt-3" data-send="' + days + '">Send it to me</button><p class="mt-1 text-[11px] text-white/35">It also arrives on Monday morning when the week was not quiet.</p>';
      box.onclick = function (e) {
        var t2 = e.target.closest ? e.target.closest('[data-rep],[data-send]') : null; if (!t2) return;
        if (t2.hasAttribute('data-rep')) return loadReport(Number(t2.getAttribute('data-rep')));
        WS.api('POST', '/api/cowork/report', { days: Number(t2.getAttribute('data-send')) }).then(function (s) { if (!s.ok) return WS.toast(s.error || 'Could not send.', true); var ok = s.data.sent.email || s.data.sent.telegram; WS.toast(ok ? 'Sent.' : 'Nothing was sent: switch on e-mail or link Telegram first.', !ok); });
      };
    });
  }
  WS.register({ id: 'team', label: 'Team', icon: 'team', order: 90, render: render, update: function () { if (view && !document.getElementById('ws-pane')) { members(); invites(); } } });
})();
