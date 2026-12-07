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
  var BUBBLE = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';
  var REPOST = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';
  var DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  var DT = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  var next = null;
  var loading = false;
  var done = false;

  function esc(s) { return Vane.esc(s); }
  function bump(el) { if (!el) return; el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }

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
        '<button type="button" class="like' + (p.liked ? ' on' : '') + '" aria-pressed="' + (p.liked ? 'true' : 'false') + '" aria-label="' + (p.liked ? 'Remove your like' : 'Like') + '">' + HEART + '<span class="n">' + (p.likes > 0 ? p.likes : '') + '</span></button>' +
        '<button type="button" class="cbtn" aria-expanded="false" aria-label="Comments">' + BUBBLE + '<span class="n">' + (p.comments > 0 ? p.comments : '') + '</span></button>' +
        '<button type="button" class="repost' + (p.reposted ? ' on' : '') + '" aria-pressed="' + (p.reposted ? 'true' : 'false') + '" aria-label="' + (p.reposted ? 'Undo repost' : 'Repost') + '">' + REPOST + '<span class="n">' + (p.reposts > 0 ? p.reposts : '') + '</span></button>' +
      '</div>' +
      '<div class="thread"><div class="inner"></div></div>' +
    '</div>';
    art.querySelector('.txt').textContent = p.content;   // plain text: CSS white-space:pre-wrap keeps line breaks, no HTML to sanitize
    return art;
  }

  // ───────────────────────── comments ─────────────────────────
  var threads = {};   // postId -> { loaded, next, busy }

  function commentEl(c) {
    var who = esc(c.name);
    var av = c.avatarUrl
      ? '<img class="cav" src="' + esc(c.avatarUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
      : '<span class="cav ph" aria-hidden="true">' + esc(c.name.slice(0, 1).toUpperCase()) + '</span>';
    var when = DT.format(new Date(c.createdAt * 1000));
    var nameHtml = c.handle ? '<a href="' + esc(Vane.profileUrl(c.handle)) + '" style="text-decoration:none;color:inherit"><b>' + who + '</b></a> <small>@' + esc(c.handle) + '</small>' : '<b>' + who + '</b>';
    var row = document.createElement('div');
    row.className = 'c';
    row.dataset.id = c.id;
    row.innerHTML = av + '<div class="cb"><div class="ch">' + nameHtml + '<small>· ' + esc(when) + '</small>' + (c.mine ? '<button type="button" class="cdel">Delete</button>' : '') + '</div><p class="ctxt"></p></div>';
    row.querySelector('.ctxt').textContent = c.body;
    return row;
  }

  function threadBox(art) { return art.querySelector('.thread .inner'); }

  function renderComposer(box) {
    var form = document.createElement('div');
    form.className = 'cform';
    form.innerHTML = '<textarea class="ctext" maxlength="280" placeholder="Post your reply" rows="1" aria-label="Write a comment"></textarea><button type="button" class="csend">Reply</button>';
    box.appendChild(form);
  }

  async function loadThread(art, postId, more) {
    var box = threadBox(art);
    var st = threads[postId] = threads[postId] || { loaded: false, next: null, busy: false };
    if (st.busy) return;
    st.busy = true;
    var list = box.querySelector('.clist');
    if (!list) { list = document.createElement('div'); list.className = 'clist'; box.insertBefore(list, box.firstChild); }
    if (!more) list.innerHTML = '<p class="cnone">Loading…</p>';
    var q = '/api/profile/comments?postId=' + encodeURIComponent(postId) + '&limit=10' + (more && st.next ? '&before=' + encodeURIComponent(st.next) : '');
    var r = await Vane.api('GET', q, undefined, { noRedirect: true });
    st.busy = false;
    var oldMore = box.querySelector('.cmore'); if (oldMore) oldMore.remove();
    if (!r.ok || !r.data) { list.innerHTML = '<p class="cnone">Could not load replies.</p>'; return; }
    var cs = r.data.comments || [];
    st.next = r.data.next; st.loaded = true;
    if (!more) list.innerHTML = '';
    else { var l = list.querySelector('.cnone'); if (l) l.remove(); }
    if (!cs.length && !more) list.innerHTML = '<p class="cnone">No replies yet.</p>';
    cs.forEach(function (c) { list.appendChild(commentEl(c)); });
    if (st.next) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'cmore'; btn.textContent = 'Show more replies';
      btn.addEventListener('click', function () { loadThread(art, postId, true); });
      box.appendChild(btn);
    }
  }

  function toggleThread(art) {
    var btn = art.querySelector('.cbtn');
    var outer = art.querySelector('.thread');
    var box = threadBox(art);
    var postId = art.dataset.id;
    var open = !outer.classList.contains('open');
    outer.classList.toggle('open', open);
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) return;
    if (!box.querySelector('.cform')) renderComposer(box);
    if (!threads[postId] || !threads[postId].loaded) loadThread(art, postId, false);
  }

  async function sendComment(art, textarea) {
    var postId = art.dataset.id;
    var body = textarea.value.trim();
    if (!body) return;
    var btn = art.querySelector('.cform .csend');
    textarea.disabled = true; btn.disabled = true;
    var r = await Vane.api('POST', '/api/profile/comments', { postId: postId, body: body }, { noRedirect: true });
    textarea.disabled = false; btn.disabled = false;
    if (r.status === 401) { login(); return; }
    if (!r.ok || !r.data) { Vane.toast && Vane.toast('err', (r.data && r.data.error) || 'Could not post the reply.'); return; }
    textarea.value = '';
    var list = threadBox(art).querySelector('.clist');
    var empty = list && list.querySelector('.cnone'); if (empty) empty.remove();
    if (list) list.insertBefore(commentEl(r.data.comment), list.firstChild);
    var n = art.querySelector('.cbtn .n');
    n.textContent = r.data.count > 0 ? r.data.count : '';
    bump(n);
  }

  async function removeComment(art, row) {
    var id = row.dataset.id;
    row.style.transition = 'opacity .2s ease'; row.style.opacity = '.5';
    var r = await Vane.api('DELETE', '/api/profile/comments/' + encodeURIComponent(id), undefined, { noRedirect: true });
    if (!r.ok) { row.style.opacity = ''; return; }
    row.remove();
    var n = art.querySelector('.cbtn .n');
    n.textContent = r.data && r.data.count > 0 ? r.data.count : '';
    bump(n);
    var list = threadBox(art).querySelector('.clist');
    if (list && !list.children.length) list.innerHTML = '<p class="cnone">No replies yet.</p>';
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
    var cbtn = e.target.closest && e.target.closest('.cbtn');
    if (cbtn) { toggleThread(cbtn.closest('.post')); return; }
    var send = e.target.closest && e.target.closest('.csend');
    if (send) { sendComment(send.closest('.post'), send.closest('.cform').querySelector('.ctext')); return; }
    var del = e.target.closest && e.target.closest('.cdel');
    if (del) { removeComment(del.closest('.post'), del.closest('.c')); return; }
    var rb = e.target.closest && e.target.closest('.repost');
    if (rb) {
      var rart = rb.closest('.post');
      var rid = rart.dataset.id;
      var rwas = rb.classList.contains('on');
      var rwant = !rwas;
      rb.classList.toggle('on', rwant);
      rb.classList.remove('pop'); if (rwant) { void rb.offsetWidth; rb.classList.add('pop'); }
      rb.setAttribute('aria-pressed', rwant ? 'true' : 'false');
      rb.setAttribute('aria-label', rwant ? 'Undo repost' : 'Repost');
      var rn = rb.querySelector('.n');
      var rcount = Number(rn.textContent || '0') + (rwant ? 1 : -1);
      rn.textContent = rcount > 0 ? String(rcount) : '';
      rb.disabled = true;
      Vane.api('POST', '/api/profile/repost', { postId: rid, reposted: rwant }, { noRedirect: true }).then(function (r) {
        rb.disabled = false;
        if (r.status === 401) { rb.classList.toggle('on', rwas); rn.textContent = rcount - (rwant ? 1 : -1) > 0 ? String(rcount - (rwant ? 1 : -1)) : ''; login(); return; }
        if (r.ok && r.data) {
          rb.classList.toggle('on', r.data.reposted);
          rn.textContent = r.data.count > 0 ? r.data.count : '';
          bump(rn);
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
    var count = Number(n.textContent || '0') + (want ? 1 : -1);
    n.textContent = count > 0 ? String(count) : '';
    b.disabled = true;
    Vane.api('POST', '/api/profile/like', { postId: id, liked: want }, { noRedirect: true }).then(function (r) {
      b.disabled = false;
      if (r.status === 401) { b.classList.toggle('on', was); n.textContent = count - (want ? 1 : -1) > 0 ? String(count - (want ? 1 : -1)) : ''; login(); return; }
      if (r.ok && r.data) {
        b.classList.toggle('on', r.data.liked);
        n.textContent = r.data.count > 0 ? r.data.count : '';
        bump(n);
      }
    });
  });

  new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting) load(false);
  }, { rootMargin: '600px 0px' }).observe(sentinel);
  more.addEventListener('click', function () { load(false); });

  load(true);
})();
