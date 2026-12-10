(function () {
  'use strict';
  // The client's results page (Cowork). The secret is the part of the address after the #: it is never sent in the page request,
  // only in the body of the call below. No account, read-only.
  var body = document.getElementById('crBody'), intro = document.getElementById('crIntro'), head = document.getElementById('crHead');
  if (!body) return;
  var token = (location.hash || '').replace(/^#/, '');
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var NET = { telegram: 'Telegram', x: 'X', linkedin: 'LinkedIn', bluesky: 'Bluesky', mastodon: 'Mastodon', threads: 'Threads', discord: 'Discord', slack: 'Slack', facebook: 'Facebook', devto: 'DEV', instagram: 'Instagram' };
  var net = function (t) { return NET[t] || t; };
  var num = function (n) { return n === null ? 'n/a' : String(n); };
  var day = function (sec) { return new Date(sec * 1000).toLocaleDateString([], { dateStyle: 'medium' }); };
  var when = function (sec) { return new Date(sec * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };
  function bad(msg) { intro.textContent = ''; body.innerHTML = '<div class="glass-d rounded-2xl p-5 text-sm text-white/65">' + esc(msg) + '</div>'; }
  function card(title, inner) { return '<section class="glass-d rounded-2xl p-5"><h2 class="text-sm font-semibold">' + title + '</h2>' + inner + '</section>'; }
  function draw(r) {
    document.title = r.client.name + ' · Results report';
    head.innerHTML = (r.client.logoUrl ? '<img src="' + esc(r.client.logoUrl) + '" alt="" class="h-10 w-10 rounded-lg object-cover" />' : '') + '<h1 class="text-2xl font-semibold tracking-tight">' + esc(r.client.name) + '</h1>';
    intro.textContent = 'Last ' + r.days + ' days (from ' + day(r.since) + '). Updated ' + when(r.generatedAt) + '.';
    var out = [];
    out.push(card('Published', '<p class="mt-2 text-3xl font-semibold">' + r.published + '</p>' + (r.networks.length ? '<ul class="mt-3 space-y-1.5 text-xs text-white/65">' + r.networks.map(function (n) {
      return '<li><b class="text-white/85">' + esc(net(n.network)) + '</b>: ' + n.posts + ' posts' + (n.measured ? ' · views ' + num(n.views) + ' · reactions ' + n.reactions : ' · no results from this network') + '</li>';
    }).join('') + '</ul>' : '<p class="mt-2 text-xs text-white/45">Nothing was published in this period.</p>')));
    if (r.best.length) out.push(card('Best posts', '<ul class="mt-2 space-y-2">' + r.best.map(function (p) { return '<li class="rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/75">' + esc(p.text) + '<span class="mt-1 block text-white/40">' + esc(net(p.network)) + ' · ' + day(p.sentAt) + ' · views ' + num(p.views) + ' · reactions ' + p.reactions + '</span></li>'; }).join('') + '</ul>'));
    if (r.whatWorked && r.whatWorked.length) out.push(card('What worked', '<ul class="mt-2 space-y-2 text-xs text-white/70">' + r.whatWorked.map(function (w) { return '<li><b class="text-white/85">' + esc(w.title) + '.</b> ' + esc(w.claim) + ' <span class="text-white/40">Trust: ' + esc(w.trust) + '.</span></li>'; }).join('') + '</ul>'));
    if (r.comingUp.length) out.push(card('Coming up', '<ul class="mt-2 space-y-2">' + r.comingUp.map(function (p) { return '<li class="rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/75">' + esc(p.text) + '<span class="mt-1 block text-white/40">' + esc(when(p.at)) + ' · ' + esc(p.networks.split(', ').map(net).join(', ')) + '</span></li>'; }).join('') + '</ul>'));
    out.push('<p class="text-[11px] text-white/35">' + esc(r.note) + '</p>');
    body.innerHTML = out.join('');
  }
  if (!/^[0-9a-f]{64}$/.test(token)) return bad('This link is not complete. Open the whole link you were sent.');
  fetch('/api/cowork/client-report', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ token: token }) })
    .then(function (r) { return r.json().catch(function () { return { ok: false }; }).then(function (j) { j.status = r.status; return j; }); })
    .then(function (j) { if (j.ok) return draw(j.report); bad(j.status === 404 ? 'This link does not work or has expired. Ask the person who sent it for a new one.' : (j.error || 'Could not load.')); })
    .catch(function () { bad('Network error. Check your connection and try again.'); });
})();
