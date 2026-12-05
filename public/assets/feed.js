/**
 * Vane Feed (feed.vaneapp.dev): the newest public posts of every live profile, one stream, newest first.
 * Data: GET /api/feed (limit, before). Likes: POST /api/profile/like. Both already used by the profile page's own feed.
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
    art.querySelector('.txt').textContent = p.content;   // plain text: CSS white-space:pre-wrap keeps line breaks, no HTML to sanitize
    return art;
  }

  function skeletons() { return Array.prototype.slice.call(list.querySelectorAll('.skel')); }

  async function load(first) {
    if (loading || done) return;
    loading = true;
    more.hidden = true;
    var q = '/api/feed?limit=20' + (next ? '&before=' + encodeURIComponent(next) : '');
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    loading = false;
    skeletons().forEach(function (s) { s.remove(); });
    if (!r.ok || !r.data) {
      if (first) list.innerHTML = '<p class="empty">Could not load the feed. <a href="#" id="retry">Try again</a>.</p>';
      var retry = document.getElementById('retry');
      if (retry) retry.addEventListener('click', function (e) { e.preventDefault(); load(true); });
      return;
    }
    var posts = r.data.posts || [];
    next = r.data.next;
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

  load(true);
})();
