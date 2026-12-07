/**
 * Vane Feed (feed.vaneapp.dev): the newest public posts of every live profile, one stream, newest first.
 * Data: GET /api/feed (limit, before). Likes: POST /api/profile/like. Both already used by the profile page's own feed.
 * Hashtags (documentation/HASHTAGS.md): #tags in a post are links; /tag/<tag> is this same page showing only the posts with that tag
 * (GET /api/feed?tag=); the home page has the trending tags (GET /api/tags/trending) and a search box with suggestions (GET /api/tags/search).
 */
(function () {
  'use strict';
  var list = document.getElementById('list');
  var more = document.getElementById('more');
  var sentinel = document.getElementById('sentinel');
  var authorsLink = document.querySelector('[data-authors-link]');
  if (authorsLink) authorsLink.href = Vane.siteHome().replace(/\/$/, '') + '/authors';

  var HEART = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.6 4.6 6.2 4.1c2-.3 3.9.7 5.8 3 1.9-2.3 3.8-3.3 5.8-3 3.6.5 5.3 4.3 3.8 7.7C19.5 16.4 12 21 12 21z"/></svg>';
  var DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  var next = null;
  var loading = false;
  var done = false;

  // ── which page this is: the whole feed, or one hashtag (/tag/<tag>, or ?tag= while developing without the feed host)
  var H = Vane.hashtags;
  function safeDecode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  var m = location.pathname.match(/^\/tag\/([^\/]+)\/?$/);
  var rawTag = m ? safeDecode(m[1]) : new URLSearchParams(location.search).get('tag');
  var TAG = rawTag === null ? null : (H.normalize(rawTag) || false);   // null = the feed, false = something that is not a hashtag

  function esc(s) { return Vane.esc(s); }

  function postEl(p) {
    var who = esc(p.name || ('@' + p.handle));
    var av = p.avatarUrl
      ? '<img class="av" src="' + esc(p.avatarUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
      : '<span class="av ph" aria-hidden="true">' + esc((p.name || p.handle).slice(0, 1).toUpperCase()) + '</span>';
    var when = new Date(p.sentAt * 1000);
    var profile = Vane.profileUrl(p.handle);
    var art = document.createElement('article');
    art.className = 'post';
    art.dataset.id = p.id;
    art.innerHTML = av +
      '<div class="pb"><div class="ph2">' +
        '<a class="who2" href="' + esc(profile) + '"><b>' + who + '</b> <small>@' + esc(p.handle) + '</small></a>' +
        '<a class="when" href="' + esc(profile) + '#p-' + esc(p.id) + '"><time datetime="' + when.toISOString() + '">' + DATE.format(when) + '</time></a>' +
      '</div><p class="txt"></p>' +
      (p.imageUrl ? '<img class="pic" src="' + esc(p.imageUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />' : '') +
      '<div class="bar"><button type="button" class="like' + (p.liked ? ' on' : '') + '" aria-pressed="' + (p.liked ? 'true' : 'false') + '" aria-label="' + (p.liked ? 'Remove your like' : 'Like') + '">' + HEART + '<span class="n">' + (p.likes > 0 ? p.likes : '') + '</span></button></div>' +
    '</div>';
    H.fill(art.querySelector('.txt'), p.content);   // text nodes and #tag links, never HTML: CSS white-space:pre-wrap keeps the line breaks
    return art;
  }

  function skeletons() { return Array.prototype.slice.call(list.querySelectorAll('.skel')); }

  async function load(first) {
    if (loading || done) return;
    loading = true;
    more.hidden = true;
    var q = '/api/feed?limit=20' + (TAG ? '&tag=' + encodeURIComponent(TAG) : '') + (next ? '&before=' + encodeURIComponent(next) : '');
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    loading = false;
    skeletons().forEach(function (s) { s.remove(); });
    if (TAG && r.status === 404) { list.innerHTML = '<p class="empty">' + Vane.esc(r.error || 'This hashtag is not available.') + '</p>'; done = true; return; }
    if (!r.ok || !r.data) {
      if (first) list.innerHTML = '<p class="empty">Could not load the feed. <a href="#" id="retry">Try again</a>.</p>';
      var retry = document.getElementById('retry');
      if (retry) retry.addEventListener('click', function (e) { e.preventDefault(); load(true); });
      return;
    }
    var posts = r.data.posts || [];
    next = r.data.next;
    if (TAG && r.data.tag) tagStats(r.data.tag);
    if (first && !posts.length && TAG) { list.innerHTML = '<p class="empty">No posts with #' + Vane.esc(TAG) + ' yet. Write one on your profile and it is the first.</p>'; done = true; return; }
    if (first && !posts.length) { list.innerHTML = '<p class="empty">No posts yet. Be the first — switch on your profile and post to it.</p>'; done = true; return; }
    posts.forEach(function (p) { list.appendChild(postEl(p)); });
    if (!next) {
      done = true;
      var end = document.createElement('p');
      end.className = 'end';
      end.textContent = "You're all caught up.";
      list.appendChild(end);
    } else {
      more.hidden = false;
    }
  }

  // ── the header of a tag page
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function tagStats(t) {
    document.getElementById('tagStats').textContent = t.posts ? plural(t.posts, 'post', 'posts') + ' by ' + plural(t.authors, 'author', 'authors') : 'No posts yet';
  }
  function tagHeader() {
    var back = document.querySelector('[data-site-home]');
    if (back) { back.removeAttribute('data-site-home'); back.href = Vane.productUrl('feed'); back.setAttribute('aria-label', 'Back to the feed'); }
    document.getElementById('tagbar').hidden = false;
    document.getElementById('tagName').textContent = TAG === false ? 'Not a hashtag' : '#' + TAG;
    if (TAG === false) document.getElementById('tagStats').textContent = 'A hashtag is # and then letters, digits or _ (at least one letter), up to 64 characters.';
    document.getElementById('title').textContent = TAG ? '#' + TAG : 'Hashtag';
    document.title = (TAG ? '#' + TAG : 'Hashtag') + ' — Vane Feed';
  }

  // ── trending (the home page only)
  var WHEN = { 24: 'Trending today', 168: 'Trending this week', 720: 'Trending this month' };
  async function trending() {
    var r = await Vane.api('GET', '/api/tags/trending?limit=8', undefined, { noRedirect: true });
    var tags = r.ok && r.data && r.data.tags ? r.data.tags : [];
    if (!tags.length) return;
    document.getElementById('trendTitle').textContent = WHEN[r.data.windowHours] || 'Trending';
    var box = document.getElementById('trendList');
    box.textContent = '';
    tags.forEach(function (t, i) {
      var a = document.createElement('a');
      a.href = H.url(t.tag);
      var n = document.createElement('span'); n.className = 'n'; n.textContent = String(i + 1);
      var w = document.createElement('span');
      var b = document.createElement('b'); b.textContent = '#' + t.tag;
      var sm = document.createElement('small'); sm.textContent = plural(t.posts, 'post', 'posts') + ' · ' + plural(t.authors, 'author', 'authors');
      w.appendChild(b); w.appendChild(sm); a.appendChild(n); a.appendChild(w); box.appendChild(a);
    });
    document.getElementById('trending').hidden = false;
  }

  // ── the search box: suggestions while typing, Enter goes to the tag
  var form = document.getElementById('tagSearch'), qin = document.getElementById('q'), sug = document.getElementById('sug');
  var found = [], cur = -1, seq = 0, timer = 0;
  function closeSug() { sug.hidden = true; qin.setAttribute('aria-expanded', 'false'); qin.removeAttribute('aria-activedescendant'); cur = -1; }
  function go(tag) { var t = H.normalize(tag); if (t) location.href = H.url(t); }
  function mark(i) {
    cur = i;
    Array.prototype.forEach.call(sug.children, function (li, k) { li.setAttribute('aria-selected', String(k === i)); if (k === i) qin.setAttribute('aria-activedescendant', li.id); });
  }
  function showSug(typed, list) {
    sug.textContent = '';
    found = list.map(function (t) { return { tag: t.tag, note: plural(t.posts, 'post', 'posts') }; });
    var norm = H.normalize(typed);
    if (norm && !found.some(function (f) { return f.tag === norm; })) found.unshift({ tag: norm, note: 'Go to this tag' });
    if (!found.length) { closeSug(); return; }
    found.forEach(function (f, i) {
      var li = document.createElement('li'); li.id = 'sug' + i; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', 'false');
      var b = document.createElement('b'); b.textContent = '#' + f.tag;
      var sm = document.createElement('small'); sm.textContent = f.note;
      li.appendChild(b); li.appendChild(sm);
      li.addEventListener('mousedown', function (e) { e.preventDefault(); go(f.tag); });
      sug.appendChild(li);
    });
    sug.hidden = false; qin.setAttribute('aria-expanded', 'true'); mark(-1);
  }
  qin.addEventListener('input', function () {
    clearTimeout(timer);
    var typed = qin.value.trim();
    if (!typed) { closeSug(); return; }
    var mine = ++seq;
    timer = setTimeout(async function () {
      var r = await Vane.api('GET', '/api/tags/search?q=' + encodeURIComponent(typed), undefined, { noRedirect: true });
      if (mine !== seq) return;   // a newer keystroke is already asking
      showSug(typed, r.ok && r.data && r.data.tags ? r.data.tags : []);
    }, 150);
  });
  qin.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeSug(); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !sug.hidden && found.length) {
      e.preventDefault();
      mark(e.key === 'ArrowDown' ? (cur + 1) % found.length : (cur <= 0 ? found.length - 1 : cur - 1));
    }
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (cur >= 0 && found[cur]) { go(found[cur].tag); return; }
    if (H.normalize(qin.value.trim())) go(qin.value.trim());
    else if (qin.value.trim()) { qin.setCustomValidity('Not a hashtag'); qin.reportValidity(); qin.setCustomValidity(''); }
  });
  document.addEventListener('click', function (e) { if (!form.contains(e.target)) closeSug(); });

  function login() { Vane.go(Vane.loginUrl()); }

  list.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.like');
    if (!b) return;
    var art = b.closest('.post');
    var id = art.dataset.id;
    var was = b.classList.contains('on');
    var want = !was;
    b.classList.toggle('on', want);
    b.classList.remove('pop'); if (want) { void b.offsetWidth; b.classList.add('pop'); }
    b.setAttribute('aria-pressed', want ? 'true' : 'false');
    b.setAttribute('aria-label', want ? 'Remove your like' : 'Like');
    var n = b.querySelector('.n');
    var count = Number(n.textContent || '0') + (want ? 1 : -1);
    n.textContent = count > 0 ? String(count) : '';
    b.disabled = true;
    Vane.api('POST', '/api/profile/like', { postId: id, liked: want }, { noRedirect: true }).then(function (r) {
      b.disabled = false;
      if (r.status === 401) { b.classList.toggle('on', was); n.textContent = count - (want ? 1 : -1) > 0 ? String(count - (want ? 1 : -1)) : ''; login(); return; }
      if (r.ok && r.data) {
        b.classList.toggle('on', r.data.liked);
        n.textContent = r.data.count > 0 ? r.data.count : '';
      }
    });
  });

  new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting) load(false);
  }, { rootMargin: '600px 0px' }).observe(sentinel);
  more.addEventListener('click', function () { load(false); });

  if (TAG !== null) tagHeader(); else trending();
  if (TAG === false) { list.innerHTML = ''; done = true; } else load(true);
})();
