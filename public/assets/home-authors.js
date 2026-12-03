/* "Recommended authors" on the home page, after the plans: the first few from GET /api/authors?filter=recommended, drawn into the
   cards of #recAuthorTpl. No authors yet, or the call failing, leaves the list hidden; the link to /authors under the title stays. */
(function () {
  'use strict';
  var box = document.getElementById('recAuthorsBox');
  var list = document.getElementById('recAuthors');
  var tpl = document.getElementById('recAuthorTpl');
  if (!box || !list || !tpl || !tpl.content) return;
  var OK = '<svg viewBox="0 0 24 24" width="14" height="14" role="img" aria-label="Verified by Vane"><title>Verified by Vane</title><path fill="currentColor" d="M12 1.8l2.6 1.9 3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 22.2l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8 12.2l2.6 2.6L16.2 9"/></svg>';

  function card(a) {
    var li = tpl.content.firstElementChild.cloneNode(true);
    var part = function (r) { return li.querySelector('[data-r="' + r + '"]'); };
    part('link').href = '/@' + encodeURIComponent(a.handle);
    part('link').setAttribute('aria-label', a.name || '@' + a.handle);
    if (a.avatarUrl) {
      var img = document.createElement('img');
      img.src = a.avatarUrl; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
      img.className = 'h-full w-full object-cover';
      part('av').appendChild(img);
    } else {
      part('av').textContent = (a.name || a.handle).slice(0, 1).toUpperCase();
    }
    part('name').textContent = a.name || '@' + a.handle;
    if (a.verified) { part('ok').innerHTML = OK; part('ok').hidden = false; }
    part('handle').textContent = '@' + a.handle;
    if (a.bio) part('bio').textContent = a.bio; else part('bio').remove();
    return li;
  }

  fetch('/api/authors?filter=recommended', { credentials: 'same-origin' })
    .then(function (r) { return r.json().catch(function () { return null; }); })
    .then(function (d) {
      if (!d || !d.ok || !d.authors || !d.authors.length) return;
      d.authors.slice(0, 4).forEach(function (a) { list.appendChild(card(a)); });
      box.hidden = false;
    })
    .catch(function () { /* the link to the Authors page still works */ });
})();
