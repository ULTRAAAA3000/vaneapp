/* The Authors page: a public list of author profiles (GET /api/authors, functions/api/lib/authors.ts).
   Opens on "Recommended"; "New" and the topic chips are the other filters; the search box looks across everybody.
   The state is kept in the address (?f=…&q=…) so a link to a filter can be shared. Nothing here shows why an author is where they are,
   except the small star = in the promotion program. The "Author of the week" (chosen by hand in the admin) is the big card above the search on the first page.

   Look: every author gets a cover worked out from their @handle (two hues, always the same for the same person), so the grid has colour
   without loading any image beyond the avatars. The page glow takes the hue of the author of the week. Everything from the server is put in escaped. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var S = { filter: 'recommended', q: '', page: 1, topics: [], busy: false, seq: 0 };
  var BLOOM = 215;
  var OK = '<svg class="au-ok" viewBox="0 0 24 24" width="16" height="16" role="img" aria-label="Verified by Vane"><title>Verified by Vane</title><path fill="currentColor" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.2l2.6 2.6L16.2 9"/></svg>';
  var STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z"/></svg>';
  var ARROW = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

  /** The same handle always gives the same two hues: the cover of a card, the colour of an initial, the glow behind the week's author. */
  function hue(handle) {
    var h = 0;
    for (var i = 0; i < handle.length; i++) h = (h * 31 + handle.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  var tint = function (a) { var h = hue(a.handle); return '--h:' + h + ';--h2:' + ((h + 52) % 360); };

  function avatar(a) {
    return a.avatarUrl
      ? '<img class="au-av" src="' + esc(a.avatarUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
      : '<span class="au-av" aria-hidden="true">' + esc((a.name || a.handle).slice(0, 1).toUpperCase()) + '</span>';
  }

  function card(a, i, animate) {
    var star = a.star
      ? '<span class="au-star" tabindex="0" role="img" aria-label="Joined the Vane promotion. Want in? See how."><span aria-hidden="true">★</span><span class="au-tip" role="tooltip">Joined the Vane promotion. Want in? <a href="/profile#promo">See how</a></span></span>'
      : '';
    return '<article class="au-card' + (animate ? ' is-in' : '') + '" style="' + tint(a) + ';--i:' + i + '">' +
      '<a class="au-link" href="/@' + esc(a.handle) + '" aria-label="' + esc(a.name) + '"></a>' + star +
      '<div class="au-cover" aria-hidden="true"></div>' +
      '<div class="au-body">' + avatar(a) +
      '<div class="au-name">' + esc(a.name) + (a.verified ? OK : '') + '</div>' +
      '<div class="au-handle">@' + esc(a.handle) + '</div>' +
      (a.bio ? '<p class="au-bio">' + esc(a.bio) + '</p>' : '') + '</div></article>';
  }

  /** Author of the week: the big one. */
  function spot(a) {
    return '<div class="au-spot" style="' + tint(a) + '">' +
      '<a class="au-link" href="/@' + esc(a.handle) + '" aria-label="Author of the week: ' + esc(a.name) + '"></a>' +
      '<div class="au-cover" aria-hidden="true"></div>' +
      '<div class="au-spot-in">' + avatar(a) +
      '<span class="au-pill">' + STAR + 'Author of the week</span>' +
      '<div class="au-name">' + esc(a.name) + (a.verified ? OK : '') + '</div>' +
      '<div class="au-handle">@' + esc(a.handle) + '</div>' +
      (a.bio ? '<p class="au-bio">' + esc(a.bio) + '</p>' : '') +
      '<span class="au-cta">Open profile ' + ARROW + '</span></div></div>';
  }

  /** The shape of what is coming, so the page does not jump when the authors arrive. */
  function skeletons(n) {
    var one = '<div class="au-card au-skel" style="--h:220;--h2:260" aria-hidden="true"><div class="au-cover"></div><div class="au-body"><span class="au-av"></span><i class="w1"></i><i class="w2"></i><i class="w3"></i></div></div>';
    return new Array(n + 1).join(one);
  }

  function notice(title, text, label, act) {
    return '<div class="au-empty"><b>' + esc(title) + '</b><p>' + esc(text) + '</p>' +
      (label ? '<button type="button" class="btn btn-ghost btn-sm" data-act="' + act + '">' + esc(label) + '</button>' : '') + '</div>';
  }

  function setBloom(h) {
    if (h === BLOOM) return;
    BLOOM = h;
    document.documentElement.style.setProperty('--au-bloom', String(h));
  }

  function paintFilters() {
    var box = $('filters');
    var html = '<button type="button" class="chip" data-f="recommended">Recommended</button><button type="button" class="chip" data-f="new">New</button>' +
      S.topics.map(function (t) {
        return '<button type="button" class="chip" data-f="' + esc(t.id) + '">' + esc(t.label) + (typeof t.count === 'number' ? ' <small>' + t.count + '</small>' : '') + '</button>';
      }).join('');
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
    var grid = $('grid');
    if (append) { $('more').disabled = true; $('more').textContent = 'Loading…'; }
    else {
      S.page = 1; $('more').hidden = true;
      grid.setAttribute('aria-busy', 'true');
      // a list is already there: it fades while the next one loads; the card shapes only show the very first time
      if (grid.querySelector('.au-card:not(.au-skel)')) grid.classList.add('is-busy'); else grid.innerHTML = skeletons(8);
      $('status').textContent = 'Loading authors…';
    }
    var url = '/api/authors?filter=' + encodeURIComponent(S.filter) + '&page=' + S.page + (S.q ? '&q=' + encodeURIComponent(S.q) : '');
    fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok && d && d.ok, data: d }; }); })
      .catch(function () { return { ok: false, data: null }; })
      .then(function (r) {
        if (seq !== S.seq) return;   // a newer request took over
        S.busy = false;
        $('more').disabled = false; $('more').textContent = 'Show more';
        grid.setAttribute('aria-busy', 'false'); grid.classList.remove('is-busy');
        if (!r.ok) {
          if (!append) grid.innerHTML = notice('Could not load the authors', (r.data && r.data.error) || 'Check your connection and try again.', 'Try again', 'retry');
          $('status').textContent = 'Could not load the authors.';
          return;
        }
        var d = r.data;
        S.topics = d.topics;
        if (!S.q) S.filter = d.filter;
        paintFilters();
        var html = d.authors.map(function (a, i) { return card(a, i, true); }).join('');   // "Show more" rises in too, one after another
        if (append) grid.insertAdjacentHTML('beforeend', html); else grid.innerHTML = html;
        $('more').hidden = !d.hasMore;
        if (!append) {
          $('weekCard').innerHTML = d.week ? spot(d.week) : '';
          $('week').hidden = !d.week || !!S.q;
          setBloom(d.week && !S.q ? hue(d.week.handle) : 215);
        }
        var n = grid.querySelectorAll('.au-card').length;
        if (!n) {
          grid.innerHTML = S.q
            ? notice('Nobody matches “' + S.q + '”', 'Check the spelling, or try a shorter part of the name.', 'Clear the search', 'clear')
            : notice('No authors here yet', 'Authors appear when they switch on their public profile and connect a channel.', S.filter === 'recommended' ? '' : 'Show everyone', 'all');
        }
        $('status').textContent = n ? (S.q ? n + (n === 1 ? ' author found' : ' authors found') : n + (n === 1 ? ' author' : ' authors') + (d.hasMore ? ' shown, more available' : '')) : 'No authors found';
        remember();
      });
  }

  // ───────────────────────── wiring ─────────────────────────
  function search(text) {
    S.q = text.trim();
    $('searchBox').classList.toggle('has-text', !!$('q').value);
    paintFilters(); load(false);
  }
  function clear() { $('q').value = ''; S.q = ''; $('searchBox').classList.remove('has-text'); paintFilters(); load(false); }

  $('filters').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-f]');
    if (!b) return;
    S.filter = b.dataset.f; S.q = ''; $('q').value = ''; $('searchBox').classList.remove('has-text');
    paintFilters(); load(false);
  });
  $('grid').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]');
    if (!b) return;
    var act = b.getAttribute('data-act');
    if (act === 'retry') load(false);
    else if (act === 'clear') { clear(); $('q').focus(); }
    else if (act === 'all') { S.filter = 'recommended'; paintFilters(); load(false); }
  });
  var timer;
  $('q').addEventListener('input', function () {
    $('searchBox').classList.toggle('has-text', !!$('q').value);
    clearTimeout(timer);
    timer = setTimeout(function () { search($('q').value); }, 300);
  });
  $('q').addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('q').value) { e.preventDefault(); clear(); } });
  $('qClear').addEventListener('click', function () { clear(); $('q').focus(); });
  // "/" jumps to the search, like on most sites with a list worth searching
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    e.preventDefault(); $('q').focus();
  });
  $('more').addEventListener('click', function () { if (S.busy) return; S.page++; load(true); });

  // the toolbar gets its glass backing only once it is stuck to the top
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      var e = entries[0];
      $('bar').classList.toggle('is-stuck', !e.isIntersecting && e.boundingClientRect.top < 0);
    }).observe($('sentinel'));
  }

  var start = new URLSearchParams(location.search);
  S.filter = start.get('f') || 'recommended';
  S.q = (start.get('q') || '').trim().slice(0, 60);
  $('q').value = S.q;
  $('searchBox').classList.toggle('has-text', !!S.q);
  paintFilters();
  load(false);
})();
