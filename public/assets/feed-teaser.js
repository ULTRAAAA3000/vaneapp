/* The feed teaser on the home page: the newest few posts from GET /api/feed (no handle = every author), drawn into the
   cards of #feedTeaserTpl. The markup ships with static example posts so the section is never empty (for a crawler, or
   if the call fails); a successful fetch with real posts replaces them. The "Open the feed" button always works. */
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
      var cards = d.posts.slice(0, 3).map(card);
      list.querySelectorAll('[data-example]').forEach(function (li) { li.remove(); });
      cards.forEach(function (li) { list.appendChild(li); });
    })
    .catch(function () { /* keep the example posts shown */ });
})();
