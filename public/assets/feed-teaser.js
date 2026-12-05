/* The feed teaser on the home page: the newest few posts from GET /api/feed (no handle = every author), drawn into the
   cards of #feedTeaserTpl. No posts yet, or the call failing, leaves the box hidden; the "Open the feed" button still works. */
(function () {
  'use strict';
  var box = document.getElementById('feedTeaserBox');
  var list = document.getElementById('feedTeaser');
  var tpl = document.getElementById('feedTeaserTpl');
  if (!box || !list || !tpl || !tpl.content) return;

  function card(p) {
    var li = tpl.content.firstElementChild.cloneNode(true);
    var part = function (r) { return li.querySelector('[data-r="' + r + '"]'); };
    part('link').href = '/@' + encodeURIComponent(p.handle) + '#p-' + encodeURIComponent(p.id);
    part('link').setAttribute('aria-label', (p.name || '@' + p.handle) + ': ' + (p.content || 'a post'));
    if (p.avatarUrl) {
      var img = document.createElement('img');
      img.src = p.avatarUrl; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
      img.className = 'h-full w-full object-cover';
      part('av').appendChild(img);
    } else {
      part('av').textContent = (p.name || p.handle).slice(0, 1).toUpperCase();
    }
    part('name').textContent = p.name || ('@' + p.handle);
    part('handle').textContent = '@' + p.handle;
    part('text').textContent = p.content || (p.imageUrl ? 'Shared a photo' : '');
    return li;
  }

  fetch('/api/feed?limit=3', { credentials: 'same-origin' })
    .then(function (r) { return r.json().catch(function () { return null; }); })
    .then(function (d) {
      if (!d || !d.ok || !d.posts || !d.posts.length) return;
      d.posts.slice(0, 3).forEach(function (p) { list.appendChild(card(p)); });
      box.hidden = false;
    })
    .catch(function () { /* the "Open the feed" button still works */ });
})();
