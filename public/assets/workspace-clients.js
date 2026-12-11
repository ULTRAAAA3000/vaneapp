(function () {
  'use strict';
  // Clients (owner): who you post for, which channels are theirs, and a read-only report link they can open without an account.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var C = { clients: [], links: [], channels: [] };
  var chName = function (id) { var c = C.channels.filter(function (x) { return x.id === id; })[0]; return c ? c.name || c.type : 'channel'; };

  function load() { return WS.api('GET', '/api/cowork/clients').then(function (r) { if (r.ok) { C.clients = r.data.clients; C.links = r.data.links; C.channels = r.data.channels; } else if (view) view.innerHTML = WS.emptyState('clients', 'Clients are not ready', r.error || 'Please try again in a moment.'); return r; }); }
  function paint() {
    if (!$('cBody')) return;
    $('cBody').innerHTML = C.clients.length ? '<div class="grid gap-3 md:grid-cols-2">' + C.clients.map(function (c, k) {
      var ls = C.links.filter(function (l) { return l.clientId === c.id; });
      return '<div class="wp-card" style="animation-delay:' + Math.min(k * 40, 300) + 'ms"><div class="flex items-center gap-3">' + WS.avatar(c.name, 40) + '<div class="min-w-0 flex-1"><b class="block truncate">' + esc(c.name) + '</b><span class="text-xs text-white/45">' + c.channelIds.length + ' channel' + (c.channelIds.length === 1 ? '' : 's') + '</span></div><button class="btn btn-ghost btn-sm" data-edit="' + esc(c.id) + '">Edit</button></div>' +
        (c.channelIds.length ? '<div class="mt-3 flex flex-wrap gap-1.5">' + c.channelIds.map(function (id) { return '<span class="ws-chip">' + esc(chName(id)) + '</span>'; }).join('') + '</div>' : '') +
        '<div class="mt-4 flex flex-wrap items-center gap-2"><button class="btn btn-white btn-sm" data-link="' + esc(c.id) + '">New report link</button><button class="btn btn-ghost btn-sm" data-posts="' + esc(c.id) + '">Their posts</button></div>' +
        (ls.length ? '<div class="mt-3 grid gap-1.5">' + ls.map(function (l) { return '<div class="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-3 py-2 text-xs"><span class="text-white/60">Report · last ' + l.days + ' days · until ' + new Date(l.expiresAt * 1000).toLocaleDateString() + (l.lastUsedAt ? ' · opened ' + WS.ago(l.lastUsedAt) : ' · not opened') + '</span><button class="text-rose-300 hover:underline" data-revoke="' + esc(l.id) + '">Revoke</button></div>'; }).join('') + '</div>' : '') + '</div>';
    }).join('') + '</div>' : WS.emptyState('clients', 'No clients yet', 'Add a client, pick which channels are theirs, and send them a read-only report link. They do not need an account.', '<button class="btn btn-white btn-sm mt-4" data-add="1">Add a client</button>');
  }
  function shell() {
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Clients</h1><p class="ws-sub">Group channels by client, filter the post board by them, and share a report that needs no account.</p></div>' + (WS.S.frozen ? '' : '<button class="btn btn-white" data-add="1">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' Add client</button>') + '</div><div id="cBody"></div>'; paint();
  }
  function form(c) {
    var sel = c ? c.channelIds.slice() : [];
    var pane = WS.modal('<h3 class="text-lg font-semibold">' + (c ? 'Edit client' : 'New client') + '</h3><form id="clForm" class="ws-form" autocomplete="off"><label>Name<input id="clName" class="field w-full" maxlength="60" value="' + esc(c ? c.name : '') + '" autofocus /></label><label>Their channels' + (C.channels.length ? '' : ' <span class="text-white/35">(connect channels in Vane Post first)</span>') + '</label><div class="mt-1 grid gap-1.5">' + C.channels.map(function (ch) { return '<label class="!mt-0 flex cursor-pointer items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm text-white/80"><input type="checkbox" value="' + esc(ch.id) + '"' + (sel.indexOf(ch.id) !== -1 ? ' checked' : '') + ' /> ' + esc(ch.name || ch.type) + ' <span class="text-xs text-white/40">' + esc(ch.type) + '</span></label>'; }).join('') + '</div><div class="mt-5 flex flex-wrap justify-between gap-2"><span>' + (c ? '<button type="button" class="btn btn-ghost btn-sm" id="clDel">Delete</button>' : '') + '</span><span class="flex gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Save</button></span></div></form>');
    pane.querySelector('#clForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var ids = [].map.call(pane.querySelectorAll('input[type=checkbox]:checked'), function (x) { return x.value; }), body = { name: $('clName').value, channelIds: ids };
      if (c) body.id = c.id;
      WS.api(c ? 'PATCH' : 'POST', '/api/cowork/clients', body).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.close(); load().then(paint); });
    });
    var d = pane.querySelector('#clDel'); if (d) d.addEventListener('click', function () { WS.confirm('Delete ' + c.name + '?', 'Their report links stop working. Posts stay.', 'Delete').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/clients?id=' + encodeURIComponent(c.id)).then(function () { WS.close(); load().then(paint); }); }); });
  }
  function linkModal(c) {
    var pane = WS.modal('<h3 class="text-lg font-semibold">Report link for ' + esc(c.name) + '</h3><p class="mt-1 text-sm text-white/55">A read-only page with what was published, their best posts and what is coming. No account needed. You can revoke it any time.</p><form id="lkForm" class="ws-form"><div class="grid gap-3 sm:grid-cols-2"><label>Covers the last<select id="lkDays" class="field w-full"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option></select></label><label>Link works for<select id="lkValid" class="field w-full"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option></select></label></div><div id="lkOut" class="mt-4"></div><div class="mt-5 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Close</button><button class="btn btn-white btn-sm" type="submit">Create link</button></div></form>');
    pane.querySelector('#lkForm').addEventListener('submit', function (e) {
      e.preventDefault();
      WS.api('POST', '/api/cowork/clients', { action: 'report_link', clientId: c.id, days: Number($('lkDays').value), validDays: Number($('lkValid').value) }).then(function (r) {
        if (!r.ok) return WS.toast(r.error || 'Could not create.', true);
        $('lkOut').innerHTML = '<p class="text-xs text-white/50">Copy it now. For safety it is shown only once.</p><div class="mt-1 flex gap-2"><input class="field min-w-0 flex-1 text-xs" readonly value="' + esc(r.data.link) + '" id="lkUrl" /><button type="button" class="btn btn-white btn-sm" id="lkCopy">Copy</button></div>';
        $('lkCopy').addEventListener('click', function () { var i = $('lkUrl'); i.select(); try { navigator.clipboard.writeText(i.value).then(function () { WS.toast('Copied.'); }, function () { document.execCommand('copy'); WS.toast('Copied.'); }); } catch (x) { document.execCommand('copy'); WS.toast('Copied.'); } });
        load().then(paint);
      });
    });
  }
  function wire() {
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-add],[data-edit],[data-link],[data-posts],[data-revoke]') : null; if (!t) return;
      var cl = function (id) { return C.clients.filter(function (x) { return x.id === id; })[0]; };
      if (t.hasAttribute('data-add')) return form(null);
      if (t.hasAttribute('data-edit')) return form(cl(t.getAttribute('data-edit')));
      if (t.hasAttribute('data-link')) return linkModal(cl(t.getAttribute('data-link')));
      if (t.hasAttribute('data-posts')) return WS.go('posts');
      WS.api('DELETE', '/api/cowork/clients?linkId=' + encodeURIComponent(t.getAttribute('data-revoke'))).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not revoke.', true); WS.toast('Link revoked.'); load().then(paint); });
    });
  }
  WS.register({ id: 'clients', label: 'Clients', icon: 'clients', order: 32, roles: ['owner'], render: function (v) { view = v; shell(); wire(); load().then(paint); } });
})();
