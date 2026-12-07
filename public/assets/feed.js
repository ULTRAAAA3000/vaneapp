/**
 * Vane Feed (feed.vaneapp.dev): the newest public posts of every live profile, one stream, newest first.
 * Data: GET /api/feed (limit, before). Likes: POST /api/profile/like. Both already used by the profile page's own feed.
 * Replies open in an animated thread (Ctrl/Cmd+Enter sends, Esc closes); likes, replies and reposts roll their counters.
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
  var BUBBLE = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';
  var REPOST = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';
  var DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  var DT = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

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
      '<div class="bar">' +
        '<button type="button" class="like' + (p.liked ? ' on' : '') + '" aria-pressed="' + (p.liked ? 'true' : 'false') + '" aria-label="' + (p.liked ? 'Remove your like' : 'Like') + '"><span class="ic">' + HEART + '</span><span class="n">' + (p.likes > 0 ? p.likes : '') + '</span></button>' +
        '<button type="button" class="cbtn" aria-expanded="false" aria-label="Comments"><span class="ic">' + BUBBLE + '</span><span class="n">' + (p.comments > 0 ? p.comments : '') + '</span></button>' +
        '<button type="button" class="repost' + (p.reposted ? ' on' : '') + '" aria-pressed="' + (p.reposted ? 'true' : 'false') + '" aria-label="' + (p.reposted ? 'Undo repost' : 'Repost') + '"><span class="ic">' + REPOST + '</span><span class="n">' + (p.reposts > 0 ? p.reposts : '') + '</span></button>' +
      '</div>' +
      '<div class="thread" aria-hidden="true"><div class="tin"></div></div>' +
    '</div>';
    H.fill(art.querySelector('.txt'), p.content);   // text nodes and #tag links, never HTML: CSS white-space:pre-wrap keeps the line breaks
    return art;
  }

  // ───────────────────────── motion helpers ─────────────────────────
  var REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var FINE = window.matchMedia && matchMedia('(pointer: fine)').matches;

  /** Set a counter; the number rolls up when it grows and down when it shrinks. */
  function setCount(el, n) {
    var nextText = n > 0 ? String(n) : '';
    var prev = el.textContent;
    if (prev === nextText) return;
    el.textContent = nextText;
    if (REDUCED) return;
    el.classList.remove('roll-up', 'roll-down');
    void el.offsetWidth;
    el.classList.add(Number(nextText || 0) >= Number(prev || 0) ? 'roll-up' : 'roll-down');
  }

  /** Replay a one-shot CSS animation class on a button. */
  function play(el, cls) {
    if (REDUCED) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  // ───────────────────────── comments ─────────────────────────
  var threads = {};   // postId -> { loaded, next, busy }

  function commentEl(c, o) {
    o = o || {};
    var who = esc(c.name);
    var av = c.avatarUrl
      ? '<img class="cav" src="' + esc(c.avatarUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
      : '<span class="cav ph" aria-hidden="true">' + esc(c.name.slice(0, 1).toUpperCase()) + '</span>';
    var when = DT.format(new Date(c.createdAt * 1000));
    var nameHtml = c.handle ? '<a href="' + esc(Vane.profileUrl(c.handle)) + '"><b>' + who + '</b></a> <small>@' + esc(c.handle) + '</small>' : '<b>' + who + '</b>';
    var row = document.createElement('div');
    row.className = 'c' + (o.enter ? ' enter fresh' : ' show');
    row.dataset.id = c.id;
    if (o.index) row.style.setProperty('--i', String(Math.min(o.index, 8)));
    row.innerHTML = '<div class="ci"><span class="cl">' + av + '</span><div class="cb"><div class="ch">' + nameHtml + '<small>· ' + esc(when) + '</small>' + (c.mine ? '<button type="button" class="cdel" aria-label="Delete this reply">Delete</button>' : '') + '</div><p class="ctxt"></p></div></div>';
    row.querySelector('.ctxt').textContent = c.body;
    return row;
  }

  function threadBox(art) { return art.querySelector('.thread'); }
  function threadIn(art) { return art.querySelector('.thread .tin'); }

  function fit(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(140, textarea.scrollHeight + 2) + 'px';
  }

  function syncComposer(form) {
    var ta = form.querySelector('.ctext');
    var send = form.querySelector('.csend');
    var cnt = form.querySelector('.ccount');
    var left = 280 - ta.value.length;
    var has = ta.value.trim().length > 0;
    if (!send.classList.contains('busy')) send.disabled = !has;
    cnt.textContent = String(left);
    cnt.classList.toggle('show', left <= 60);
    cnt.classList.toggle('low', left <= 20 && left > 0);
    cnt.classList.toggle('out', left <= 0);
  }

  function renderComposer(inner) {
    var form = document.createElement('div');
    form.className = 'cform';
    form.innerHTML = '<div class="cfield"><textarea class="ctext" maxlength="280" placeholder="Post your reply" rows="1" aria-label="Write a comment"></textarea><span class="ccount" aria-hidden="true"></span></div><button type="button" class="csend" disabled>Reply</button>';
    inner.insertBefore(form, inner.firstChild);
    syncComposer(form);
    return form;
  }

  function skeletonRows() {
    var one = '<div class="cskel" aria-hidden="true"><i class="a"></i><span class="l"><i></i><i></i></span></div>';
    return one + one;
  }

  async function loadThread(art, postId, more) {
    var inner = threadIn(art);
    var st = threads[postId] = threads[postId] || { loaded: false, next: null, busy: false };
    if (st.busy) return;
    st.busy = true;
    var list = inner.querySelector('.clist');
    if (!list) { list = document.createElement('div'); list.className = 'clist'; inner.appendChild(list); }
    var oldMore = inner.querySelector('.cmore');
    if (more && oldMore) { oldMore.disabled = true; oldMore.textContent = 'Loading…'; }
    if (!more) list.innerHTML = skeletonRows();
    var q = '/api/profile/comments?postId=' + encodeURIComponent(postId) + '&limit=10' + (more && st.next ? '&before=' + encodeURIComponent(st.next) : '');
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    st.busy = false;
    if (oldMore) oldMore.remove();
    if (!r.ok || !r.data) {
      if (!more) list.innerHTML = '<p class="cnone">Could not load replies.</p>';
      else {
        var again = document.createElement('button');
        again.type = 'button'; again.className = 'cmore'; again.textContent = 'Could not load. Try again';
        again.addEventListener('click', function () { loadThread(art, postId, true); });
        inner.appendChild(again);
      }
      return;
    }
    var cs = r.data.comments || [];
    st.next = r.data.next; st.loaded = true;
    if (!more) list.innerHTML = '';
    var none = list.querySelector('.cnone'); if (none) none.remove();
    if (!cs.length && !more) list.innerHTML = '<p class="cnone">No replies yet. Be the first.</p>';
    cs.forEach(function (c, i) { list.appendChild(commentEl(c, { index: i + 1 })); });
    if (st.next) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'cmore'; btn.textContent = 'Show more replies';
      btn.addEventListener('click', function () { loadThread(art, postId, true); });
      inner.appendChild(btn);
    }
  }

  function toggleThread(art, force) {
    var btn = art.querySelector('.cbtn');
    var box = threadBox(art);
    var inner = threadIn(art);
    var postId = art.dataset.id;
    var open = typeof force === 'boolean' ? force : !box.classList.contains('open');
    box.classList.toggle('open', open);
    box.setAttribute('aria-hidden', open ? 'false' : 'true');
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) play(btn, 'pop');
    if (!open) return;
    var form = inner.querySelector('.cform') || renderComposer(inner);
    if (!threads[postId] || !threads[postId].loaded) loadThread(art, postId, false);
    if (FINE) setTimeout(function () { var ta = form.querySelector('.ctext'); if (ta && box.classList.contains('open')) ta.focus({ preventScroll: true }); }, 120);
  }

  async function sendComment(art, form) {
    var postId = art.dataset.id;
    var textarea = form.querySelector('.ctext');
    var btn = form.querySelector('.csend');
    var body = textarea.value.trim();
    if (!body || btn.classList.contains('busy')) return;
    textarea.readOnly = true; btn.disabled = true; btn.classList.add('busy');
    var r = await Vane.api('POST', '/api/profile/comments', { postId: postId, body: body }, { noRedirect: true });
    textarea.readOnly = false; btn.classList.remove('busy');
    if (r.status === 401) { syncComposer(form); login(); return; }
    if (!r.ok || !r.data) { syncComposer(form); Vane.toast && Vane.toast('err', (r.data && r.data.error) || 'Could not post the reply.'); return; }
    textarea.value = ''; fit(textarea); syncComposer(form);
    var list = threadIn(art).querySelector('.clist');
    if (list) {
      var empty = list.querySelector('.cnone'); if (empty) empty.remove();
      var row = commentEl(r.data.comment, { enter: true });
      list.insertBefore(row, list.firstChild);
      void row.offsetWidth;
      row.classList.remove('enter');
      setTimeout(function () { row.classList.remove('fresh'); }, 1700);
    }
    setCount(art.querySelector('.cbtn .n'), r.data.count);
  }

  async function removeComment(art, row) {
    if (row.classList.contains('leave')) return;
    var id = row.dataset.id;
    row.style.opacity = '.5';
    var r = await Vane.api('DELETE', '/api/profile/comments/' + encodeURIComponent(id), undefined, { noRedirect: true });
    if (!r.ok) { row.style.opacity = ''; Vane.toast && Vane.toast('err', 'Could not delete the reply.'); return; }
    var list = row.parentNode;
    var gone = false;
    function finish() {
      if (gone) return;
      gone = true;
      row.remove();
      if (list && !list.querySelector('.c') && !list.querySelector('.cnone')) list.innerHTML = '<p class="cnone">No replies yet. Be the first.</p>';
    }
    row.style.opacity = '';
    row.classList.remove('show', 'fresh');
    row.classList.add('leave');
    setTimeout(finish, REDUCED ? 0 : 340);
    setCount(art.querySelector('.cbtn .n'), r.data && r.data.count > 0 ? r.data.count : 0);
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
    var cbtn = e.target.closest && e.target.closest('.cbtn');
    if (cbtn) { toggleThread(cbtn.closest('.post')); return; }
    var send = e.target.closest && e.target.closest('.csend');
    if (send) { sendComment(send.closest('.post'), send.closest('.cform')); return; }
    var del = e.target.closest && e.target.closest('.cdel');
    if (del) { removeComment(del.closest('.post'), del.closest('.c')); return; }
    var rb = e.target.closest && e.target.closest('.repost');
    if (rb) {
      var rart = rb.closest('.post');
      var rid = rart.dataset.id;
      var rwas = rb.classList.contains('on');
      var rwant = !rwas;
      var rn = rb.querySelector('.n');
      var rbefore = Number(rn.textContent || '0');
      function rpaint(on) {
        rb.classList.toggle('on', on);
        rb.setAttribute('aria-pressed', on ? 'true' : 'false');
        rb.setAttribute('aria-label', on ? 'Undo repost' : 'Repost');
      }
      rpaint(rwant);
      if (rwant) play(rb, 'burst'); else rb.classList.remove('burst');
      setCount(rn, rbefore + (rwant ? 1 : -1));
      rb.disabled = true;
      Vane.api('POST', '/api/profile/repost', { postId: rid, reposted: rwant }, { noRedirect: true }).then(function (r) {
        rb.disabled = false;
        if (r.status === 401) { rpaint(rwas); rb.classList.remove('burst'); setCount(rn, rbefore); login(); return; }
        if (r.ok && r.data) {
          rpaint(r.data.reposted);
          setCount(rn, r.data.count);
        } else {
          rpaint(rwas); rb.classList.remove('burst'); setCount(rn, rbefore);
          Vane.toast && Vane.toast('err', (r.data && r.data.error) || 'Could not save the repost.');
        }
      });
      return;
    }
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
    var before = Number(n.textContent || '0');
    setCount(n, before + (want ? 1 : -1));
    b.disabled = true;
    Vane.api('POST', '/api/profile/like', { postId: id, liked: want }, { noRedirect: true }).then(function (r) {
      b.disabled = false;
      if (r.status === 401) { b.classList.toggle('on', was); setCount(n, before); login(); return; }
      if (r.ok && r.data) {
        b.classList.toggle('on', r.data.liked);
        setCount(n, r.data.count);
      }
    });
  });

  list.addEventListener('input', function (e) {
    var ta = e.target;
    if (!ta.classList || !ta.classList.contains('ctext')) return;
    fit(ta);
    syncComposer(ta.closest('.cform'));
  });

  list.addEventListener('keydown', function (e) {
    var ta = e.target;
    if (!ta.classList || !ta.classList.contains('ctext')) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendComment(ta.closest('.post'), ta.closest('.cform')); return; }
    if (e.key === 'Escape') { var art = ta.closest('.post'); toggleThread(art, false); art.querySelector('.cbtn').focus(); }
  });

  new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting) load(false);
  }, { rootMargin: '600px 0px' }).observe(sentinel);
  more.addEventListener('click', function () { load(false); });

  if (TAG !== null) tagHeader(); else trending();
  if (TAG === false) { list.innerHTML = ''; done = true; } else load(true);
})();
