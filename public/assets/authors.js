/* The Authors page: a public list of author profiles (GET /api/authors, functions/api/lib/authors.ts).
   Opens on "Recommended"; "New" and the topic chips are the other filters; the search box looks across everybody.
   The state is kept in the address (?f=…&q=…) so a link to a filter can be shared. Nothing here shows why an author is where they are,
   except the small star = in the promotion program. The "Author of the week" card (chosen by hand in the admin) shows above the search on the first page. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var S = { filter: 'recommended', q: '', page: 1, topics: [], busy: false, seq: 0 };
  var OK = '<svg class="au-ok" viewBox="0 0 24 24" width="16" height="16" role="img" aria-label="Verified by Vane"><title>Verified by Vane</title><path fill="currentColor" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.2l2.6 2.6L16.2 9"/></svg>';

  function card(a) {
    var av = a.avatarUrl
      ? '<img class="au-av" src="' + esc(a.avatarUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
      : '<span class="au-av au-ini" aria-hidden="true">' + esc((a.name || a.handle).slice(0, 1).toUpperCase()) + '</span>';
    var star = a.star
      ? '<span class="au-star" tabindex="0" role="img" aria-label="Joined the Vane promotion. Want in? See how."><span aria-hidden="true">★</span><span class="au-tip" role="tooltip">Joined the Vane promotion. Want in? <a href="/profile#promo">See how</a></span></span>'
      : '';
    return '<div class="au-card"><a class="au-link" href="/@' + esc(a.handle) + '" aria-label="' + esc(a.name) + '"></a>' + star + av +
      '<div><div class="au-name">' + esc(a.name) + (a.verified ? OK : '') + '</div>' +
      '<div class="au-handle">@' + esc(a.handle) + '</div>' +
      (a.bio ? '<p class="au-bio">' + esc(a.bio) + '</p>' : '') + '</div></div>';
  }

  function paintFilters() {
    var box = $('filters');
    var html = '<button type="button" class="chip" data-f="recommended">Recommended</button><button type="button" class="chip" data-f="new">New</button>' +
      S.topics.map(function (t) { return '<button type="button" class="chip" data-f="' + esc(t.id) + '">' + esc(t.label) + '</button>'; }).join('');
    if (box.getAttribute('data-sig') !== html) { box.innerHTML = html; box.setAttribute('data-sig', html); }
    var chips = box.querySelectorAll('button');
    for (var i = 0; i < chips.length; i++) chips[i].setAttribute('aria-pressed', String(!S.q && chips[i].dataset.f === S.filter));
  }

  function remember() {
    var p = new URLSearchParams();
    if (S.filter !== 'recommended') p.set('f', S.filter);
    if (S.q) p.set('q', S.q);
    history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p.toString() : ''));
  }

  function load(append) {
    var seq = ++S.seq;
    S.busy = true;
    if (!append) { S.page = 1; $('status').textContent = 'Loading…'; $('more').hidden = true; }
    var url = '/api/authors?filter=' + encodeURIComponent(S.filter) + '&page=' + S.page + (S.q ? '&q=' + encodeURIComponent(S.q) : '');
    fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok && d && d.ok, data: d }; }); })
      .catch(function () { return { ok: false, data: null }; })
      .then(function (r) {
        if (seq !== S.seq) return;   // a newer request took over
        S.busy = false;
        if (!r.ok) { $('status').textContent = (r.data && r.data.error) || 'Could not load the authors. Reload the page.'; return; }
        var d = r.data;
        S.topics = d.topics;
        if (!S.q) S.filter = d.filter;
        paintFilters();
        var html = d.authors.map(card).join('');
        if (append) $('grid').insertAdjacentHTML('beforeend', html); else $('grid').innerHTML = html;
        $('more').hidden = !d.hasMore;
        if (!append) { $('weekCard').innerHTML = d.week ? card(d.week) : ''; $('week').hidden = !d.week || !!S.q; }
        $('status').textContent = $('grid').children.length ? (S.q ? 'Search results' : '') : (S.q ? 'Nobody matches that name.' : 'No authors here yet.');
        remember();
      });
  }

  $('filters').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-f]');
    if (!b) return;
    S.filter = b.dataset.f; S.q = ''; $('q').value = '';
    paintFilters(); load(false);
  });
  var timer;
  $('q').addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { S.q = $('q').value.trim(); paintFilters(); load(false); }, 300);
  });
  $('more').addEventListener('click', function () { if (S.busy) return; S.page++; load(true); });

  var start = new URLSearchParams(location.search);
  S.filter = start.get('f') || 'recommended';
  S.q = (start.get('q') || '').trim().slice(0, 60);
  $('q').value = S.q;
  paintFilters();
  load(false);
})();
