(function () {
  'use strict';
  // A Cowork invitation for an account that already exists on Vane: shown at the top of the product the person is in, with Accept and Decline.
  // No link from an e-mail is needed. Accepting opens the workspace on its own address.
  if (!window.Vane || !Vane.api) return;
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var WS = /^(post|studio|analytics|workspace|feed)\.vaneapp\.dev$/i.test(location.hostname) ? 'https://workspace.vaneapp.dev/' : '/workspace';
  var ROLE = { editor: 'an editor (prepare posts and comment)', viewer: 'a viewer (read and comment)' };
  var style = document.createElement('style');
  style.textContent = '.ib{position:fixed;left:50%;top:12px;z-index:60;width:min(560px,calc(100vw - 24px));transform:translate(-50%,-140%);transition:transform .45s cubic-bezier(.2,.9,.25,1.1),opacity .3s;opacity:0}' +
    '.ib.on{transform:translate(-50%,0);opacity:1}.ib-card{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:12px 14px;border-radius:18px;background:rgba(24,24,30,.92);border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(14px);box-shadow:0 18px 50px rgba(0,0,0,.5)}' +
    '.ib-dot{width:9px;height:9px;border-radius:50%;background:#818cf8;box-shadow:0 0 0 0 rgba(129,140,248,.7);animation:ibp 2s infinite}@keyframes ibp{70%{box-shadow:0 0 0 10px rgba(129,140,248,0)}100%{box-shadow:0 0 0 0 rgba(129,140,248,0)}}' +
    '@media (prefers-reduced-motion:reduce){.ib,.ib-dot{transition:none;animation:none}}';
  document.head.appendChild(style);
  var box = document.createElement('div');
  box.className = 'ib'; box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Workspace invitation');
  document.body.appendChild(box);

  function show(inv) {
    box.innerHTML = '<div class="ib-card"><span class="ib-dot" aria-hidden="true"></span><p class="min-w-0 flex-1 text-sm text-white/85" style="min-width:200px"><b>' + esc(inv.invitedBy) + '</b> invited you to the Cowork workspace <b>' + esc(inv.workspaceName) + '</b> as ' + esc(ROLE[inv.role] || inv.role) + '.</p>' +
      '<span class="flex gap-2"><button type="button" class="btn btn-white btn-sm" data-a="accept">Accept</button><button type="button" class="btn btn-ghost btn-sm" data-a="decline">Not now</button></span></div>';
    requestAnimationFrame(function () { box.classList.add('on'); });
    box.onclick = function (e) {
      var t = e.target.closest ? e.target.closest('[data-a]') : null;
      if (!t) return;
      t.disabled = true;
      Vane.api('POST', '/api/cowork/inbox', { action: t.getAttribute('data-a'), inviteId: inv.id }, { noRedirect: true }).then(function (r) {
        if (!r.ok) { t.disabled = false; return Vane.toast('err', r.error || 'Could not do that.'); }
        if (t.getAttribute('data-a') === 'accept') { Vane.toast('ok', 'You joined the workspace.'); setTimeout(function () { location.href = WS; }, 500); }
        else box.classList.remove('on');
      });
    };
  }
  Vane.api('GET', '/api/cowork/inbox', undefined, { noRedirect: true }).then(function (r) {
    if (r.ok && r.data.invites && r.data.invites.length) show(r.data.invites[0]);
  });
})();
