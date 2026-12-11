/**
 * Vane Feed (feed.vaneapp.dev): the newest public posts of every live profile, one stream, newest first.
 *
 * Opening a post (a click on its card, or on its reply button):
 *   - wide screen: the post opens in a pane on the RIGHT and the feed stays on the left, so you read the replies and keep scrolling the feed;
 *   - phone: the post is a page that slides in (swipe from the left edge or the browser's Back closes it) with the replies below it
 *     and the composer pinned at the bottom.
 * The open post is in the address (#post-<id>), so it can be shared, reloaded and closed with Back.
 *
 * Data: GET /api/feed (limit, before), GET /api/feed/post?id=, GET/POST /api/profile/comments (a reply sends parentId, the replies of one
 * comment are GET …&parentId=), DELETE /api/profile/comments/:id, POST /api/feed/report-comment (the flag on a comment), POST /api/profile/like and /api/profile/repost.
 * The flag on a post opens a small dialog and sends POST /api/feed/report. Your own post has a bin instead: DELETE /api/feed/post.
 * Keys: J / K next and previous post, L like, C reply, Esc close. Counters roll, hearts spark, reposts spin; prefers-reduced-motion switches it all off.
 * Hashtags (documentation/HASHTAGS.md): #tags in a post are links; /tag/<tag> is this same page showing only the posts with that tag
 * (GET /api/feed?tag=); the home page has the trending tags (GET /api/tags/trending).
 * Authors: /author/<handle> is this same page showing one author's posts (GET /api/feed?handle=, which also sends the author's name, bio and avatar).
 * The search box finds authors and hashtags together (GET /api/feed/search?q=): "@anna" authors only, "#vane" hashtags only; Enter opens the best match,
 * and "/" focuses the box from anywhere.
 * A guest who tries to like, repost, reply or report is not thrown at the sign-in page: a small sheet in the style of the feed says what
 * an account is for and offers "Create account" and "Log in" (askLogin). The feed learns once at the start whether anybody is signed in
 * (GET /api/auth/me), so a guest never sees a heart flash on and off first; a 401 from any action ends in the same sheet.
 * Activity toasts: a signed-in author who has the feed open hears about new follows, likes, comments and reposts of their posts (a small
 * note at the bottom, a click opens the post or the new follower). GET /api/activity/new every 45 s while the tab is in view; the first
 * answer only sets the starting point, so opening the feed never brings up old news. Visits are not toasts (they stay in Activity).
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var list = $('list'), more = $('more'), sentinel = $('sentinel');
  var shell = $('shell'), col = $('col'), detail = $('detail'), dBody = $('dBody'), dScroll = $('dScroll'), dComp = $('dComp'), toTop = $('toTop');
  var html = document.documentElement;
  var authorsLink = document.querySelector('[data-authors-link]');
  if (authorsLink) authorsLink.href = Vane.siteHome().replace(/\/$/, '') + '/authors';

  var REDUCED = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  var FINE = !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches);
  var WIDE = window.matchMedia ? matchMedia('(min-width: 1000px)') : { matches: true, addEventListener: function () {} };

  var DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  var DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
  var CLOCK = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  var esc = function (s) { return Vane.esc(s); };
  var toast = function (kind, msg) { if (Vane.toast) Vane.toast(kind, msg); };
  var ME = null;   // null = not known yet, then true (signed in) or false (a guest): the sheet for guests opens at once, before anything is sent
  var login = function (what) { ME = false; askLogin(what); };
  var ic = function (name) { return '<svg class="i" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; };

  var P = {};          // id -> the post as the server sent it (kept in step with every button that shows it)
  var ORDER = [];      // ids in the order of the feed, for J / K
  var next = null, loading = false, done = false;
  var GEN = 0;         // bumped when the tab changes, so an answer to the old tab is dropped
  var D = { id: null, token: 0, next: null, loading: false, pushed: false, opener: null };
  var mainComp = null;

  // ── which page this is: the whole feed, or one hashtag (/tag/<tag>, or ?tag= while developing without the feed host)
  var H = Vane.hashtags;
  function safeDecode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  var tagMatch = location.pathname.match(/^\/tag\/([^\/]+)\/?$/);
  var rawTag = tagMatch ? safeDecode(tagMatch[1]) : new URLSearchParams(location.search).get('tag');
  var TAG = rawTag === null ? null : (H.normalize(rawTag) || false);   // null = the feed, false = something that is not a hashtag
  var authorMatch = location.pathname.match(/^\/author\/([^\/]+)\/?$/);
  var rawAuthor = authorMatch ? safeDecode(authorMatch[1]) : new URLSearchParams(location.search).get('author');
  var HANDLE = /^[a-z0-9_-]{3,30}$/;
  var AUTHOR = TAG !== null || rawAuthor === null ? null : (HANDLE.test(rawAuthor.trim().toLowerCase()) ? rawAuthor.trim().toLowerCase() : false);   // null = not an author's page, false = not a handle
  var HOME = TAG === null && AUTHOR === null;   // the home feed: the only page with the All / Following tabs
  var TAB = HOME && new URLSearchParams(location.search).get('tab') === 'following' ? 'following' : 'all';
  var tabQuery = function () { return TAB === 'following' ? '&tab=following' : ''; };
  /** The address of an author's page: on the feed host in production, /feed?author= while developing locally. */
  function authorUrl(handle) {
    var feed = Vane.productUrl ? Vane.productUrl('feed') : '/feed';
    return /^https?:/.test(feed) ? feed.replace(/\/$/, '') + '/author/' + encodeURIComponent(handle) : feed + '?author=' + encodeURIComponent(handle);
  }

  function ago(ts) {
    var s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (s < 45) return 'now';
    if (s < 3600) return Math.round(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    if (s < 604800) return Math.floor(s / 86400) + 'd';
    var d = new Date(ts * 1000);
    return (d.getFullYear() === new Date().getFullYear() ? DAY : DATE).format(d);
  }

  // ───────────────────────── motion helpers ─────────────────────────
  /** A counter that rolls up when it grows and down when it shrinks. */
  function setCount(el, n) {
    if (!el) return;
    var text = n > 0 ? String(n) : '';
    var prev = el.textContent;
    if (prev === text) return;
    el.textContent = text;
    if (REDUCED) return;
    el.classList.remove('roll-up', 'roll-down');
    void el.offsetWidth;
    el.classList.add(Number(text || 0) >= Number(prev || 0) ? 'roll-up' : 'roll-down');
  }
  /** Replays a one-shot CSS animation class. */
  function play(el, cls) {
    if (REDUCED || !el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }
  /** A little burst of dots around a button's icon. */
  function sparks(btn) {
    var holder = btn && btn.querySelector('.ic');
    if (REDUCED || !holder) return;
    for (var i = 0; i < 8; i++) {
      var s = document.createElement('i');
      s.className = 'spark';
      s.style.setProperty('--a', (i * 45 + Math.random() * 14) + 'deg');
      s.style.setProperty('--d', (16 + Math.random() * 9) + 'px');
      holder.appendChild(s);
      setTimeout(function (el) { el.remove(); }, 720, s);
    }
  }

  // ───────────────────────── the buttons (a card and the open post share them) ─────────────────────────
  function actions(p) {
    return '<div class="bar">' +
      '<button type="button" class="act like' + (p.liked ? ' on' : '') + '" aria-pressed="' + (p.liked ? 'true' : 'false') + '" aria-label="' + (p.liked ? 'Remove your like' : 'Like') + '"><span class="ic">' + ic('heart') + '</span><span class="n">' + (p.likes > 0 ? p.likes : '') + '</span></button>' +
      '<button type="button" class="act cbtn" aria-label="Replies"><span class="ic">' + ic('comment') + '</span><span class="n">' + (p.comments > 0 ? p.comments : '') + '</span></button>' +
      '<button type="button" class="act repost' + (p.reposted ? ' on' : '') + '" aria-pressed="' + (p.reposted ? 'true' : 'false') + '" aria-label="' + (p.reposted ? 'Undo repost' : 'Repost') + '"><span class="ic">' + ic('repost') + '</span><span class="n">' + (p.reposts > 0 ? p.reposts : '') + '</span></button>' +
      '<span class="sp"></span>' +
      (p.mine ? '<button type="button" class="act del" aria-label="Delete this post" title="Delete"><span class="ic">' + ic('trash') + '</span></button>'
        : '<button type="button" class="act flag" aria-label="Report this post" title="Report"><span class="ic">' + ic('flag') + '</span></button>') +
      '<button type="button" class="act shr" aria-label="Copy link to this post"><span class="ic">' + ic('share') + '</span></button>' +
    '</div>';
  }

  /** Brings every button and number that shows post `id` in line with the store. `fx` plays the effect of what was just done. */
  function paint(id, fx) {
    var p = P[id];
    if (!p) return;
    var roots = document.querySelectorAll('[data-pid="' + id + '"]');
    for (var r = 0; r < roots.length; r++) {
      var root = roots[r];
      var like = root.querySelector('.like');
      if (like) {
        var likeWas = like.classList.contains('on');
        like.classList.toggle('on', !!p.liked);
        like.setAttribute('aria-pressed', p.liked ? 'true' : 'false');
        like.setAttribute('aria-label', p.liked ? 'Remove your like' : 'Like');
        setCount(like.querySelector('.n'), p.likes);
        if (fx === 'like' && p.liked && !likeWas) { play(like, 'pop'); sparks(like); }
      }
      var cb = root.querySelector('.cbtn');
      if (cb) setCount(cb.querySelector('.n'), p.comments);
      var rp = root.querySelector('.repost');
      if (rp) {
        var rpWas = rp.classList.contains('on');
        rp.classList.toggle('on', !!p.reposted);
        rp.setAttribute('aria-pressed', p.reposted ? 'true' : 'false');
        rp.setAttribute('aria-label', p.reposted ? 'Undo repost' : 'Repost');
        setCount(rp.querySelector('.n'), p.reposts);
        if (fx === 'repost' && p.reposted && !rpWas) play(rp, 'burst'); else if (!p.reposted) rp.classList.remove('burst');
      }
      var stats = root.querySelectorAll('[data-stat]');
      for (var s = 0; s < stats.length; s++) stats[s].textContent = String(p[stats[s].getAttribute('data-stat')] || 0);
    }
    // the reply counter in the heading of the open post
    if (D.id === id) { var h = dBody.querySelector('.chead [data-stat]'); if (h) h.textContent = String(p.comments || 0); }
  }

  function toggleLike(id) {
    var p = P[id];
    if (!p || p.busyLike) return;
    if (ME === false) { askLogin('like'); return; }
    var was = !!p.liked, want = !was;
    p.liked = want; p.likes = Math.max(0, (p.likes || 0) + (want ? 1 : -1)); p.busyLike = true;
    paint(id, 'like');
    Vane.api('POST', '/api/profile/like', { postId: id, liked: want }, { noRedirect: true }).then(function (r) {
      p.busyLike = false;
      if (r.status === 401) { p.liked = was; p.likes = Math.max(0, p.likes + (want ? -1 : 1)); paint(id); login('like'); return; }
      if (r.ok && r.data) { p.liked = r.data.liked; p.likes = r.data.count; }
      else { p.liked = was; p.likes = Math.max(0, p.likes + (want ? -1 : 1)); toast('err', (r.data && r.data.error) || 'Could not save the like.'); }
      paint(id);
    });
  }

  function toggleRepost(id) {
    var p = P[id];
    if (!p || p.busyRepost) return;
    if (ME === false) { askLogin('repost'); return; }
    var was = !!p.reposted, want = !was;
    p.reposted = want; p.reposts = Math.max(0, (p.reposts || 0) + (want ? 1 : -1)); p.busyRepost = true;
    paint(id, 'repost');
    Vane.api('POST', '/api/profile/repost', { postId: id, reposted: want }, { noRedirect: true }).then(function (r) {
      p.busyRepost = false;
      if (r.status === 401) { p.reposted = was; p.reposts = Math.max(0, p.reposts + (want ? -1 : 1)); paint(id); login('repost'); return; }
      if (r.ok && r.data) { p.reposted = r.data.reposted; p.reposts = r.data.count; }
      else { p.reposted = was; p.reposts = Math.max(0, p.reposts + (want ? -1 : 1)); toast('err', (r.data && r.data.error) || 'Could not save the repost.'); }
      paint(id);
    });
  }

  function postUrl(id) { return location.origin + location.pathname + '#post-' + id; }
  function sharePost(id) {
    var url = postUrl(id), p = P[id];
    if (navigator.share && !WIDE.matches) { navigator.share({ title: 'Vane', text: p ? p.content.slice(0, 90) : '', url: url }).catch(function () {}); return; }
    function copied() { toast('ok', 'Link copied'); }
    function fallback() {
      var t = document.createElement('textarea');
      t.value = url; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); copied(); } catch (e) { toast('err', 'Could not copy the link.'); }
      t.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(copied, fallback); else fallback();
  }

  // ───────────────────────── the sheet a guest gets (instead of the sign-in page) ─────────────────────────
  var ASK = {
    like:   { icon: 'heart',   tone: 'like',   title: 'Log in to like posts' },
    repost: { icon: 'repost',  tone: 'repost', title: 'Log in to repost' },
    reply:  { icon: 'comment', tone: 'acc',    title: 'Log in to reply' },
    report: { icon: 'flag',    tone: 'acc',    title: 'Log in to report a post' },
    reportu: { icon: 'flag',    tone: 'acc',    title: 'Log in to report a person' },
    reportc: { icon: 'flag',   tone: 'acc',    title: 'Log in to report a comment' },
    follow: { icon: 'user',    tone: 'acc',    title: 'Log in to follow authors' },
    block: { icon: 'user',     tone: 'acc',    title: 'Log in to block people' },
    act:    { icon: 'user',    tone: 'acc',    title: 'Log in to join in' }
  };
  function askLogin(what) {
    if (document.querySelector('.gdlg')) return;
    var a = ASK[what] || ASK.act;
    var base = Vane.loginUrl();
    var signup = base + (base.indexOf('?') < 0 ? '?' : '&') + 'mode=register';
    var dlg = document.createElement('dialog');
    dlg.className = 'gdlg';
    dlg.setAttribute('aria-label', a.title);
    dlg.innerHTML = '<div class="gin"><span class="gico ' + a.tone + '" aria-hidden="true">' + ic(a.icon) + '</span>' +
      '<h3>' + esc(a.title) + '</h3>' +
      '<p>Create a free account or log in to like, repost and reply in the feed.</p>' +
      '<a class="gbtn pri" href="' + esc(signup) + '">Create account</a>' +
      '<a class="gbtn sec" href="' + esc(base) + '">Log in</a>' +
      '<button type="button" class="gnot">Not now</button></div>';
    document.body.appendChild(dlg);
    var shut = function () {
      if (dlg.classList.contains('out')) return;
      dlg.classList.add('out');
      setTimeout(function () { if (dlg.open) dlg.close(); }, REDUCED ? 0 : 220);
    };
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); shut(); });   // Esc: the same soft exit as the button
    dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });          // the feed's own keys (J, K, L, Esc) stay out of the sheet
    dlg.addEventListener('click', function (e) {
      var go = e.target.closest ? e.target.closest('.gbtn') : null;
      if (go) { if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) { e.preventDefault(); Vane.go(go.getAttribute('href')); } return; }
      if (e.target === dlg || (e.target.closest && e.target.closest('.gnot'))) shut();   // the dimmed area around it, or "Not now"
    });
    dlg.showModal();
  }

  // ───────────────────────── reporting a post (POST /api/feed/report; the admin decides, lib/postmoderation.ts) ─────────────────────────
  var REASONS = [['spam', 'Spam or scam'], ['offensive', 'Insults or hate'], ['adult', 'Sexual content'], ['violence', 'Violence'], ['illegal', 'Illegal content'], ['other', 'Something else']];
  var USER_REASONS = [['spam', 'Spam or scam'], ['offensive', 'Insults or hate'], ['impersonation', 'Pretends to be someone else'], ['illegal', 'Illegal content'], ['other', 'Something else']];
  function reportPost(id) { reportThing('post', id); }
  /** What = 'post' (POST /api/feed/report) or 'comment' (POST /api/feed/report-comment, lib/commentmoderation.ts): the same questions, the same reasons. */
  function reportThing(what, id) {
    if (ME === false) { if (what === 'post') askLogin('report'); else if (what === 'user') askLogin('reportu'); else askLogin('reportc'); return; }
    var reasons = what === 'user' ? USER_REASONS : REASONS;
    var dlg = document.createElement('dialog');
    if (!dlg.showModal) return;
    dlg.className = 'rdlg';
    dlg.setAttribute('aria-label', 'Report this ' + what);
    dlg.innerHTML = '<form method="dialog"><h3>Report this ' + what + '</h3><p>Vane moderation will look at it. The author does not see who reported.</p>' +
      reasons.map(function (r) { return '<label><input type="radio" name="reason" value="' + r[0] + '" /> ' + r[1] + '</label>'; }).join('') +
      '<textarea name="details" maxlength="500" rows="3" placeholder="Details (optional)" aria-label="Details"></textarea>' +
      '<div class="rrow"><button type="button" class="rcancel">Cancel</button><button type="submit" class="rsend" disabled>Send report</button></div></form>';
    document.body.appendChild(dlg);
    var form = dlg.querySelector('form'), send = dlg.querySelector('.rsend');
    form.addEventListener('change', function () { send.disabled = !form.querySelector('input[name=reason]:checked'); });
    dlg.querySelector('.rcancel').addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });   // the feed's own keys (J, K, L, Esc) stay out of the dialog
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var picked = form.querySelector('input[name=reason]:checked');
      if (!picked) return;
      send.disabled = true;
      var body = { reason: picked.value, details: form.details.value.trim() };
      body[what === 'post' ? 'postId' : what === 'user' ? 'handle' : 'commentId'] = id;
      Vane.api('POST', what === 'post' ? '/api/feed/report' : what === 'user' ? '/api/feed/report-user' : '/api/feed/report-comment', body, { noRedirect: true }).then(function (r) {
        if (r.status === 401) { dlg.close(); login('report'); return; }
        if (!r.ok) { send.disabled = false; toast('err', (r.data && r.data.error) || 'Could not send the report.'); return; }
        dlg.close();
        toast('ok', 'Thank you. The report was sent.');
      });
    });
    dlg.showModal();
  }

  // the flag on an author's page: the report is written here (POST /api/feed/report-user); the link to the site's /report page stays as the way without scripts
  document.getElementById('aReport').addEventListener('click', function (e) { var h = this.getAttribute('data-handle'); if (!h) return; e.preventDefault(); reportThing('user', h); });

  // ───────────────────────── deleting your own post (DELETE /api/feed/post) ─────────────────────────
  function deletePost(id) {
    var dlg = document.createElement('dialog');
    if (!dlg.showModal) return;
    dlg.className = 'rdlg';
    dlg.setAttribute('aria-label', 'Delete this post');
    dlg.innerHTML = '<form method="dialog"><h3>Delete this post?</h3><p>It disappears from your page and the feed, with its likes, replies and reposts. Copies sent to other networks stay. This cannot be undone.</p>' +
      '<div class="rrow"><button type="button" class="rcancel">Cancel</button><button type="submit" class="rsend">Delete</button></div></form>';
    document.body.appendChild(dlg);
    var send = dlg.querySelector('.rsend');
    dlg.querySelector('.rcancel').addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });
    dlg.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      send.disabled = true;
      Vane.api('DELETE', '/api/feed/post?id=' + encodeURIComponent(id), undefined, { noRedirect: true }).then(function (r) {
        if (r.status === 401) { dlg.close(); login('act'); return; }
        if (!r.ok) { send.disabled = false; toast('err', (r.data && r.data.error) || 'Could not delete the post.'); return; }
        dlg.close();
        dropPost(id);
        toast('ok', 'Post deleted');
      });
    });
    dlg.showModal();
  }

  function dropPost(id) {
    if (D.id === id) closePost();
    var card = list.querySelector('.post[data-pid="' + id + '"]');
    if (card) card.remove();
    var i = ORDER.indexOf(id);
    if (i >= 0) ORDER.splice(i, 1);
    delete P[id];
  }

  // ───────────────────────── a card in the feed ─────────────────────────
  function avatar(p, cls) {
    return p.avatarUrl
      ? '<img class="' + cls + '" src="' + esc(p.avatarUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
      : '<span class="' + cls + ' ph" aria-hidden="true">' + esc((p.name || p.handle || '?').slice(0, 1).toUpperCase()) + '</span>';
  }
  // A photo or a video of a post: always in a frame of a fixed shape (see .picw in feed.html). The API sends the size when the library knows it
  // (a picture it recorded at upload), so the frame has its shape before the file arrives; otherwise the shape is taken from the file once it has loaded.
  var SHAPE = { photoMin: 0.8, videoMin: 0.5625, max: 1.91, minWidth: 240 };   // width / height: 4:5 tall .. 1.91:1 wide; a video may be as tall as 9:16
  function shapeOf(w, h, video) { return Math.min(SHAPE.max, Math.max(video ? SHAPE.videoMin : SHAPE.photoMin, w / h)); }
  function mediaOf(p) { return p.media && p.media.url ? p.media : (p.imageUrl ? { type: 'image', url: p.imageUrl, width: null, height: null } : null); }
  function mediaHtml(m) {
    if (!m) return '';
    var video = m.type === 'video', ar = m.width > 0 && m.height > 0 ? shapeOf(m.width, m.height, video) : 0;
    var inner = video
      ? '<video class="vid" src="' + esc(m.url) + '#t=0.1" preload="metadata" playsinline controls controlslist="nodownload"></video>'
      : '<span class="bd"></span><img class="pic" src="' + esc(m.url) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />';
    var style = ar ? '--ar:' + ar.toFixed(4) + (video ? '' : ';--mw:' + Math.max(SHAPE.minWidth, m.width) + 'px') : '';
    return '<div class="picw' + (video ? ' vidw' : '') + '"' + (ar ? ' style="' + style + '" data-known="1"' : '') + '>' + inner + '</div>';
  }
  function wireMedia(root) {
    var f = root.querySelector('.picw');
    if (!f) return;
    var video = f.classList.contains('vidw'), el = f.querySelector(video ? '.vid' : '.pic'), known = f.hasAttribute('data-known');
    var shape = function (w, h) {
      if (known || !(w > 0 && h > 0)) return;
      f.style.setProperty('--ar', shapeOf(w, h, video).toFixed(4));
      if (!video) f.style.setProperty('--mw', Math.max(SHAPE.minWidth, w) + 'px');
      known = true;
    };
    if (video) {
      el.addEventListener('loadedmetadata', function () { shape(el.videoWidth, el.videoHeight); f.classList.add('ready'); });
      el.addEventListener('error', function () {
        // a format this browser cannot play (a .mov outside Safari, say): a small note with the link, not a black box
        var url = el.getAttribute('src') || '';
        f.className = 'picw vidw failed'; f.style.setProperty('--ar', '3.4');
        f.innerHTML = '<p>This video can\u2019t be played in this browser. <a href="' + esc(url.split('#')[0]) + '" target="_blank" rel="noopener noreferrer">Open it</a></p>';
      });
      vidSeen && vidSeen.observe(el);
      return;
    }
    var src = el.getAttribute('src') || '';
    f.querySelector('.bd').style.backgroundImage = 'url("' + src.replace(/["\\]/g, '') + '")';
    var ok = function () { shape(el.naturalWidth, el.naturalHeight); el.classList.add('ld'); f.classList.add('ready'); };
    if (el.complete && el.naturalWidth) ok();
    else { el.addEventListener('load', ok); el.addEventListener('error', function () { f.remove(); }); }
  }
  // one video plays at a time, and a video that has scrolled out of the feed stops (the one in the open post stays)
  var vidSeen = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) { if (!en.isIntersecting && !en.target.paused && !en.target.closest('#detail')) en.target.pause(); });
  }, { threshold: 0.2 }) : null;
  var playing = null;
  document.addEventListener('play', function (e) {
    var v = e.target;
    if (!v || v.tagName !== 'VIDEO') return;
    if (playing && playing !== v && !playing.paused) playing.pause();
    playing = v;
  }, true);

  var reveal = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    var i = 0;
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      var el = e.target;
      reveal.unobserve(el);
      el.style.setProperty('--d', Math.min(i++, 6) * 60 + 'ms');
      el.classList.remove('pre');
      el.classList.add('in');
    });
  }, { rootMargin: '0px 0px -4% 0px', threshold: 0.04 }) : null;

  /** The check mark of an author the admin has checked: shown next to the name on a card, in the open post and in the author's header. */
  var VERIFIED = '<svg class="vf" viewBox="0 0 24 24" role="img" aria-label="Checked author"><use href="#i-verified"/><path d="M8.4 12.3l2.5 2.5 4.7-4.9" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var checked = function (p) { return p.verified ? VERIFIED : ''; };

  function postEl(p) {
    var when = new Date(p.sentAt * 1000);
    var profile = Vane.profileUrl(p.handle);
    var art = document.createElement('article');
    art.className = 'post' + (reveal && !REDUCED ? ' pre' : '');
    art.dataset.pid = p.id;
    art.innerHTML = avatar(p, 'av') +
      '<div class="pb"><div class="ph2">' +
        '<a class="who2" href="' + esc(profile) + '"><b>' + esc(p.name || ('@' + p.handle)) + '</b>' + checked(p) + ' <small>@' + esc(p.handle) + '</small></a>' +
        '<time class="when" datetime="' + when.toISOString() + '" title="' + esc(DATE.format(when) + ', ' + CLOCK.format(when)) + '">' + esc(ago(p.sentAt)) + '</time>' +
      '</div><p class="txt"></p>' +
      mediaHtml(mediaOf(p)) +
      actions(p) +
    '</div>';
    H.fill(art.querySelector('.txt'), p.content);   // text nodes and #tag links, never HTML: CSS white-space:pre-wrap keeps the line breaks
    wireMedia(art);
    if (art.classList.contains('pre')) reveal.observe(art);
    if (D.id === p.id) art.classList.add('sel');
    return art;
  }

  // ───────────────────────── the composer (one pinned under the post, one under a comment you reply to) ─────────────────────────
  function fit(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(150, ta.scrollHeight + 2) + 'px'; }

  function composerEl(o) {
    var el = document.createElement('div');
    el.className = 'comp';
    el.innerHTML = '<div class="cfield"><textarea class="ctext" maxlength="280" rows="1" placeholder="' + esc(o.placeholder) + '" aria-label="' + esc(o.label || o.placeholder) + '"></textarea><span class="ccount" aria-hidden="true"></span></div>' +
      '<button type="button" class="csend" disabled>' + ic('send') + '<span>Reply</span></button>';
    var ta = el.querySelector('.ctext'), send = el.querySelector('.csend'), cnt = el.querySelector('.ccount');
    function sync() {
      var left = 280 - ta.value.length;
      if (!send.classList.contains('busy')) send.disabled = ta.value.trim().length === 0;
      cnt.textContent = String(left);
      cnt.classList.toggle('show', left <= 60);
      cnt.classList.toggle('low', left <= 20 && left > 0);
      cnt.classList.toggle('out', left <= 0);
    }
    ta.addEventListener('focus', function () { if (ME === false) { ta.blur(); askLogin('reply'); } });   // a guest is told before writing, not after
    ta.addEventListener('input', function () { fit(ta); sync(); });
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); el.submit(); }
      else if (e.key === 'Escape') { e.stopPropagation(); if (o.onEsc) o.onEsc(); else ta.blur(); }
    });
    send.addEventListener('click', function () { el.submit(); });
    el.submit = function () {
      var body = ta.value.trim();
      if (!body || send.classList.contains('busy')) return;
      el.busy(true);
      o.onSend(body, el);
    };
    el.busy = function (b) { send.classList.toggle('busy', b); ta.readOnly = b; send.disabled = b || ta.value.trim().length === 0; };
    el.reset = function () { ta.value = ''; fit(ta); sync(); };
    el.focusIn = function (prefill) {
      if (prefill && !ta.value) { ta.value = prefill; fit(ta); sync(); }
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(ta.value.length, ta.value.length);
    };
    sync();
    return el;
  }

  // ───────────────────────── comments and replies ─────────────────────────
  function fillBody(el, text) {
    var m = /^@([A-Za-z0-9_.-]{2,40})(?=\s|$)/.exec(text);
    if (!m) { el.textContent = text; return; }
    var a = document.createElement('a');
    a.className = 'mention';
    a.href = Vane.profileUrl(m[1].toLowerCase());
    a.textContent = '@' + m[1];
    el.appendChild(a);
    el.appendChild(document.createTextNode(text.slice(m[0].length)));
  }

  function commentEl(c, o) {
    o = o || {};
    var top = !c.parentId;
    var row = document.createElement('div');
    row.className = 'c' + (o.enter ? ' enter fresh' : ' show');
    row.dataset.id = c.id;
    row.dataset.top = top ? '1' : '0';
    if (o.index) row.style.setProperty('--i', String(Math.min(o.index, 8)));
    var name = c.handle
      ? '<a href="' + esc(Vane.profileUrl(c.handle)) + '"><b>' + esc(c.name) + '</b></a> <small>@' + esc(c.handle) + '</small>'
      : '<b>' + esc(c.name) + '</b>';
    row.innerHTML = '<div class="ci"><span class="cl">' + avatar({ avatarUrl: c.avatarUrl, name: c.name, handle: c.handle }, 'cav') + '</span>' +
      '<div class="cb"><div class="ch">' + name + '<small>· ' + esc(ago(c.createdAt)) + '</small>' + (c.mine ? '<button type="button" class="cdel" aria-label="Delete this reply">Delete</button>' : '<button type="button" class="cdel cflag" aria-label="Report this comment" title="Report">Report</button>') + '</div>' +
      '<p class="ctxt"></p>' +
      '<div class="cact"><button type="button" class="crep">' + ic('reply') + 'Reply</button></div>' +
      (top ? '<div class="rcomp"><div class="rcin"></div></div><div class="rlist"></div>' : '') +
    '</div></div>';
    fillBody(row.querySelector('.ctxt'), c.body);
    row.dataset.handle = c.handle || '';
    if (top) {
      row.dataset.rc = String(c.replyCount || 0);
      row._rl = row.querySelector('.rlist');
      row._rc = row.querySelector('.rcomp');
      (c.replies || []).forEach(function (r, i) { row._rl.appendChild(commentEl(r, { index: i + 1 })); });
      syncMore(row);
    }
    return row;
  }

  /** "Show N more replies" under a comment, and the thread line next to its avatar. */
  function syncMore(top) {
    var total = Number(top.dataset.rc || 0), left = total - top._rl.children.length;
    var btn = top._more;
    if (left > 0) {
      if (!btn) { btn = document.createElement('button'); btn.type = 'button'; btn.className = 'rmore'; top._more = btn; top._rl.after(btn); }
      btn.disabled = false;
      btn.textContent = 'Show ' + left + ' more ' + (left === 1 ? 'reply' : 'replies');
    } else if (btn) { btn.remove(); top._more = null; }
    top.querySelector('.cl').classList.toggle('thread', total > 0);
  }

  function animateIn(row) {
    void row.offsetWidth;
    row.classList.remove('enter');
    setTimeout(function () { row.classList.remove('fresh'); }, 1900);
  }

  function emptyThread() {
    return '<div class="cnone">' + ic('comment') + '<b>No replies yet</b><span>Start the conversation.</span></div>';
  }
  function skeletonRows() {
    var one = '<div class="cskel" aria-hidden="true"><i class="a"></i><span class="l"><i></i><i></i></span></div>';
    return one + one + one;
  }

  async function loadComments(more) {
    if (D.loading) return;
    var id = D.id, token = D.token;
    var clist = $('clist'), btn = $('cMore');
    D.loading = true;
    if (!more) clist.innerHTML = skeletonRows(); else { btn.disabled = true; btn.textContent = 'Loading…'; }
    var q = '/api/profile/comments?postId=' + encodeURIComponent(id) + '&limit=12' + (more && D.next ? '&before=' + encodeURIComponent(D.next) : '');
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    if (token !== D.token) return;            // another post was opened meanwhile
    D.loading = false;
    if (!r.ok || !r.data) {
      if (!more) clist.innerHTML = '<div class="cnone"><b>Could not load the replies</b><button type="button" class="cmore" id="cRetry">Try again</button></div>';
      else { btn.disabled = false; btn.textContent = 'Could not load. Try again'; }
      return;
    }
    var cs = r.data.comments || [];
    D.next = r.data.next;
    if (!more) clist.innerHTML = '';
    if (!cs.length && !more) clist.innerHTML = emptyThread();
    cs.forEach(function (c, i) { clist.appendChild(commentEl(c, { index: i + 1 })); });
    btn.hidden = !D.next; btn.disabled = false; btn.textContent = 'Show more replies';
  }

  async function loadReplies(top) {
    var btn = top._more;
    if (!btn || top._busy) return;
    top._busy = true; btn.disabled = true; btn.textContent = 'Loading…';
    var q = '/api/profile/comments?postId=' + encodeURIComponent(D.id) + '&parentId=' + encodeURIComponent(top.dataset.id) + '&limit=20' + (top._rfetched && top._rnext ? '&after=' + encodeURIComponent(top._rnext) : '');
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    top._busy = false;
    if (!r.ok || !r.data) { btn.disabled = false; btn.textContent = 'Could not load. Try again'; return; }
    var have = {};
    Array.prototype.forEach.call(top._rl.children, function (el) { have[el.dataset.id] = true; });
    var added = 0;
    (r.data.comments || []).forEach(function (c) {
      if (have[c.id]) return;
      top._rl.appendChild(commentEl(c, { index: ++added }));
    });
    top._rfetched = true; top._rnext = r.data.next;
    if (!r.data.next) top.dataset.rc = String(top._rl.children.length);   // that was all of them
    syncMore(top);
  }

  function toggleReplyBox(top, prefill) {
    var box = top._rc;
    var open = !(box.classList.contains('open') && !prefill);
    Array.prototype.forEach.call(dBody.querySelectorAll('.rcomp.open'), function (b) { if (b !== box) b.classList.remove('open'); });
    if (open && !top._comp) {
      top._comp = composerEl({
        placeholder: 'Reply to ' + (top.dataset.handle ? '@' + top.dataset.handle : 'this comment'),
        label: 'Write a reply to this comment',
        onSend: function (body, comp) { sendReply(top, body, comp); },
        onEsc: function () { top._rc.classList.remove('open'); },
      });
      box.querySelector('.rcin').appendChild(top._comp);
    }
    box.classList.toggle('open', open);
    if (open) setTimeout(function () { if (box.classList.contains('open')) top._comp.focusIn(prefill); }, REDUCED ? 0 : 120);
  }

  async function sendTop(body, comp) {
    var id = D.id;
    if (!id) { comp.busy(false); return; }
    var r = await Vane.api('POST', '/api/profile/comments', { postId: id, body: body }, { noRedirect: true });
    comp.busy(false);
    if (r.status === 401) { login('reply'); return; }
    if (!r.ok || !r.data) { toast('err', (r.data && r.data.error) || 'Could not post the reply.'); return; }
    comp.reset();
    P[id].comments = r.data.count;
    if (D.id !== id) { paint(id); return; }
    var clist = $('clist');
    var none = clist.querySelector('.cnone'); if (none) none.remove();
    var row = commentEl(r.data.comment, { enter: true });
    clist.insertBefore(row, clist.firstChild);
    animateIn(row);
    paint(id);
    row.scrollIntoView({ block: 'nearest', behavior: REDUCED ? 'auto' : 'smooth' });
  }

  async function sendReply(top, body, comp) {
    var id = D.id;
    if (!id) { comp.busy(false); return; }
    var r = await Vane.api('POST', '/api/profile/comments', { postId: id, body: body, parentId: top.dataset.id }, { noRedirect: true });
    comp.busy(false);
    if (r.status === 401) { login('reply'); return; }
    if (!r.ok || !r.data) { toast('err', (r.data && r.data.error) || 'Could not post the reply.'); return; }
    comp.reset();
    P[id].comments = r.data.count;
    if (D.id !== id || !top.isConnected) { paint(id); return; }
    var wasAll = Number(top.dataset.rc || 0) <= top._rl.children.length;
    top.dataset.rc = String(Number(top.dataset.rc || 0) + 1);
    if (wasAll) {                                  // every reply is on screen: the new one goes at the end of the row
      var row = commentEl(r.data.comment, { enter: true });
      top._rl.appendChild(row);
      animateIn(row);
      row.scrollIntoView({ block: 'nearest', behavior: REDUCED ? 'auto' : 'smooth' });
    }
    syncMore(top);
    top._rc.classList.remove('open');
    paint(id);
  }

  async function removeComment(row) {
    if (row.classList.contains('leave')) return;
    var top = row.dataset.top === '1';
    var id = D.id;
    row.style.opacity = '.5';
    var r = await Vane.api('DELETE', '/api/profile/comments/' + encodeURIComponent(row.dataset.id), undefined, { noRedirect: true });
    row.style.opacity = '';
    if (!r.ok) { toast('err', 'Could not delete the reply.'); return; }
    var parent = row.parentNode;
    row.classList.remove('show', 'fresh');
    row.classList.add('leave');
    setTimeout(function () {
      row.remove();
      if (top) { if (!$('clist').querySelector('.c')) $('clist').innerHTML = emptyThread(); }
      else {
        var owner = parent && parent.closest ? parent.closest('.c') : null;
        if (owner && owner._rl) { owner.dataset.rc = String(Math.max(0, Number(owner.dataset.rc || 0) - 1)); syncMore(owner); }
      }
    }, REDUCED ? 0 : 420);
    if (P[id]) { P[id].comments = r.data && r.data.count > 0 ? r.data.count : 0; paint(id); }
  }

  // ───────────────────────── the open post ─────────────────────────
  function detailHtml(p) {
    var when = new Date(p.sentAt * 1000);
    return '<article class="dpost">' +
      '<div class="dauth">' + avatar(p, 'av') + '<div><a class="who2" href="' + esc(Vane.profileUrl(p.handle)) + '"><span class="nm"><b>' + esc(p.name || ('@' + p.handle)) + '</b>' + checked(p) + '</span><small>@' + esc(p.handle) + '</small></a></div></div>' +
      '<p class="dtxt"></p>' + mediaHtml(mediaOf(p)) +
      '<p class="dmeta"><time datetime="' + when.toISOString() + '">' + esc(CLOCK.format(when) + ' · ' + DATE.format(when)) + '</time></p>' +
      '<div class="dstats"><span><b data-stat="reposts">' + (p.reposts || 0) + '</b> Reposts</span><span><b data-stat="likes">' + (p.likes || 0) + '</b> Likes</span><span><b data-stat="comments">' + (p.comments || 0) + '</b> Replies</span></div>' +
      actions(p) +
    '</article>' +
    '<section class="cs"><div class="chead"><h3>Replies</h3><span data-stat="comments">' + (p.comments || 0) + '</span></div><div class="clist" id="clist"></div><button type="button" class="cmore" id="cMore" hidden>Show more replies</button></section>';
  }

  function applyMode() {
    var lock = D.id !== null && !WIDE.matches;
    html.classList.toggle('lock', lock);
    col.inert = lock;
  }

  function show(p, o) {
    o = o || {};
    var changed = D.id !== p.id;
    D.id = p.id; D.token++; D.next = null; D.loading = false;
    if (changed && D.opener === null) D.opener = document.activeElement;

    var prev = list.querySelector('.post.sel');
    if (prev) prev.classList.remove('sel');
    var card = list.querySelector('.post[data-pid="' + p.id + '"]');
    if (card) card.classList.add('sel');

    dBody.setAttribute('data-pid', p.id);
    dBody.innerHTML = detailHtml(p);
    H.fill(dBody.querySelector('.dtxt'), p.content);   // same: text nodes and #tag links
    wireMedia(dBody);
    dBody.classList.remove('swap'); void dBody.offsetWidth; dBody.classList.add('swap');
    dScroll.scrollTop = 0;

    if (!mainComp) {
      mainComp = composerEl({ placeholder: 'Post your reply', label: 'Write a reply to this post', onSend: sendTop });
      dComp.appendChild(mainComp);
    }
    if (changed) mainComp.reset();

    shell.classList.add('has-detail');
    html.classList.add('has-open');
    detail.setAttribute('aria-hidden', 'false');
    applyMode();
    loadComments(false);

    if (WIDE.matches && card) card.scrollIntoView({ block: 'nearest', behavior: REDUCED ? 'auto' : 'smooth' });
    setTimeout(function () {
      if (D.id !== p.id) return;
      if (o.focus) mainComp.focusIn();
      else if (!WIDE.matches) $('dClose').focus({ preventScroll: true });
    }, REDUCED ? 0 : 280);
  }

  function hide() {
    if (D.id === null && !shell.classList.contains('has-detail')) return;
    D.id = null; D.token++; D.loading = false;
    shell.classList.remove('has-detail');
    html.classList.remove('has-open');
    detail.setAttribute('aria-hidden', 'true');
    var sel = list.querySelector('.post.sel');
    if (sel) sel.classList.remove('sel');
    applyMode();
    if (D.opener && D.opener.isConnected && D.opener.focus) D.opener.focus({ preventScroll: true });
    D.opener = null;
    setTimeout(function () { if (D.id === null) { dBody.innerHTML = ''; dBody.removeAttribute('data-pid'); } }, REDUCED ? 0 : 800);
  }

  // The open post lives in the address, so Back closes it and a link opens it.
  var hashId = function () { var m = /^#post-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(location.hash); return m ? m[1].toLowerCase() : null; };
  function writeHash(id) {
    var h = '#post-' + id;
    if (location.hash === h) { D.pushed = D.pushed || !!(history.state && history.state.post); return; }
    if (D.pushed) history.replaceState({ post: id }, '', h); else { history.pushState({ post: id }, '', h); D.pushed = true; }
  }

  async function openPost(id, o) {
    o = o || {};
    var p = P[id];
    if (!p) {
      var r = await Vane.api('GET', '/api/feed/post?id=' + encodeURIComponent(id), undefined, { noRedirect: true });
      if (!r.ok || !r.data || !r.data.post) {
        toast('err', 'This post is not available.');
        if (hashId() === id) history.replaceState(null, '', location.pathname + location.search);
        return;
      }
      p = P[id] = r.data.post;
    }
    if (!o.fromRoute) writeHash(id);
    if (o.opener) D.opener = o.opener;
    show(p, o);
  }

  function closePost() {
    if (D.id === null) return;
    if (D.pushed) { D.pushed = false; history.back(); return; }   // popstate → route() → hide()
    hide();
    if (hashId()) history.replaceState(null, '', location.pathname + location.search);
  }

  function route() {
    var id = hashId();
    D.pushed = !!(history.state && history.state.post);
    if (id) openPost(id, { fromRoute: true }); else hide();
  }

  function step(dir) {
    if (!ORDER.length) return;
    var i = D.id ? ORDER.indexOf(D.id) : -1;
    var n = i < 0 ? (dir > 0 ? 0 : ORDER.length - 1) : Math.min(ORDER.length - 1, Math.max(0, i + dir));
    if (ORDER[n] === D.id) return;
    var card = list.querySelector('.post[data-pid="' + ORDER[n] + '"]');
    openPost(ORDER[n], { opener: card || undefined });
  }

  // ───────────────────────── the feed ─────────────────────────
  function skeletons() { return Array.prototype.slice.call(list.querySelectorAll('.skel')); }

  // ───────────────────────── new posts without a reload ─────────────────────────
  // While the tab is in view the feed asks for its first page now and then and puts what was published since on top. The card the reader
  // is looking at stays where it is on screen. Older posts that merely moved up in the ranking are left alone (sentAt tells them apart).
  var LIVE = { newest: 0, timer: 0, busy: false, on: false };
  var LIVE_EVERY = 20000;
  function liveStop() { if (LIVE.timer) { clearTimeout(LIVE.timer); LIVE.timer = 0; } }
  function liveSchedule() { liveStop(); if (LIVE.on && !document.hidden) LIVE.timer = setTimeout(livePoll, LIVE_EVERY); }
  async function livePoll() {
    if (!LIVE.on || LIVE.busy) return;
    LIVE.busy = true;
    var q = '/api/feed?limit=30' + (TAG ? '&tag=' + encodeURIComponent(TAG) : AUTHOR ? '&handle=' + encodeURIComponent(AUTHOR) : tabQuery());
    var gen = GEN;
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    LIVE.busy = false;
    if (gen !== GEN) return;   // the tab changed while this was on its way
    if (r.ok && r.data) liveAdd((r.data.posts || []).filter(function (p) { return !P[p.id] && p.sentAt >= LIVE.newest; }));
    liveSchedule();   // a failed answer is just asked again at the next turn
  }
  function liveAdd(fresh) {
    if (!fresh.length) return;
    fresh.sort(function (a, b) { return b.sentAt - a.sentAt; });
    LIVE.newest = fresh[0].sentAt;
    var empty = list.querySelector('.empty');
    if (empty && !list.querySelector('.post')) empty.remove();
    var first = list.querySelector('.post');
    var anchor = null, cards = list.querySelectorAll('.post');
    if (window.scrollY > 80) for (var i = 0; i < cards.length && !anchor; i++) if (cards[i].getBoundingClientRect().bottom > 0) anchor = cards[i];
    var was = anchor ? anchor.getBoundingClientRect().top : 0;
    fresh.forEach(function (p) {
      P[p.id] = p;
      list.insertBefore(postEl(p), first || list.firstChild);
    });
    ORDER = fresh.map(function (p) { return p.id; }).concat(ORDER);
    if (anchor) window.scrollBy(0, anchor.getBoundingClientRect().top - was);
  }
  function liveStart(posts) {
    posts.forEach(function (p) { if (p.sentAt > LIVE.newest) LIVE.newest = p.sentAt; });
    LIVE.on = true;
    liveSchedule();
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) liveStop(); else livePoll();
  });

  async function load(first) {
    if (loading || done) return;
    loading = true;
    more.hidden = true;
    var q = '/api/feed?limit=20' + (TAG ? '&tag=' + encodeURIComponent(TAG) : AUTHOR ? '&handle=' + encodeURIComponent(AUTHOR) : tabQuery()) + (next ? '&before=' + encodeURIComponent(next) : '');
    var gen = GEN;
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    if (gen !== GEN) return;   // the tab changed while this was on its way: the new tab's own load owns the state now
    loading = false;
    skeletons().forEach(function (s) { s.remove(); });
    if (AUTHOR && r.status === 404) { authorGone(); list.innerHTML = '<p class="empty">This author is not available.</p>'; done = true; return; }
    if (TAG && r.status === 404) { list.innerHTML = '<p class="empty">' + Vane.esc(r.error || 'This hashtag is not available.') + '</p>'; done = true; return; }
    if (TAB === 'following' && r.status === 401) { ME = false; list.innerHTML = '<p class="empty">Log in to see the authors you follow.</p>'; done = true; return; }
    if (!r.ok || !r.data) {
      if (first) list.innerHTML = '<p class="empty">Could not load the feed. <a href="#" id="retry">Try again</a>.</p>';
      var retry = document.getElementById('retry');
      if (retry) retry.addEventListener('click', function (e) { e.preventDefault(); load(true); });
      return;
    }
    var posts = r.data.posts || [];
    next = r.data.next;
    if (TAG && r.data.tag) tagStats(r.data.tag);
    if (AUTHOR && r.data.author) authorHeader(r.data.author);
    if (first) liveStart(posts);
    if (first && !posts.length && AUTHOR) { list.innerHTML = '<p class="empty">' + Vane.esc(r.data.author ? r.data.author.name : '@' + AUTHOR) + ' has not posted anything yet.</p>'; done = true; return; }
    if (first && !posts.length && TAG) { list.innerHTML = '<p class="empty">No posts with #' + Vane.esc(TAG) + ' yet. Write one on your profile and it is the first.</p>'; done = true; return; }
    if (first && !posts.length && TAB === 'following') { list.innerHTML = '<p class="empty">Nothing here yet. Open an author\u2019s page and press Follow: their new posts show up here.</p>'; done = true; return; }
    if (first && !posts.length) { list.innerHTML = '<p class="empty">No posts yet. Be the first — switch on your profile and post to it.</p>'; done = true; return; }
    posts.forEach(function (p) {
      if (!P[p.id]) ORDER.push(p.id);
      P[p.id] = Object.assign(P[p.id] || {}, p);
      list.appendChild(postEl(P[p.id]));
    });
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
  // A page that is not the whole feed: the back arrow goes to the feed, and "Newest from every author" is about the whole feed
  function subPage(title) {
    var back = document.querySelector('[data-site-home]');
    if (back) { back.removeAttribute('data-site-home'); back.href = Vane.productUrl('feed'); back.setAttribute('aria-label', 'Back to the feed'); }
    document.getElementById('title').textContent = title;
    document.getElementById('sub').hidden = true;
  }
  function tagHeader() {
    document.getElementById('tagbar').hidden = false;
    document.getElementById('tagName').textContent = TAG === false ? 'Not a hashtag' : '#' + TAG;
    if (TAG === false) document.getElementById('tagStats').textContent = 'A hashtag is # and then letters, digits or _ (at least one letter), up to 64 characters.';
    subPage(TAG ? '#' + TAG : 'Hashtag');
    document.title = (TAG ? '#' + TAG : 'Hashtag') + ' — Vane Feed';
  }

  // ── the header of an author's page: what the address says at once, then the name, bio and avatar the server sends with the first posts
  function initialOf(name) { return (name || '?').slice(0, 1).toUpperCase(); }
  function avatarEl(url, name, big) {
    var el;
    if (url) {
      el = document.createElement('img'); el.className = 'av' + (big ? ' lg' : ''); el.src = url; el.alt = ''; el.loading = 'lazy'; el.referrerPolicy = 'no-referrer';
    } else {
      el = document.createElement('span'); el.className = 'av ph' + (big ? ' lg' : ''); el.setAttribute('aria-hidden', 'true'); el.textContent = initialOf(name);
    }
    return el;
  }
  function authorHeader(a) {
    var first = !a;
    document.getElementById('authorbar').hidden = false;
    var open = document.getElementById('aOpen');
    if (first) subPage(AUTHOR ? '@' + AUTHOR : 'Author');
    var name = a ? a.name : (AUTHOR ? '@' + AUTHOR : 'Not an author');
    document.getElementById('aName').textContent = name;
    document.getElementById('aVf').innerHTML = a && a.verified ? VERIFIED : '';
    document.getElementById('aHandle').textContent = a ? '@' + a.handle : (AUTHOR === false ? 'A handle is 3 to 30 characters: lowercase letters, numbers, \u201c_\u201d and \u201c-\u201d.' : '');
    var bio = document.getElementById('aBio');
    bio.textContent = a ? a.bio : '';
    bio.hidden = !(a && a.bio);
    var av = document.getElementById('aAv');
    av.textContent = '';
    if (AUTHOR !== false) av.appendChild(avatarEl(a ? a.avatarUrl : null, name.replace(/^@/, ''), true));
    if (AUTHOR === false) open.hidden = true; else open.href = Vane.profileUrl(a ? a.handle : AUTHOR);
    var flag = document.getElementById('aReport');
    flag.hidden = !a;
    if (a) { flag.href = Vane.siteHome().replace(/\/$/, '') + '/report?h=' + encodeURIComponent(a.handle); flag.setAttribute('data-handle', a.handle); }
    if (a || first) document.title = (a ? a.name + ' (@' + a.handle + ')' : name) + ' — Vane Feed';
    if (a) document.getElementById('title').textContent = a.name;
    if (a) { folSetup(a.handle); blkSetup(a.handle); }
  }
  function authorGone() {
    document.getElementById('aName').textContent = '@' + AUTHOR;
    document.getElementById('aHandle').textContent = 'This author is not available.';
    document.getElementById('aOpen').hidden = true;
    document.getElementById('aReport').hidden = true;
    folBtn.hidden = true; blkBtn.hidden = true;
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
      a.style.setProperty('--d', i * 50 + 'ms');
      var n = document.createElement('span'); n.className = 'n'; n.textContent = String(i + 1);
      var w = document.createElement('span');
      var b = document.createElement('b'); b.textContent = '#' + t.tag;
      var sm = document.createElement('small'); sm.textContent = plural(t.posts, 'post', 'posts') + ' · ' + plural(t.authors, 'author', 'authors');
      w.appendChild(b); w.appendChild(sm); a.appendChild(n); a.appendChild(w); box.appendChild(a);
    });
    document.getElementById('trending').hidden = false;
  }

  // ── the search box: authors and hashtags in one field. Suggestions appear while typing; a pill glides to the highlighted row (arrow keys or the pointer);
  // Enter or a click opens the author's page or the tag's page. "@anna" looks for authors only, "#vane" for hashtags only, anything else for both.
  var form = $('tagSearch'), qin = $('q'), sug = $('sug'), qClear = $('qClear'), sfield = form.querySelector('.sfield');
  var rows = [], cur = -1, seq = 0, timer = 0, shut = 0, pending = null, SC = {};   // SC: the answers already fetched, by what was typed
  var qShown = '';                                                                   // what the rows on screen answer
  function go(href) { location.href = href; }

  function openPanel() {
    clearTimeout(shut);
    if (!sug.hidden && sug.classList.contains('open')) return;
    sug.hidden = false;
    qin.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(function () { requestAnimationFrame(function () { sug.classList.add('open'); }); });
  }
  function closePanel() {
    if (sug.hidden) return;
    sug.classList.remove('open');
    qin.setAttribute('aria-expanded', 'false');
    qin.removeAttribute('aria-activedescendant');
    clearTimeout(shut);
    shut = setTimeout(function () { sug.hidden = true; }, 320);
  }
  function mark(i) {
    cur = i;
    rows.forEach(function (r, k) { r.setAttribute('aria-selected', String(k === i)); });
    var r = rows[i];
    if (!r) { sug.style.setProperty('--ho', '0'); qin.removeAttribute('aria-activedescendant'); return; }
    sug.style.setProperty('--hy', r.offsetTop + 'px');
    sug.style.setProperty('--hh', r.offsetHeight + 'px');
    sug.style.setProperty('--ho', '1');
    qin.setAttribute('aria-activedescendant', r.id);
    var top = r.offsetTop - 6, bottom = r.offsetTop + r.offsetHeight + 6;
    if (top < sug.scrollTop) sug.scrollTop = top; else if (bottom > sug.scrollTop + sug.clientHeight) sug.scrollTop = bottom - sug.clientHeight;
  }

  function group(title, icon, id) {
    var g = document.createElement('div');
    g.setAttribute('role', 'group'); g.setAttribute('aria-labelledby', id);
    g.innerHTML = '<div class="sgh" id="' + id + '">' + ic(icon) + title + '</div>';
    return g;
  }
  function row(href, i) {
    var a = document.createElement('a');
    a.className = 'sr'; a.id = 'sug' + i; a.href = href; a.tabIndex = -1;
    a.setAttribute('role', 'option'); a.setAttribute('aria-selected', 'false');
    a.style.setProperty('--d', Math.min(i, 9) * 40 + 'ms');
    return a;
  }
  function authorRow(a, i) {
    var el = row(authorUrl(a.handle), i);
    el.appendChild(avatarEl(a.avatarUrl, a.name, false));
    var tx = document.createElement('span'); tx.className = 'stx';
    var b = document.createElement('b'), nm = document.createElement('span'); nm.textContent = a.name; b.appendChild(nm);
    if (a.verified) b.insertAdjacentHTML('beforeend', VERIFIED);
    var sm = document.createElement('small'); sm.textContent = '@' + a.handle;
    tx.appendChild(b); tx.appendChild(sm); el.appendChild(tx);
    el.insertAdjacentHTML('beforeend', ic('go').replace('class="i"', 'class="i sgo"'));
    return el;
  }
  function tagRow(t, i) {
    var el = row(H.url(t.tag), i);
    el.insertAdjacentHTML('beforeend', '<span class="sbub" aria-hidden="true">' + ic('hash') + '</span>');
    var tx = document.createElement('span'); tx.className = 'stx';
    var b = document.createElement('b'); b.textContent = '#' + t.tag;
    var sm = document.createElement('small'); sm.textContent = t.note;
    tx.appendChild(b); tx.appendChild(sm); el.appendChild(tx);
    el.insertAdjacentHTML('beforeend', ic('go').replace('class="i"', 'class="i sgo"'));
    return el;
  }
  function skeleton() {
    var one = '<div class="ssk" aria-hidden="true"><i class="c"></i><span class="l"><i></i><i></i></span></div>';
    sug.textContent = ''; rows = []; cur = -1; sug.style.setProperty('--ho', '0'); qShown = '';
    sug.innerHTML = one + one + one;
    sug.setAttribute('aria-busy', 'true');
    openPanel();
  }
  function showFound(typed, d, failed) {
    sug.removeAttribute('aria-busy');
    sug.textContent = ''; rows = [];
    qShown = typed;
    var lead = typed.charAt(0), norm = H.normalize(typed);
    var authors = d.authors || [], tags = (d.tags || []).map(function (t) { return { tag: t.tag, note: plural(t.posts, 'post', 'posts') + (t.authors ? ' · ' + plural(t.authors, 'author', 'authors') : '') }; });
    // a tag that nobody used yet is still a page you may open: after "#", at once; for a plain word only when nothing else was found
    if (norm && lead === '#' && !tags.some(function (t) { return t.tag === norm; })) tags.unshift({ tag: norm, note: 'Open this tag' });
    else if (norm && lead !== '@' && !authors.length && !tags.length) tags.push({ tag: norm, note: 'Open this tag' });
    var i = 0;
    if (authors.length) {
      var ga = group('Authors', 'user', 'sgA');
      authors.forEach(function (a) { var r = authorRow(a, i++); ga.appendChild(r); rows.push(r); });
      sug.appendChild(ga);
    }
    if (tags.length) {
      var gt = group('Hashtags', 'hash', 'sgT');
      tags.forEach(function (t) { var r = tagRow(t, i++); gt.appendChild(r); rows.push(r); });
      sug.appendChild(gt);
    }
    if (!rows.length) {
      var e = document.createElement('div'); e.className = 'sempty';
      e.innerHTML = ic('search') + '<b></b><small></small>';
      e.querySelector('b').textContent = failed || 'Nothing found for \u201c' + typed + '\u201d';
      e.querySelector('small').textContent = failed ? 'Try again in a moment.' : 'Try a name, @handle or #hashtag.';
      sug.appendChild(e);
    }
    openPanel();
    mark(rows.length ? 0 : -1);
  }

  function ask(typed) {
    var mine = ++seq;
    pending = Vane.api('GET', '/api/feed/search?q=' + encodeURIComponent(typed), undefined, { noRedirect: true }).then(function (r) {
      if (mine !== seq) return;   // a newer keystroke is already asking
      pending = null;
      if (r.ok && r.data) {
        if (Object.keys(SC).length > 40) SC = {};
        SC[typed] = { authors: r.data.authors || [], tags: r.data.tags || [] };
        showFound(typed, SC[typed]);
      } else showFound(typed, { authors: [], tags: [] }, r.status === 429 ? 'Too many searches' : 'Search is not available right now');
    });
    return pending;
  }
  function typedNow() { return qin.value.replace(/\s+/g, ' ').trim(); }
  function update() {
    clearTimeout(timer);
    var typed = typedNow();
    sfield.classList.toggle('has', qin.value.length > 0);
    qClear.hidden = !qin.value.length;
    if (!typed) { seq++; pending = null; closePanel(); return; }
    if (SC[typed]) { seq++; pending = null; showFound(typed, SC[typed]); return; }
    if (!rows.length) skeleton();   // nothing on screen yet: placeholders instead of an empty box (the rows on screen stay until the new answer replaces them)
    timer = setTimeout(function () { timer = 0; ask(typed); }, 140);
  }
  qin.addEventListener('input', update);
  qin.addEventListener('focus', function () { if (typedNow()) update(); });
  qClear.addEventListener('click', function () { qin.value = ''; update(); qin.focus(); });
  qin.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!sug.hidden && sug.classList.contains('open')) closePanel(); else if (qin.value) { qin.value = ''; update(); } else qin.blur();
      return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
      e.preventDefault();
      if (sug.hidden || !sug.classList.contains('open')) { openPanel(); mark(cur < 0 ? 0 : cur); return; }
      mark(e.key === 'ArrowDown' ? (cur + 1) % rows.length : (cur <= 0 ? rows.length - 1 : cur - 1));
    }
  });
  // the pointer moves the pill and the soft light inside a row
  sug.addEventListener('pointermove', function (e) {
    var r = e.target.closest ? e.target.closest('.sr') : null;
    if (!r) return;
    var b = r.getBoundingClientRect();
    r.style.setProperty('--mx', (e.clientX - b.left) + 'px');
    r.style.setProperty('--my', (e.clientY - b.top) + 'px');
    var k = rows.indexOf(r);
    if (k >= 0 && k !== cur) mark(k);
  });
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var typed = typedNow();
    if (!typed) return;
    if (timer) { clearTimeout(timer); timer = 0; ask(typed); }
    if (pending) await pending;   // the answer to what was just typed decides where Enter goes
    if (qShown === typed && rows[cur]) { go(rows[cur].href); return; }
    if (typed.charAt(0) === '@') {
      var h = typed.slice(1).trim().toLowerCase();
      if (HANDLE.test(h)) { go(authorUrl(h)); return; }
    } else {
      var t = H.normalize(typed);
      if (t) { go(H.url(t)); return; }
    }
    qin.setCustomValidity('Not an author or a hashtag'); qin.reportValidity(); qin.setCustomValidity('');
  });
  document.addEventListener('click', function (e) { if (!form.contains(e.target)) closePanel(); });

  // ───────────────────────── events ─────────────────────────
  var rootId = function (el) { var r = el.closest('[data-pid]'); return r ? r.getAttribute('data-pid') : null; };

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t.closest) return;
    var b;
    if ((b = t.closest('.like'))) { var lid = rootId(b); if (lid) toggleLike(lid); return; }
    if ((b = t.closest('.repost'))) { var rid = rootId(b); if (rid) toggleRepost(rid); return; }
    if ((b = t.closest('.flag'))) { var fid = rootId(b); if (fid) reportPost(fid); return; }
    if ((b = t.closest('.del'))) { var xid = rootId(b); if (xid) deletePost(xid); return; }
    if ((b = t.closest('.shr'))) { var sid = rootId(b); if (sid) sharePost(sid); return; }
    if ((b = t.closest('.cbtn'))) {
      var cid = rootId(b);
      if (!cid) return;
      if (b.closest('#detail') || D.id === cid) { if (mainComp) mainComp.focusIn(); }
      else openPost(cid, { focus: true, opener: b });
      return;
    }
    if (t.closest('#dClose')) { closePost(); return; }
    if (t.closest('#dShare')) { if (D.id) sharePost(D.id); return; }
    if (t.closest('#toTop')) { window.scrollTo({ top: 0, behavior: REDUCED ? 'auto' : 'smooth' }); return; }
    if (t.closest('#cMore')) { loadComments(true); return; }
    if (t.closest('#cRetry')) { loadComments(false); return; }
    if ((b = t.closest('.rmore'))) { var owner = b.closest('.c'); if (owner) loadReplies(owner); return; }
    if ((b = t.closest('.cflag'))) { reportThing('comment', b.closest('.c').dataset.id); return; }
    if ((b = t.closest('.cdel'))) { removeComment(b.closest('.c')); return; }
    if ((b = t.closest('.crep'))) {
      var row = b.closest('.c');
      var top = row.dataset.top === '1' ? row : row.parentNode.closest('.c');
      if (!top || !top._rc) return;
      var mention = row !== top && row.dataset.handle ? '@' + row.dataset.handle + ' ' : '';
      toggleReplyBox(top, mention);
      return;
    }
    var card = t.closest('.post');
    if (card && !t.closest('a, button, textarea, input, video')) {
      var sel = window.getSelection && window.getSelection();
      if (sel && String(sel).length > 0) return;       // reading, not opening
      openPost(card.dataset.pid, { opener: card });
    }
  });

  document.addEventListener('keydown', function (e) {
    var tag = e.target && e.target.tagName;
    var typing = tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'VIDEO' || (e.target && e.target.isContentEditable);   // a video has its own keys (space, arrows, f, m)
    if (e.key === 'Escape' && !typing) { if (D.id) { e.preventDefault(); closePost(); } return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/') { e.preventDefault(); qin.focus(); qin.select(); return; }
    if (e.key === 'j') step(1);
    else if (e.key === 'k') step(-1);
    else if (e.key === 'l' && D.id) toggleLike(D.id);
    else if (e.key === 'c' && D.id && mainComp) { e.preventDefault(); mainComp.focusIn(); }
  });

  window.addEventListener('popstate', route);
  if (WIDE.addEventListener) WIDE.addEventListener('change', applyMode);

  // swipe from the left edge closes the post on a phone
  var sw = null;
  detail.addEventListener('touchstart', function (e) {
    if (WIDE.matches || e.touches.length !== 1 || e.touches[0].clientX > 30) return;
    sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, t: Date.now(), on: false };
  }, { passive: true });
  detail.addEventListener('touchmove', function (e) {
    if (!sw) return;
    var dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
    if (!sw.on) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) { sw = null; return; }
      if (dx > 8) { sw.on = true; detail.style.transition = 'none'; }
    }
    if (sw && sw.on) { sw.dx = Math.max(0, dx); detail.style.transform = 'translateX(' + sw.dx + 'px)'; }
  }, { passive: true });
  function swipeEnd(cancel) {
    if (!sw) return;
    var s = sw; sw = null;
    detail.style.transition = ''; detail.style.transform = '';
    if (!cancel && s.on && (s.dx > 110 || (Date.now() - s.t < 300 && s.dx > 50))) closePost();
  }
  detail.addEventListener('touchend', function () { swipeEnd(false); });
  detail.addEventListener('touchcancel', function () { swipeEnd(true); });

  // a soft light follows the pointer across a card
  if (FINE && !REDUCED) {
    var raf = 0;
    list.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      var card = e.target.closest && e.target.closest('.post');
      if (!card) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        card.style.setProperty('--my', (e.clientY - r.top) + 'px');
      });
    });
  }

  var shown = false;
  window.addEventListener('scroll', function () {
    var want = window.scrollY > 800;
    if (want !== shown) { shown = want; toTop.classList.toggle('show', want); }
  }, { passive: true });

  // ───────────────────────── activity toasts ─────────────────────────
  // since = the server's clock at the last answer (null = not asked yet); seen = the entries already announced (the answer overlaps by two
  // seconds so nothing written at the edge is missed, and this tells the repeat); off = signed out, or the server has no such address.
  var ACT = { since: null, seen: {}, count: 0, timer: 0, busy: false, off: false, hiddenAt: 0 };
  var ACT_EVERY = 45000;      // how often the feed asks while it is in view
  var ACT_STALE = 10 * 60000; // away for longer than this: what happened meanwhile is no toast any more (the number on the chat button has it)
  var ACT_SHOW = 3;           // at most this many notes at once, the rest is one line
  var ACT_WHAT = { follow: ' started following you', like: ' liked your post', comment: ' commented on your post', repost: ' reposted your post' };
  var ACT_ICON = { follow: 'user', like: 'heart', comment: 'comment', repost: 'repost' };

  function toastBox() {
    var box = document.getElementById('toasts');   // made on the first note (Vane.toast makes the same one), so it is not one of the page's own elements
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    return box;
  }
  // One note. `href` is where a click goes; `onGo` (optional) takes the click instead, so a post opens in the feed without a reload.
  function actNote(kind, html, href, onGo) {
    var a = document.createElement('a');
    a.className = 'toast';
    a.href = href;
    a.innerHTML = '<span class="aico ' + kind + '">' + ic(ACT_ICON[kind] || 'user') + '</span><span class="atx">' + html + '</span>';
    var close = function () { a.classList.add('out'); setTimeout(function () { a.remove(); }, 280); };
    var timer = setTimeout(close, 7000);
    a.addEventListener('pointerenter', function () { clearTimeout(timer); });
    a.addEventListener('pointerleave', function () { timer = setTimeout(close, 3000); });
    a.addEventListener('click', function (e) {
      if (onGo && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) { e.preventDefault(); onGo(); }
      clearTimeout(timer); close();
    });
    toastBox().appendChild(a);
  }
  function actShow(items) {
    var fresh = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!ACT_ICON[it.kind] || ACT.seen[it.key]) continue;
      ACT.seen[it.key] = true;
      if (++ACT.count > 300) { ACT.seen = {}; ACT.count = 0; }
      fresh.push(it);
    }
    var shown = fresh.slice(0, ACT_SHOW).reverse();   // the newest ends up at the bottom
    shown.forEach(function (it, n) {
      setTimeout(function () {
        var who = '<b>' + esc(it.name || ('@' + it.handle)) + '</b>' + ACT_WHAT[it.kind];
        var snip = it.text ? '<small>' + esc(it.text) + '</small>' : '';
        if (it.kind === 'follow' || !it.postId) { actNote('follow', who + snip, Vane.profileUrl(it.handle)); return; }
        actNote(it.kind, who + snip, location.pathname + location.search + '#post-' + it.postId, function () { openPost(it.postId); });
      }, REDUCED ? 0 : n * 260);
    });
    if (fresh.length > ACT_SHOW) actNote('follow', '<b>+' + (fresh.length - ACT_SHOW) + ' more</b> in Activity', Vane.siteHome().replace(/\/$/, '') + '/messages');
  }
  function actStop() { if (ACT.timer) { clearTimeout(ACT.timer); ACT.timer = 0; } }
  function actSchedule() { actStop(); if (!ACT.off && !document.hidden) ACT.timer = setTimeout(function () { actPoll(false); }, ACT_EVERY); }
  async function actPoll(rebase) {
    if (ACT.busy || ACT.off) return;
    ACT.busy = true;
    var first = rebase || ACT.since === null;
    var r = await Vane.api('GET', '/api/activity/new' + (first ? '' : '?since=' + ACT.since), undefined, { noRedirect: true });
    ACT.busy = false;
    if (r.status === 401 || r.status === 404) { ACT.off = true; return; }   // signed out (nothing to announce) or no such address
    if (r.ok && r.data && typeof r.data.now === 'number') {
      ACT.since = first ? r.data.now : r.data.now - 2;
      if (!first) actShow(r.data.items || []);
    }
    actSchedule();   // a failed answer is just asked again at the next turn
  }
  document.addEventListener('visibilitychange', function () {
    if (ACT.off) return;
    if (document.hidden) { ACT.hiddenAt = Date.now(); actStop(); return; }
    var away = ACT.hiddenAt ? Date.now() - ACT.hiddenAt : 0;
    ACT.hiddenAt = 0;
    actPoll(away > ACT_STALE);
  });
  actPoll(false);

  new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting) load(false);
  }, { rootMargin: '700px 0px' }).observe(sentinel);
  more.addEventListener('click', function () { load(false); });

  // ───────────────────────── your account: log out, or delete it for good (POST /api/auth/logout, POST /api/auth/delete) ─────────────────────────
  function openAccount() {
    var dlg = document.createElement('dialog');
    if (!dlg.showModal) return;
    dlg.className = 'rdlg acct';
    dlg.setAttribute('aria-label', 'Your account');
    dlg.innerHTML = '<form method="dialog"><h3>Your account</h3><p class="who">Loading\u2026</p>' +
      '<div class="rrow"><button type="button" class="rcancel aclose">Close</button><button type="button" class="rcancel alogout">Log out</button><button type="button" class="rsend rdanger adel">Delete account\u2026</button></div></form>';
    document.body.appendChild(dlg);
    var form = dlg.querySelector('form'), who = dlg.querySelector('.who'), email = '';
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });
    dlg.querySelector('.aclose').addEventListener('click', function () { dlg.close(); });
    Vane.api('GET', '/api/auth/me', undefined, { noRedirect: true }).then(function (r) {
      if (r.ok && r.data && r.data.user) { email = r.data.user.email; who.innerHTML = 'Signed in as <b>' + esc(email) + '</b>'; } else who.textContent = '';
    });
    dlg.querySelector('.alogout').addEventListener('click', function () {
      Vane.api('POST', '/api/auth/logout', {}, { noRedirect: true }).then(function () { location.reload(); });
    });
    dlg.querySelector('.adel').addEventListener('click', function () {
      if (!email) return;
      form.innerHTML = '<h3>Delete your account?</h3><p>Your profile, posts, comments, likes, follows and uploaded files are deleted for good. Copies already sent to other networks stay there. This cannot be undone.</p>' +
        '<p>Type your e-mail <b>' + esc(email) + '</b> to confirm.</p><input type="email" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Your e-mail" />' +
        '<div class="rrow"><button type="button" class="rcancel adc">Cancel</button><button type="submit" class="rsend rdanger" disabled>Delete forever</button></div>';
      var inp = form.querySelector('input'), go = form.querySelector('.rsend');
      inp.focus();
      inp.addEventListener('input', function () { go.disabled = inp.value.trim().toLowerCase() !== email.toLowerCase(); });
      form.querySelector('.adc').addEventListener('click', function () { dlg.close(); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        go.disabled = true;
        Vane.api('POST', '/api/auth/delete', { confirm: inp.value.trim() }, { noRedirect: true }).then(function (r) {
          if (!r.ok) { go.disabled = false; toast('err', (r.data && r.data.error) || 'Could not delete the account.'); return; }
          dlg.close();
          toast('ok', 'Your account was deleted.');
          window.setTimeout(function () { location.href = '/'; }, 1200);
        });
      });
    });
    dlg.showModal();
  }
  $('acctBtn').addEventListener('click', openAccount);

  // ───────────────────────── joining the feed: a handle and a name, and the Terms, nothing else (GET / POST /api/feed/join) ─────────────────────────
  var joinAsked = false;
  function checkJoin() {
    if (joinAsked) return;
    joinAsked = true;
    try { if (sessionStorage.getItem('vane.joinskip')) return; } catch (e) { /* storage may be blocked: then it asks every time */ }
    Vane.api('GET', '/api/feed/join', undefined, { noRedirect: true }).then(function (r) {
      if (r.ok && r.data && r.data.needed) openJoin(r.data.handle || '');
    });
  }
  function openJoin(have) {
    if (document.querySelector('.jdlg')) return;
    var dlg = document.createElement('dialog');
    if (!dlg.showModal) return;
    dlg.className = 'rdlg acct jdlg';
    dlg.setAttribute('aria-label', 'Join the feed');
    var site = Vane.siteHome().replace(/\/$/, '');
    dlg.innerHTML = '<form method="dialog"><h3>Join the feed</h3><p>Choose how you appear. You do not need to connect any network.</p>' +
      '<label class="jl">Handle<input class="jh" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="30" placeholder="yourname"' + (have ? ' value="' + esc(have) + '" readonly' : '') + ' /></label>' +
      '<label class="jl">Name<input class="jn" type="text" autocomplete="name" maxlength="60" placeholder="Your name" /></label>' +
      '<label class="jt"><input class="jc" type="checkbox" /><span>I agree to the <a href="' + esc(site) + '/terms" target="_blank" rel="noopener">Terms</a> and <a href="' + esc(site) + '/privacy" target="_blank" rel="noopener">Privacy Policy</a>. No spam, hate, harassment, sexual content, or anything illegal. You can report and block people, and Vane moderators remove content that breaks these rules.</span></label>' +
      '<p class="jerr" role="alert"></p>' +
      '<div class="rrow"><button type="button" class="rcancel jlater">Not now</button><button type="submit" class="rsend" disabled>Join</button></div></form>';
    document.body.appendChild(dlg);
    var h = dlg.querySelector('.jh'), n = dlg.querySelector('.jn'), c = dlg.querySelector('.jc'), go = dlg.querySelector('.rsend'), err = dlg.querySelector('.jerr');
    var ready = function () { go.disabled = !(c.checked && /^[a-zA-Z0-9_-]{3,30}$/.test(h.value.trim().replace(/^@/, ''))); };
    h.addEventListener('input', ready); c.addEventListener('change', ready); ready();
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });
    dlg.querySelector('.jlater').addEventListener('click', function () { try { sessionStorage.setItem('vane.joinskip', '1'); } catch (e) { /* asks again next time */ } dlg.close(); });
    dlg.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      go.disabled = true; err.textContent = '';
      Vane.api('POST', '/api/feed/join', { handle: h.value.trim().replace(/^@/, ''), name: n.value.trim(), terms: c.checked }, { noRedirect: true }).then(function (r) {
        if (!r.ok) { err.textContent = (r.data && r.data.error) || 'Could not join. Try again.'; ready(); return; }
        dlg.close();
        toast('ok', 'Welcome, @' + r.data.handle);
      });
    });
    dlg.showModal();
    (have ? n : h).focus();
  }

  // ───────────────────────── writing a post: text, one picture, now or at a time (POST /api/feed/compose, POST /api/feed/upload) ──────────────
  var POST_MAX = 1000;
  function openCompose() {
    if (document.querySelector('.wdlg')) return;
    var dlg = document.createElement('dialog');
    if (!dlg.showModal) return;
    dlg.className = 'rdlg acct wdlg';
    dlg.setAttribute('aria-label', 'Write a post');
    dlg.innerHTML = '<form method="dialog"><h3>New post</h3>' +
      '<textarea class="wt" maxlength="' + POST_MAX + '" placeholder="What is happening?" aria-label="Post text"></textarea>' +
      '<img class="wpic" alt="" hidden />' +
      '<div class="wrow"><label class="wfile"><input class="wf" type="file" accept="image/jpeg,image/png,image/webp" hidden /><span class="rcancel wpick" role="button" tabindex="0">Add picture</span></label>' +
      '<button type="button" class="rcancel wrm" hidden>Remove</button><span class="wcnt"></span></div>' +
      '<div class="wrow"><label class="wfile">Publish at (optional)</label><input class="wa" type="datetime-local" aria-label="Publish at" /></div>' +
      '<p class="jerr" role="alert"></p>' +
      '<div class="rrow"><button type="button" class="rcancel wclose">Cancel</button><button type="submit" class="rsend" disabled>Post</button></div></form>';
    document.body.appendChild(dlg);
    var t = dlg.querySelector('.wt'), f = dlg.querySelector('.wf'), pic = dlg.querySelector('.wpic'), rm = dlg.querySelector('.wrm'), cnt = dlg.querySelector('.wcnt');
    var at = dlg.querySelector('.wa'), err = dlg.querySelector('.jerr'), go = dlg.querySelector('.rsend'), pick = dlg.querySelector('.wpick');
    var media = '', busy = false;
    var ready = function () { var n = t.value.trim().length; cnt.textContent = n + '/' + POST_MAX; go.disabled = busy || !n; };
    t.addEventListener('input', ready); ready();
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });
    dlg.querySelector('.wclose').addEventListener('click', function () { dlg.close(); });
    pick.addEventListener('click', function () { f.click(); });
    pick.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f.click(); } });
    rm.addEventListener('click', function () { media = ''; pic.hidden = true; rm.hidden = true; pick.hidden = false; f.value = ''; });
    f.addEventListener('change', function () {
      var file = f.files && f.files[0];
      if (!file) return;
      busy = true; err.textContent = ''; pick.textContent = 'Uploading…'; ready();
      Vane.uploadFile(file, null, '/api/feed/upload').promise.then(function (r) {
        busy = false; pick.textContent = 'Add picture';
        if (!r.ok) { err.textContent = r.error || 'Could not upload the picture.'; f.value = ''; ready(); return; }
        media = r.url; pic.src = r.url; pic.hidden = false; rm.hidden = false; pick.hidden = true; ready();
      });
    });
    dlg.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var body = { content: t.value.trim() };
      if (media) body.mediaUrl = media;
      if (at.value) { var d = new Date(at.value); if (isNaN(d.getTime())) { err.textContent = 'Check the time.'; return; } body.scheduledAt = d.toISOString(); }
      go.disabled = true; err.textContent = '';
      Vane.api('POST', '/api/feed/compose', body, { noRedirect: true }).then(function (r) {
        if (!r.ok) {
          if (r.data && r.data.code === 'no_profile') { dlg.close(); openJoin(''); return; }
          err.textContent = (r.data && r.data.error) || 'Could not post. Try again.'; ready(); return;
        }
        dlg.close();
        toast('ok', body.scheduledAt ? 'Scheduled.' : 'Posted. It appears in the feed in a minute.');
      });
    });
    dlg.showModal();
    t.focus();
  }
  $('wBtn').addEventListener('click', openCompose);

  // ── the tabs of the home feed: All, or only the authors you follow
  var ftabs = $('ftabs'), trendBox = $('trending');
  function paintTabs() {
    Array.prototype.forEach.call(ftabs.querySelectorAll('.ftab'), function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === TAB)); });
    var sub = $('sub');
    if (sub) sub.textContent = TAB === 'following' ? 'Newest from the authors you follow' : 'Newest from every author';
    trendBox.style.display = TAB === 'following' ? 'none' : '';
  }
  function switchTab(t) {
    if (t === TAB) return;
    if (t === 'following' && ME === false) { askLogin('follow'); return; }
    TAB = t;
    try { history.replaceState(null, '', t === 'following' ? '?tab=following' : location.pathname); } catch (e) { /* the address stays as it was */ }
    paintTabs();
    reloadFeed();
  }
  /** Start the list again from the top (a new tab, or a person was blocked or unblocked); an answer still on its way for the old list is dropped. */
  function reloadFeed() {
    GEN++;
    loading = false; done = false; next = null; P = {}; ORDER = []; LIVE.newest = 0; LIVE.busy = false; liveStop();
    list.innerHTML = '<div class="skel" aria-hidden="true"><i class="c"></i><span class="l"><i></i><i></i><i></i></span></div><div class="skel" aria-hidden="true"><i class="c"></i><span class="l"><i></i><i></i><i></i></span></div>';
    more.hidden = true;
    window.scrollTo(0, 0);
    load(true);
  }
  if (HOME) {
    ftabs.hidden = false;
    paintTabs();
    ftabs.addEventListener('click', function (e) { var b = e.target.closest('.ftab'); if (b) switchTab(b.getAttribute('data-tab')); });
    ftabs.addEventListener('keydown', function (e) {   // arrow keys move between the two tabs, like any tab list
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      var t = TAB === 'all' ? 'following' : 'all';
      switchTab(t);
      $(t === 'all' ? 'tabAll' : 'tabFol').focus();
    });
  }

  // ── the Follow button on an author's page (PUT /api/follows, the same as on the public profile)
  var folBtn = $('aFollow'), FOL = { on: false, busy: false, handle: null, self: false };
  function folPaint() {
    folBtn.textContent = FOL.on ? 'Following' : 'Follow';
    folBtn.setAttribute('aria-pressed', String(FOL.on));
  }
  async function folSetup(handle) {
    if (FOL.handle === handle) return;
    FOL.handle = handle; FOL.on = false; FOL.self = false; folBtn.hidden = false; folPaint();
    var r = await Vane.api('GET', '/api/follows?handle=' + encodeURIComponent(handle), undefined, { noRedirect: true });
    if (FOL.handle !== handle) return;
    if (r.status === 401) { ME = false; return; }   // a guest sees the button and gets the sheet when pressing it
    if (!r.ok || !r.data) return;
    if (r.data.self) { FOL.self = true; folBtn.hidden = true; return; }
    FOL.on = !!r.data.following; folPaint();
  }
  // ── the Block button next to it (PUT /api/blocks): the person's posts and comments leave your feed, the follow ends. A second tap inside 4 seconds confirms.
  var blkBtn = $('aBlock'), BLK = { on: false, busy: false, handle: null, arm: 0 };
  function blkPaint() {
    window.clearTimeout(BLK.arm); BLK.arm = 0; blkBtn.removeAttribute('data-arm');
    blkBtn.textContent = BLK.on ? 'Blocked' : 'Block';
    blkBtn.setAttribute('aria-pressed', String(BLK.on));
    blkBtn.title = BLK.on ? 'Press to unblock @' + BLK.handle : 'Block @' + BLK.handle;
    folBtn.hidden = BLK.on || FOL.self;
  }
  async function blkSetup(handle) {
    if (BLK.handle === handle) return;
    BLK.handle = handle; BLK.on = false; blkBtn.hidden = false; blkPaint();
    var r = await Vane.api('GET', '/api/blocks?handle=' + encodeURIComponent(handle), undefined, { noRedirect: true });
    if (BLK.handle !== handle) return;
    if (r.status === 401) { ME = false; return; }
    if (!r.ok || !r.data) return;
    if (r.data.self) { blkBtn.hidden = true; return; }
    BLK.on = !!r.data.blocked; blkPaint();
  }
  blkBtn.addEventListener('click', async function () {
    if (ME === false) { askLogin('block'); return; }
    if (BLK.busy || !BLK.handle) return;
    if (!BLK.on && !BLK.arm) {   // first tap: ask again
      blkBtn.textContent = 'Tap again to block'; blkBtn.setAttribute('data-arm', '1');
      BLK.arm = window.setTimeout(blkPaint, 4000);
      return;
    }
    BLK.busy = true;
    var want = !BLK.on;
    var r = await Vane.api('PUT', '/api/blocks', { handle: BLK.handle, block: want }, { noRedirect: true });
    BLK.busy = false;
    if (r.status === 401) { blkPaint(); login('block'); return; }
    if (!r.ok) { blkPaint(); toast('err', (r.data && r.data.error) || 'Could not do that. Try again.'); return; }
    BLK.on = want;
    if (want) { FOL.on = false; folPaint(); }
    blkPaint();
    toast('ok', want ? 'You blocked @' + BLK.handle + '. Their posts are hidden.' : 'You unblocked @' + BLK.handle);
    reloadFeed();
  });

  folBtn.addEventListener('click', async function () {
    if (ME === false) { askLogin('follow'); return; }
    if (FOL.busy || !FOL.handle) return;
    FOL.busy = true;
    var want = !FOL.on;
    var r = await Vane.api('PUT', '/api/follows', { handle: FOL.handle, follow: want }, { noRedirect: true });
    FOL.busy = false;
    if (r.status === 401) { login('follow'); return; }
    if (!r.ok && r.data && r.data.code === 'profile_required') { openJoin(''); return; }
    if (!r.ok) { toast('err', r.error || 'Could not do that. Try again.'); return; }
    FOL.on = want; folPaint();
    toast('ok', want ? 'You follow @' + FOL.handle : 'You unfollowed @' + FOL.handle);
  });

  // is anybody signed in? (a guest gets the sheet at once; until this answers, an action is sent and a 401 ends in the same sheet)
  Vane.api('GET', '/api/auth/me', undefined, { noRedirect: true }).then(function (r) { ME = r.status === 401 ? false : (r.ok ? true : null); if (ME) { $('acctBtn').hidden = false; $('wBtn').hidden = false; checkJoin(); } });
  if (TAG !== null) tagHeader(); else if (AUTHOR !== null) authorHeader(null); else trending();
  if (TAG === false || AUTHOR === false) { list.innerHTML = ''; done = true; route(); } else load(true).then(route);
})();
