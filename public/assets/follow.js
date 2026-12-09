/**
 * The Follow button on a public page (vaneapp.dev/@handle, lib/publicprofile.ts). The page is cached and has no other script, so this
 * one asks GET /api/follows?handle= who is looking: signed out, the button stays a link to the sign-in page; on your own page it
 * becomes "Edit profile"; otherwise it follows and unfollows through PUT /api/follows and keeps the follower count fresh.
 * Once you follow someone the button says "Unfollow" and a "Message" button appears next to it (it opens /messages?to=handle, where you
 * ask them to chat). Message is hidden only where the chat is switched off on purpose (the module is off, or locked for Beta accounts);
 * a chat that just has not had its database update yet still shows the button, and /messages then says it is not available.
 * The follows answer also tells us a signed-in author is looking at somebody else's page, so it also sends POST /api/activity/visit once (the
 * page is cached and sees nobody): that is how "visited your profile" shows in the owner's Activity (lib/chatactivity.ts).
 * The same answer settles what is about the viewer: somebody who has a profile is not invited to create one (#cta) and does not meet
 * themselves among the Similar authors (.sc[data-h]).
 */
(function () {
  'use strict';
  var btn = document.getElementById('fbtn');
  var stat = document.getElementById('fol');
  var msg = document.getElementById('fmsg');
  var mbtn = document.getElementById('mbtn');
  if (!btn || !stat || !msg) return;
  var handle = btn.getAttribute('data-handle');
  var state = null;   // null = signed out (or not asked yet): the button is just a link
  var count = null;   // the follower count as shown, to tell when it changes
  var chatOn = null;  // null = not asked yet, then true / false: is the chat switched on?

  function call(method, url, body) {
    return fetch(url, {
      method: method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data }; });
    });
  }
  // The page is the same for everybody (and cached), so what is about the person looking is settled here: somebody who already has a profile is
  // not invited to create one, and does not meet themselves among the Similar authors.
  function forYou(d) {
    var flag = document.getElementById('rflag');
    if (flag && d.me && String(d.me).toLowerCase() === String(handle).toLowerCase()) flag.hidden = true;   // nobody reports themselves
    var cta = document.getElementById('cta');
    if (d.hasProfile && cta) cta.hidden = true;
    if (!d.me) return;
    var sim = document.getElementById('simsec');
    if (!sim) return;
    var me = String(d.me).toLowerCase(), cards = sim.querySelectorAll('.sc');   // compared as text, not put into a selector: handles may hold _ and .
    for (var i = 0; i < cards.length; i++) if (cards[i].getAttribute('data-h') === me) cards[i].remove();
    if (!sim.querySelector('.sc')) sim.hidden = true;
  }
  function say(text) { msg.hidden = !text; msg.textContent = text || ''; }
  function paintCount(n) {
    if (typeof n !== 'number') return;
    var b = stat.querySelector('b'), changed = count !== null && count !== n;
    count = n;
    stat.hidden = n < 1;
    b.textContent = n.toLocaleString('en-US');
    if (changed) { b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); }   // the number ticks over
    stat.querySelector('span').textContent = n === 1 ? 'follower' : 'followers';
  }
  function paintButton() {
    if (!state) return;
    btn.textContent = state.following ? 'Unfollow' : 'Follow';
    btn.className = 'btn' + (state.following ? ' on' : '');
    paintMessage();
  }
  /** The Message button: only for people you follow, and not where the chat is switched off on purpose. */
  function paintMessage() {
    if (!mbtn) return;
    if (!state || !state.following) { mbtn.hidden = true; return; }
    if (chatOn === null) {
      chatOn = false;
      call('GET', '/api/messages/unread').then(function (r) {
        var code = r.data && r.data.code;
        chatOn = r.status === 200 ? !!(r.data && r.data.ok) : !(r.status === 403 || code === 'module_disabled' || code === 'not_in_beta');
        paintMessage();
      }).catch(function () { /* stays hidden */ });
      return;
    }
    mbtn.hidden = !chatOn;
  }

  /** Tells the server this signed-in author opened the page (once; a tab opened in the background waits until it is looked at). It never matters to the page. */
  function visited() {
    var send = function () { call('POST', '/api/activity/visit', { handle: handle }).catch(function () { /* nothing to do */ }); };
    if (!document.visibilityState || document.visibilityState === 'visible') { send(); return; }
    document.addEventListener('visibilitychange', function once() {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', once);
      send();
    });
  }

  /** Follow and unfollow answer at once: the button and the count change the moment you press, and are put back if the server says no. */
  btn.addEventListener('click', function (e) {
    if (!state) return;   // signed out: follow the link to the sign-in page
    e.preventDefault();
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    say('');
    var was = { following: state.following, count: count };
    state.following = !was.following; paintButton();
    if (count !== null) paintCount(Math.max(0, count + (state.following ? 1 : -1)));
    var undo = function () { state.following = was.following; paintButton(); if (was.count !== null) paintCount(was.count); };
    call('PUT', '/api/follows', { handle: handle, follow: state.following }).then(function (r) {
      btn.removeAttribute('aria-busy');
      if (r.data && r.data.ok) { state.following = r.data.following; paintButton(); paintCount(r.data.followers); return; }
      undo();
      if (r.data && r.data.code === 'profile_required') { msg.hidden = false; msg.innerHTML = 'Create your public profile first, then you can follow authors. <a href="/profile">Set it up</a>'; return; }
      say((r.data && r.data.error) || 'Could not follow. Please try again.');
    }).catch(function () { btn.removeAttribute('aria-busy'); undo(); say('Could not follow. Please try again.'); });
  });

  call('GET', '/api/follows?handle=' + encodeURIComponent(handle)).then(function (r) {
    if (r.status !== 200 || !r.data || !r.data.ok) return;   // 401 = signed out
    paintCount(r.data.followers);
    forYou(r.data);
    if (r.data.self) { btn.textContent = 'Edit profile'; btn.href = '/profile'; return; }
    state = { following: !!r.data.following };
    btn.removeAttribute('href');
    btn.setAttribute('role', 'button');
    btn.tabIndex = 0;
    paintButton();
    visited();
  }).catch(function () { /* the link to the sign-in page keeps working */ });
})();
