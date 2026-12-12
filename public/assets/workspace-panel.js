(function () {
  'use strict';
  // The way into the Workspace from the posting dashboard: the big card next to Studio and Analytics (the small panel under Channels is gone). The workspace itself is on workspace.vaneapp.dev.
  if (!window.Vane) return;
  var host = /^(post|studio|analytics|workspace|feed)\.vaneapp\.dev$/i.test(location.hostname) || /^vaneapp\.dev$/i.test(location.hostname);
  var WS = host ? 'https://workspace.vaneapp.dev/' : '/workspace';
  var m = /^#team\/([0-9a-f]{64})$/.exec(location.hash);   // an invite link from before the workspace had its own address
  if (m) { location.replace(WS + '#join/' + m[1]); return; }
  // The big cards next to Studio and Analytics: only for accounts that have the thing (a workspace or the right to make one; a Creator pass).
  var hoWs = document.getElementById('hoWs'), hoCr = document.getElementById('hoCr');
  if (hoWs) hoWs.setAttribute('href', WS);
  if (hoCr) {
    hoCr.setAttribute('href', Vane.productUrl('creator'));
    Vane.api('GET', '/api/creator', undefined, { noRedirect: true }).then(function (r) { if (r.ok) hoCr.hidden = false; });
  }
  Vane.api('GET', '/api/cowork/workspace', undefined, { noRedirect: true }).then(function (r) {
    if (!r.ok) return;
    var d = r.data;
    if (hoWs && (d.workspace || d.canCreate)) { hoWs.hidden = false; var nm = document.getElementById('hoWsName'); if (nm && d.solo) nm.textContent = 'Vane Pro Lab'; }
  });
})();
