/* The page /report?h=handle, linked from every public profile: anybody can report a profile (POST /api/report, functions/api/report.ts).
   The human check (Turnstile) appears when the server has it switched on; a hidden field catches bots. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var handle = (new URLSearchParams(location.search).get('h') || '').trim().toLowerCase();
  var ts = { id: null, token: '' };
  var show = function (id) { ['viewForm', 'viewDone', 'viewBad'].forEach(function (v) { $(v).classList.toggle('hidden', v !== id); }); };
  function showError(text) { $('rErr').textContent = text; $('rErr').classList.remove('hidden'); }
  function hideError() { $('rErr').classList.add('hidden'); }

  if (!/^[a-z0-9_-]{3,30}$/.test(handle)) { show('viewBad'); return; }
  $('who').textContent = 'You are reporting @' + handle + '.';
  show('viewForm');

  fetch('/api/auth/config', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (c) {
    if (!c || !c.turnstileSiteKey) return;
    $('rTs').classList.remove('hidden');
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = function () {
      try {
        ts.id = window.turnstile.render('#rTs', { sitekey: c.turnstileSiteKey, theme: 'dark', size: 'flexible',
          callback: function (t) { ts.token = t; hideError(); }, 'expired-callback': function () { ts.token = ''; }, 'error-callback': function () { ts.token = ''; } });
      } catch (e) { showError('Could not start the human check. Reload the page and try again.'); }
    };
    document.head.appendChild(s);
  }).catch(function () { /* no human check available: the server decides */ });

  $('reportForm').addEventListener('submit', function (e) {
    e.preventDefault();
    hideError();
    if (!$('rReason').value) return showError('Choose what is wrong with the profile.');
    var btn = $('rSend');
    btn.disabled = true; btn.textContent = 'Sending…';
    fetch('/api/report', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: handle, reason: $('rReason').value, details: $('rDetails').value, website: $('rWebsite').value, turnstileToken: ts.token })
    }).then(function (r) { return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok && d && d.ok, error: d && d.error, status: r.status }; }); })
      .catch(function () { return { ok: false, error: 'Network error. Check your connection and try again.' }; })
      .then(function (r) {
        btn.disabled = false; btn.textContent = 'Send report';
        if (ts.id !== null && window.turnstile) { ts.token = ''; window.turnstile.reset(ts.id); }
        if (!r.ok) return showError(r.error || 'Could not send the report (' + r.status + ').');
        show('viewDone');
      });
  });
})();
