/**
 * The Feed card on the dashboard (#feedCard in app.html): fills in a "New" badge, a rotating one-line preview of the latest posts,
 * and how many went out today / this month.
 *
 * Data: GET /api/feed/counts once, GET /api/feed?limit=5 every 45s while the page is in front. The first run on a browser seeds a
 * cursor instead of badging a backlog of posts that were already there before this shipped.
 */
(function () {
  'use strict';
  if (!window.Vane) return;
  var card = document.getElementById('feedCard');
  if (!card) return;
  var KEY = 'vane_feed_seen';
  var badge = document.getElementById('feedBadge');
  var ticker = document.getElementById('feedTicker');
  var today = document.getElementById('feedCountToday');
  var month = document.getElementById('feedCountMonth');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var items = [], spin = 0, rotateTimer = null, latest = 0;

  function rotate() {
    if (!items.length) return;
    ticker.textContent = items[spin % items.length];
    spin++;
  }

  async function loadCounts() {
    var r = await Vane.api('GET', '/api/feed/counts', undefined, { noRedirect: true });
    if (r.ok) { today.textContent = r.data.today || 0; month.textContent = r.data.month || 0; }
  }

  async function loadPosts() {
    var r = await Vane.api('GET', '/api/feed?limit=5', undefined, { noRedirect: true });
    if (!r.ok) return;
    var posts = r.data.posts || [];
    items = posts.map(function (p) { return (p.name || p.handle) + ': ' + (p.content || '').replace(/\s+/g, ' ').trim().slice(0, 80); });
    if (!ticker.textContent) rotate();
    if (!reduced && !rotateTimer) rotateTimer = setInterval(rotate, 4200);
    latest = posts[0] ? posts[0].sentAt : latest;

    var stored = localStorage.getItem(KEY);
    if (stored === null) { if (latest) localStorage.setItem(KEY, String(latest)); return; }
    var last = Number(stored) || 0;
    var fresh = posts.filter(function (p) { return p.sentAt > last; }).length;
    badge.hidden = !fresh;
    badge.textContent = fresh > 9 ? '9+ new' : fresh ? fresh + ' new' : '';
  }

  card.addEventListener('click', function () {
    if (latest) localStorage.setItem(KEY, String(latest));
    badge.hidden = true;
  });

  loadCounts();
  loadPosts();
  setInterval(loadPosts, 45000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) loadPosts(); });
})();
