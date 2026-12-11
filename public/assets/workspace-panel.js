(function () {
  'use strict';
  // The small Workspace panel in the posting dashboard: what waits for you, and a way in. The workspace itself is on workspace.vaneapp.dev.
  var box = document.getElementById('wsPanel');
  if (!box || !window.Vane) return;
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var host = /^(post|studio|analytics|workspace|feed)\.vaneapp\.dev$/i.test(location.hostname) || /^vaneapp\.dev$/i.test(location.hostname);
  var WS = host ? 'https://workspace.vaneapp.dev/' : '/workspace';
  var m = /^#team\/([0-9a-f]{64})$/.exec(location.hash);   // an invite link from before the workspace had its own address
  if (m) { location.replace(WS + '#join/' + m[1]); return; }
  var style = document.createElement('style');
  style.textContent = '.wsp-card{position:relative;overflow:hidden;border-radius:1.5rem;padding:1.1rem 1.25rem;border:1px solid rgba(255,255,255,.1);background:linear-gradient(135deg,rgba(99,102,241,.16),rgba(255,255,255,.03) 55%);transition:transform .25s,border-color .25s}' +
    '.wsp-card:hover{transform:translateY(-2px);border-color:rgba(255,255,255,.22)}.wsp-stat{display:flex;flex-direction:column;min-width:78px}.wsp-stat b{font-size:1.5rem;line-height:1.1;font-weight:600}' +
    '@media (prefers-reduced-motion:reduce){.wsp-card{transition:none}}';
  document.head.appendChild(style);
  // The big cards next to Studio and Analytics: only for accounts that have the thing (a workspace or the right to make one; a Creator pass).
  var hoWs = document.getElementById('hoWs'), hoCr = document.getElementById('hoCr');
  if (hoWs) hoWs.setAttribute('href', WS);
  if (hoCr) {
    hoCr.setAttribute('href', host ? 'https://vaneapp.dev/creator' : '/creator');
    Vane.api('GET', '/api/creator', undefined, { noRedirect: true }).then(function (r) { if (r.ok) hoCr.hidden = false; });
  }
  Vane.api('GET', '/api/cowork/workspace', undefined, { noRedirect: true }).then(function (r) {
    if (!r.ok) return;
    var d = r.data;
    if (hoWs && (d.workspace || d.canCreate)) { hoWs.hidden = false; var nm = document.getElementById('hoWsName'); if (nm && d.solo) nm.textContent = 'Vane Pro Lab'; }
    if (!d.workspace) {
      if (!d.canCreate) return;
      box.hidden = false;
      box.innerHTML = '<div class="wsp-card flex flex-wrap items-center justify-between gap-3"><div><p class="text-sm font-semibold">Your Cowork workspace</p><p class="mt-0.5 text-xs text-white/55">Ideas, a post board, approvals and clients for your team. Create it in a minute.</p></div><a class="btn btn-white btn-sm" href="' + WS + '">Set it up</a></div>';
      return;
    }
    Vane.api('GET', '/api/cowork/items', undefined, { noRedirect: true }).then(function (it) {
      var items = it.ok ? it.data.items : [];
      var n = function (st) { return items.filter(function (x) { return x.status === st; }).length; };
      var owner = d.role === 'owner';
      box.hidden = false;
      box.innerHTML = '<div class="wsp-card"><div class="flex flex-wrap items-center justify-between gap-3"><div class="min-w-0"><p class="truncate text-sm font-semibold">' + esc(d.workspace.name) + '</p><p class="mt-0.5 text-xs text-white/50">Workspace · you are ' + (owner ? 'the owner' : 'an ' + (d.role === 'editor' ? 'editor' : 'viewer')) + (d.frozen ? ' · paused' : '') + '</p></div><a class="btn btn-white btn-sm" href="' + WS + '">Open Workspace</a></div>' +
        '<div class="mt-3 flex flex-wrap gap-x-6 gap-y-2"><span class="wsp-stat"><b>' + n('review') + '</b><span class="text-xs text-white/45">in review</span></span><span class="wsp-stat"><b>' + n('approved') + '</b><span class="text-xs text-white/45">ready to schedule</span></span><span class="wsp-stat"><b>' + (n('draft') + n('returned')) + '</b><span class="text-xs text-white/45">drafts</span></span><span class="wsp-stat"><b>' + d.members.length + '</b><span class="text-xs text-white/45">people</span></span></div></div>';
    });
  });
})();
