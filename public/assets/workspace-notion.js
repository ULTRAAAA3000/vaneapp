(function () {
  'use strict';
  // Notion: the owner connects ONE Notion database (backend: functions/api/cowork/notion.ts). After that the people who write can bring its pages in
  // as drafts and send a post to it. The secret never comes back to any page; only the owner connects, changes or disconnects.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var N = { loaded: false, connected: false, canManage: false, title: '', lastImportAt: null, imported: 0, sent: {}, setup: '' };
  WS.notion = { on: false, sent: N.sent, send: sendPost };

  function load() {
    return WS.api('GET', '/api/cowork/notion').then(function (r) {
      if (!r.ok) return r;
      var d = r.data; N.loaded = true; N.connected = !!d.connected; N.canManage = !!d.canManage; N.title = d.databaseTitle || ''; N.lastImportAt = d.lastImportAt || null; N.imported = d.imported || 0; N.sent = d.sent || {}; N.setup = d.setup || '';
      WS.notion.on = N.connected; WS.notion.sent = N.sent;
      return r;
    });
  }
  function sendPost(itemId) {
    return WS.api('POST', '/api/cowork/notion', { action: 'send', itemId: itemId }).then(function (r) {
      if (!r.ok) { WS.toast(r.error || 'Could not send it to Notion.', true); return r; }
      N.sent[itemId] = r.data.url || ''; WS.toast('Sent to Notion.'); return r;
    });
  }
  var canWork = function () { return WS.can('edit') && !WS.S.frozen; };

  function paint() {
    if (!view || !$('nBody')) return;
    var own = WS.S.role === 'owner' && !WS.S.frozen, h = '';
    if (N.setup) h += '<div class="ws-banner mb-4"><b>Not set up yet.</b><span class="text-white/65">' + esc(N.setup) + '</span></div>';
    if (N.connected) {
      h += '<div class="wp-card max-w-2xl"><div class="flex flex-wrap items-center justify-between gap-3"><div><span class="ws-chip ok">Connected</span><h2 class="mt-2 text-lg font-semibold">' + esc(N.title) + '</h2>' +
        '<p class="mt-1 text-xs text-white/45">' + N.imported + ' page' + (N.imported === 1 ? '' : 's') + ' brought in · ' + Object.keys(N.sent).length + ' post' + (Object.keys(N.sent).length === 1 ? '' : 's') + ' sent' + (N.lastImportAt ? ' · last import ' + WS.ago(N.lastImportAt) : '') + '</p></div>' +
        (canWork() ? '<button class="btn btn-white btn-sm" data-n="import" id="nImport">Bring in new pages</button>' : '') + '</div>' +
        '<p class="mt-3 text-sm text-white/60">Pages from the database arrive here as drafts (the title and the text), written under your name, with no channel chosen. To put a post in Notion, open it in Posts and press “Send to Notion”.</p><div id="nOut"></div>' +
        (own ? '<div class="mt-4 flex flex-wrap gap-2"><button class="btn btn-ghost btn-sm" data-n="change">Change the database</button><button class="btn btn-ghost btn-sm" data-n="off">Disconnect</button></div>' : '') + '</div>';
    } else if (own) h += form();
    else h += '<div class="wp-card max-w-2xl"><h2 class="text-lg font-semibold">Notion is not connected</h2><p class="mt-2 text-sm text-white/60">' + (N.canManage ? '' : 'Only the owner of the workspace can connect Notion. ') + 'Once it is connected you can bring Notion pages in as drafts and send posts to a Notion database.</p></div>';
    $('nBody').innerHTML = h;
    var f = $('nForm');
    if (f) f.addEventListener('submit', function (e) {
      e.preventDefault(); var btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      WS.api('PUT', '/api/cowork/notion', { token: $('nToken').value, database: $('nDb').value }).then(function (r) {
        btn.disabled = false;
        if (!r.ok) return WS.toast(r.error || 'Could not connect.', true);
        $('nToken').value = ''; WS.toast('Notion is connected.'); load().then(paint);
      });
    });
  }
  function form() {
    return '<div class="wp-card max-w-2xl"><h2 class="text-lg font-semibold">Connect Notion</h2><p class="mt-1 text-sm text-white/55">Only you, the owner, can do this. Your team uses the connection but never sees the secret.</p>' +
      '<ol class="ws-steps mt-3 text-sm text-white/65"><li><span class="min-w-0">In Notion open <b>notion.so/my-integrations</b> → <b>New integration</b> (internal) and copy its secret.</span></li><li><span class="min-w-0">Open the database you want to use → <b>⋯ → Connections</b> → add that integration.</span></li><li><span class="min-w-0">Paste the secret and the link of the database below.</span></li></ol>' +
      '<form id="nForm" class="ws-form mt-3" autocomplete="off"><label>Integration secret<input id="nToken" class="field w-full" type="password" maxlength="200" placeholder="secret_… or ntn_…" autocomplete="off" /></label>' +
      '<label>Database link<input id="nDb" class="field w-full" maxlength="300" placeholder="https://www.notion.so/…" /></label><button class="btn btn-white btn-sm mt-3" type="submit">Connect</button></form></div>';
  }
  function wire() {
    view.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-n]') : null; if (!b) return; var a = b.getAttribute('data-n');
      if (a === 'change') { N.connected = false; return paint(); }
      if (a === 'off') return WS.confirm('Disconnect Notion?', 'The secret is deleted from Vane. Posts already brought in or sent stay where they are.', 'Disconnect').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/notion').then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not disconnect.', true); WS.toast('Disconnected.'); load().then(paint); }); });
      if (a === 'import') {
        b.disabled = true;
        WS.api('POST', '/api/cowork/notion', { action: 'import' }).then(function (r) {
          b.disabled = false;
          if (!r.ok) return WS.toast(r.error || 'Could not bring pages in.', true);
          var d = r.data; $('nOut') && ($('nOut').innerHTML = '<p class="mt-3 text-sm">' + (d.added ? '<b>' + d.added + '</b> new draft' + (d.added === 1 ? '' : 's') + ' in Posts.' : 'Nothing new in the database.') + (d.limit ? ' The workspace is full (200 posts): delete some first.' : d.more ? ' There are more: press again.' : '') + '</p>');
          WS.refresh(); load().then(function () { if (!$('nOut').innerHTML) paint(); });
        });
      }
    });
  }
  WS.register({ id: 'notion', label: 'Notion', icon: 'library', order: 36, roles: ['owner', 'manager', 'editor'], render: function (v) {
    view = v; v.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Notion</h1><p class="ws-sub">Bring pages from a Notion database in as drafts, and send posts to it.</p></div></div><div id="nBody"><div class="ws-skel h-40"></div></div>';
    wire(); load().then(paint);
  } });
  // the post drawer asks once whether Notion is on, to show its button
  // the post drawer needs to know whether Notion is on: ask once, as soon as the workspace is on the screen
  var tries = 0, wait = setInterval(function () { tries++; if (WS.S && WS.S.ready) { clearInterval(wait); if (WS.can('edit')) load(); } else if (tries > 60) clearInterval(wait); }, 500);
})();
