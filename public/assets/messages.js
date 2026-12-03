/**
 * The /messages page: your chats on the left, the open conversation on the right (one at a time on a phone).
 *
 * Data: GET /api/messages (the chats), GET /api/messages?with=handle (the screen for /messages?to=handle), POST /api/messages (ask to chat),
 * GET|POST|PUT /api/messages/:id (read, send, accept / decline / block / unblock / report). The rules are in functions/api/lib/chat.ts:
 * you can only ask someone you follow, they accept, and until then you can send one intro message. Text only, no emoji.
 * Activity is pinned first in the list (like Inbox → Activity in TikTok) and has its own screen: who followed you, liked a post of your profile or
 * visited it (GET /api/activity, filters All / Visitors / Followers / Likes, "Follow back", the switch for profile visits); the rules are in
 * functions/api/lib/chatactivity.ts. New messages arrive by asking again every few seconds while the page is in front (no sockets). Everything from the server is
 * put into the page escaped, and a chat always shows the name and @handle of the profile: nobody can rename anybody.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = Vane.esc;
  var POLL_MS = 4000;
  var S = { chats: [], openId: null, chat: null, lastId: 0, firstId: 0, more: false, busy: false, tick: 0, unavailable: false, newTo: null,
            activity: null, actOpen: false, actFilter: 'all', actItems: [], actCursor: null, actMore: false, actOn: true, actBase: 0, actPosted: false };
  var EMOJI = null;
  try { EMOJI = new RegExp('\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\u20E3', 'u'); } catch (e) { /* an old browser: the server checks anyway */ }

  var media = function (key) { return key ? '/api/media/' + encodeURIComponent(key) : ''; };
  var shown = function (p) { return p.name || (p.handle ? '@' + p.handle : 'Deleted profile'); };
  var avatar = function (p, cls) {
    var style = p.avatarKey ? ' style="background-image:url(' + esc(media(p.avatarKey)) + ')"' : '';
    return '<span class="ms-av' + (cls ? ' ' + cls : '') + '"' + style + ' aria-hidden="true">' + (p.avatarKey ? '' : esc((shown(p).replace(/^@/, '').charAt(0) || '·').toUpperCase())) + '</span>';
  };
  var profileUrl = function (handle) { return Vane.siteHome().replace(/\/$/, '') + '/@' + encodeURIComponent(handle); };

  // ───────────────────────── time ─────────────────────────
  function hhmm(ts) { return new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function dayKey(ts) { var d = new Date(ts * 1000); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
  function dayLabel(ts) {
    var now = Date.now() / 1000;
    if (dayKey(ts) === dayKey(now)) return 'Today';
    if (dayKey(ts) === dayKey(now - 86400)) return 'Yesterday';
    return new Date(ts * 1000).toLocaleDateString([], { month: 'short', day: 'numeric', year: new Date(ts * 1000).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }
  function short(ts) {
    var now = Date.now() / 1000;
    return dayKey(ts) === dayKey(now) ? hhmm(ts) : new Date(ts * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  // ───────────────────────── the list ─────────────────────────
  function preview(c) {
    if (c.blocked === 'you') return 'Blocked';
    if (c.status === 'declined') return 'Request declined';
    if (c.last) return (c.last.mine ? 'You: ' : '') + c.last.body.replace(/\s+/g, ' ');
    return c.status === 'pending' ? (c.role === 'requester' ? 'Request sent' : 'Wants to chat') : 'No messages yet';
  }
  function item(c) {
    var tag = c.status === 'pending' ? (c.role === 'recipient' ? '<span class="ms-tag req">Request</span>' : '<span class="ms-tag">Waiting</span>') : '';
    var dot = c.unread ? '<span class="ms-dot" aria-label="' + c.unread + ' unread">' + (c.unread > 9 ? '9+' : c.unread) + '</span>' : '';
    return '<button type="button" class="ms-item' + (c.unread ? ' unread' : '') + '" data-chat="' + esc(c.id) + '"' + (c.id === S.openId ? ' aria-current="true"' : '') + '>' +
      avatar(c.peer) + '<span class="ms-who"><b><span>' + esc(shown(c.peer)) + '</span>' + tag + '</b><small>' + esc(preview(c)) + '</small></span>' + dot + '</button>';
  }
  var ICON = {
    bell: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
    follow: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6"/></svg>',
    like: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z"/></svg>',
    visit: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  };
  var WHAT = { follow: ' started following you', like: ' liked your post', visit: ' visited your profile' };

  /** The first row of the list: Activity, with the number of new entries and the latest one. Nothing while the server has no activity yet. */
  function pinned() {
    var a = S.activity;
    if (!a || !a.enabled) return '';
    var sub = a.latest ? shown(a.latest) + WHAT[a.latest.kind] : 'Followers, likes and profile visits';
    var dot = a.unread ? '<span class="ms-dot" aria-label="' + a.unread + ' new">' + (a.unread >= 99 ? '99+' : a.unread) + '</span>' : '';
    return '<button type="button" class="ms-item' + (a.unread ? ' unread' : '') + '" data-act-open="1"' + (S.actOpen ? ' aria-current="true"' : '') + '>' +
      '<span class="ms-av act" aria-hidden="true">' + ICON.bell + '</span><span class="ms-who"><b><span>Activity</span></b><small>' + esc(sub) + '</small></span>' + dot + '</button>';
  }
  function renderList() {
    var box = $('msList'), top = pinned();
    if (S.unavailable) { box.innerHTML = '<p class="ms-note">Messages are not available right now. Please check back soon.</p>'; return; }
    if (!S.chats.length) { box.innerHTML = top + '<p class="ms-note">No chats yet.<br />Follow an author, open their profile and press <b>Message</b> to ask them to chat.</p>'; return; }
    var requests = S.chats.filter(function (c) { return c.status === 'pending' && c.role === 'recipient'; });
    var rest = S.chats.filter(function (c) { return !(c.status === 'pending' && c.role === 'recipient'); });
    box.innerHTML = top + (requests.length ? '<h2 class="ms-sec">Requests</h2>' + requests.map(item).join('') : '') +
      (rest.length ? (requests.length ? '<h2 class="ms-sec">Chats</h2>' : '') + rest.map(item).join('') : '');
  }
  async function loadList() {
    var r = await Vane.api('GET', '/api/messages');
    if (!r.ok) { if (!S.chats.length) { S.unavailable = true; renderList(); } return r; }
    S.unavailable = false;
    S.chats = r.data.chats || [];
    S.activity = r.data.activity || null;
    renderList();
    // something new arrived while Activity is on the screen: show it (and tell the server it was seen again)
    if (S.actOpen && S.activity && S.activity.unread > 0) { S.actPosted = false; loadActivity(false); }
    return r;
  }

  // ───────────────────────── views ─────────────────────────
  function view(name) {   // 'list' | 'chat' (phones show one of them)
    $('ms').setAttribute('data-view', name);
  }
  function show(which) {   // which of the three right-hand screens
    $('msEmpty').hidden = which !== 'empty';
    $('msNew').hidden = which !== 'new';
    $('msChat').hidden = which !== 'chat';
    $('msAct').hidden = which !== 'act';
    S.actOpen = which === 'act';
  }
  function home() {
    S.openId = null; S.chat = null; S.newTo = null;
    show('empty'); view('list'); renderList();
    try { history.replaceState(null, '', '/messages'); } catch (e) { /* fine */ }
  }

  // ───────────────────────── Activity ─────────────────────────
  function ago(ts) {
    var d = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (d < 60) return 'now';
    if (d < 3600) return Math.floor(d / 60) + 'm';
    if (d < 86400) return Math.floor(d / 3600) + 'h';
    if (d < 7 * 86400) return Math.floor(d / 86400) + 'd';
    return new Date(ts * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function eventRow(it) {
    var text = '<b>' + esc(shown(it)) + '</b>' + esc(WHAT[it.kind]) + (it.kind === 'visit' && it.visits > 1 ? ' · ' + it.visits + ' visits' : '') +
      '<time datetime="' + new Date(it.at * 1000).toISOString() + '">' + esc(ago(it.at)) + '</time>' +
      (it.kind === 'like' && it.text ? '<q>\u201C' + esc(it.text) + '\u201D</q>' : '');
    var btn = it.kind !== 'follow' ? '' : it.youFollow
      ? '<button type="button" class="ms-fb on" disabled>Following</button>'
      : '<button type="button" class="ms-fb" data-follow="' + esc(it.handle) + '">Follow back</button>';
    return '<div class="ms-ev' + (it.at > S.actBase ? ' new' : '') + '"><a class="ms-ev-main" href="' + esc(profileUrl(it.handle)) + '">' +
      '<span class="ms-avk">' + avatar(it) + '<span class="ms-kind ' + it.kind + '" aria-hidden="true">' + ICON[it.kind] + '</span></span>' +
      '<span class="ms-ev-text">' + text + '</span></a>' + btn + '</div>';
  }
  var EMPTY = {
    all: 'Nothing yet.<br />When someone follows you, likes a post of your profile or visits it, you will see it here.',
    visits: 'Nobody visited your profile in the last 30 days.',
    follows: 'No new followers yet.',
    likes: 'No likes on your posts yet.',
  };
  function paintActivity() {
    var items = S.actItems, html = '', note = $('msActNote');
    var offNote = !S.actOn && (S.actFilter === 'all' || S.actFilter === 'visits');
    note.hidden = !offNote;
    if (offNote) note.innerHTML = 'Profile visits are off. You do not see who visited you, and people you visit do not see you either.<div class="row"><button type="button" class="btn btn-white btn-sm" data-act="visits-on">Turn on</button></div>';
    $('msActVisits').textContent = S.actOn ? 'Turn off profile visits' : 'Turn on profile visits';
    if (!items.length) html = '<p class="ms-note">' + (S.actFilter === 'visits' && !S.actOn ? 'Visitors are hidden while profile visits are off.' : EMPTY[S.actFilter]) + '</p>';
    else {
      var fresh = items.filter(function (i) { return i.at > S.actBase; }), old = items.filter(function (i) { return i.at <= S.actBase; }), day = '';
      if (fresh.length) html += '<h2 class="ms-sec">New</h2>' + fresh.map(eventRow).join('');
      old.forEach(function (i) {
        var k = dayKey(i.at);
        if (k !== day) { html += '<h2 class="ms-sec">' + esc(dayLabel(i.at)) + '</h2>'; day = k; }
        html += eventRow(i);
      });
    }
    if (S.actMore) html += '<div class="ms-more-row"><button type="button" class="ms-more" data-act="actmore">Show more</button></div>';
    $('msActList').innerHTML = html;
  }
  function paintTabs() {
    Array.prototype.forEach.call($('msActTabs').querySelectorAll('[data-filter]'), function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-filter') === S.actFilter)); });
  }
  async function loadActivity(more) {
    var url = '/api/activity?filter=' + S.actFilter + (more && S.actCursor ? '&cursor=' + encodeURIComponent(S.actCursor) : '');
    var r = await Vane.api('GET', url);
    if (!S.actOpen) return;
    if (!r.ok) { $('msActList').innerHTML = '<p class="ms-note">' + esc(r.error || 'Activity is not available right now.') + '</p>'; return; }
    var d = r.data;
    S.actOn = !!(d.visits && d.visits.on);
    if (S.actBase === null) S.actBase = d.seenAt || 0;
    S.actItems = (more ? S.actItems : []).concat(d.items || []);
    S.actCursor = d.cursor || null; S.actMore = !!d.more;
    paintActivity();
    // what was new stays marked on this screen (S.actBase is when it was opened before); the number on the list and on the button goes away
    if (!more && !S.actPosted) {
      S.actPosted = true;
      Vane.api('POST', '/api/activity/seen').then(function (x) { if (x.ok && S.activity) { S.activity.unread = 0; renderList(); } });
    }
  }
  async function openActivity() {
    S.openId = null; S.chat = null; S.newTo = null;
    S.actFilter = 'all'; S.actItems = []; S.actCursor = null; S.actMore = false; S.actPosted = false;
    S.actBase = null;   // set from the first answer: "new" is everything after the last time Activity was opened
    show('act'); view('chat'); paintTabs();
    $('msActList').innerHTML = '<p class="ms-note">Loading…</p>';
    await loadActivity(false);
    renderList();
    try { history.replaceState(null, '', '/messages?activity=1'); } catch (e) { /* fine */ }
  }
  async function followBack(btn) {
    var handle = btn.getAttribute('data-follow');
    btn.disabled = true;
    var r = await Vane.api('PUT', '/api/follows', { handle: handle, follow: true });
    if (!r.ok) {
      btn.disabled = false;
      Vane.toast('err', r.data && r.data.code === 'profile_required' ? 'Create your public profile first, then you can follow authors.' : (r.error || 'Could not follow.'));
      return;
    }
    S.actItems.forEach(function (i) { if (i.handle === handle) i.youFollow = true; });
    paintActivity();
  }
  async function setVisits(on) {
    var r = await Vane.api('PUT', '/api/activity', { showMyVisits: on });
    if (!r.ok) { Vane.toast('err', r.error || 'Could not save.'); return; }
    S.actOn = on;
    Vane.toast('ok', on ? 'Profile visits are on.' : 'Profile visits are off.');
    S.actPosted = true; await loadActivity(false);
  }

  // ───────────────────────── one chat ─────────────────────────
  function bubble(m) {
    return '<div class="ms-b ' + (m.mine ? 'out' : 'in') + '" data-id="' + m.id + '">' + esc(m.body) + '<time datetime="' + new Date(m.at * 1000).toISOString() + '">' + hhmm(m.at) + '</time></div>';
  }
  var lastDay = '';
  function addMessages(list, where) {
    var th = $('msThread'), html = '', day = where === 'append' ? lastDay : '';
    list.forEach(function (m) {
      var k = dayKey(m.at);
      if (k !== day) { html += '<div class="ms-day">' + esc(dayLabel(m.at)) + '</div>'; day = k; }
      html += bubble(m);
    });
    if (where === 'append') lastDay = day;
    if (where === 'prepend') { var h0 = th.scrollHeight; th.insertAdjacentHTML('afterbegin', html); th.scrollTop += th.scrollHeight - h0; }
    else th.insertAdjacentHTML('beforeend', html);
  }
  function atBottom() { var th = $('msThread'); return th.scrollHeight - th.scrollTop - th.clientHeight < 80; }
  function toBottom() { var th = $('msThread'); th.scrollTop = th.scrollHeight; }

  function banner(c) {
    var b = $('msBanner'), n = esc(shown(c.peer)), html = '', warn = false;
    if (c.blocked === 'you') { html = 'You blocked ' + n + '. They cannot write to you.<div class="row"><button type="button" class="btn btn-white btn-sm" data-act="unblock">Unblock</button></div>'; }
    else if (c.blocked === 'them') { warn = true; html = 'You cannot message this person.'; }
    else if (c.status === 'pending' && c.role === 'recipient') {
      html = '<b>' + n + '</b> wants to chat with you. Their message is below. Nothing else can be sent until you accept.<div class="row"><button type="button" class="btn btn-white btn-sm" data-act="accept">Accept</button><button type="button" class="btn btn-ghost btn-sm" data-act="decline">Decline</button></div>';
    } else if (c.status === 'pending') {
      html = c.canSend ? 'Your request is waiting for ' + n + '. You can send <b>one</b> message with it.' : 'Waiting for ' + n + ' to accept your request. You can chat as soon as they do.';
    } else if (c.status === 'declined') { warn = true; html = n + ' declined your request.'; }
    b.hidden = !html; b.className = 'ms-banner' + (warn ? ' warn' : ''); b.innerHTML = html;
  }
  function paintChat(c) {
    S.chat = c;
    var p = c.peer;
    $('msHeadAv').outerHTML = avatar(p, 'sm').replace('class="ms-av sm"', 'id="msHeadAv" class="ms-av sm"');
    $('msHeadName').textContent = shown(p);
    $('msHeadHandle').textContent = p.handle ? '@' + p.handle : '';
    if (p.handle) $('msHead').setAttribute('href', profileUrl(p.handle)); else $('msHead').removeAttribute('href');
    $('msBlock').textContent = c.blocked === 'you' ? 'Unblock' : 'Block';
    $('msBlock').hidden = c.blocked === 'them';
    banner(c);
    $('msForm').hidden = !c.canSend;
    $('msText').placeholder = c.status === 'pending' ? 'Introduce yourself (one message)' : 'Message';
    // the list entry follows the chat
    var i = S.chats.findIndex(function (x) { return x.id === c.id; });
    if (i >= 0) S.chats[i] = c; else S.chats.unshift(c);
  }
  function setErr(text) { var e = $('msErr'); e.hidden = !text; e.textContent = text || ''; }

  async function openChat(id, quiet) {
    var r = await Vane.api('GET', '/api/messages/' + encodeURIComponent(id));
    if (!r.ok) { Vane.toast('err', r.error); if (r.status === 404) home(); return; }
    S.openId = id; S.newTo = null; S.lastId = 0; S.more = !!r.data.more;
    show('chat'); view('chat'); setErr('');
    $('msThread').innerHTML = ''; lastDay = '';
    var msgs = r.data.messages;
    if (r.data.more) $('msThread').innerHTML = '<button type="button" class="ms-more" data-act="older">Show earlier messages</button>';
    addMessages(msgs, 'append');
    S.firstId = msgs.length ? msgs[0].id : 0;
    S.lastId = msgs.length ? msgs[msgs.length - 1].id : 0;
    paintChat(r.data.chat);
    renderList(); toBottom();
    try { history.replaceState(null, '', '/messages?chat=' + encodeURIComponent(id)); } catch (e) { /* fine */ }
    if (!quiet && window.matchMedia && !window.matchMedia('(max-width: 759px)').matches && S.chat.canSend) $('msText').focus();
  }
  async function older() {
    if (!S.openId || S.busy) return;
    S.busy = true;
    var r = await Vane.api('GET', '/api/messages/' + encodeURIComponent(S.openId) + '?before=' + S.firstId);
    S.busy = false;
    if (!r.ok) { Vane.toast('err', r.error); return; }
    var more = $('msThread').querySelector('.ms-more');
    if (more) more.remove();
    var msgs = r.data.messages;
    if (msgs.length) { addMessages(msgs, 'prepend'); S.firstId = msgs[0].id; }
    if (r.data.more) $('msThread').insertAdjacentHTML('afterbegin', '<button type="button" class="ms-more" data-act="older">Show earlier messages</button>');
  }

  async function poll() {
    if (!S.openId) return;
    var r = await Vane.api('GET', '/api/messages/' + encodeURIComponent(S.openId) + '?after=' + S.lastId, undefined, { noRedirect: true });
    if (!r.ok || S.openId === null) return;
    var msgs = r.data.messages;
    if (msgs.length) {
      var stick = atBottom();
      addMessages(msgs, 'append');
      S.lastId = msgs[msgs.length - 1].id;
      if (stick) toBottom();
    }
    paintChat(r.data.chat);
  }

  async function send(e) {
    e.preventDefault();
    if (S.busy || !S.openId) return;
    var box = $('msText'), text = box.value.trim();
    if (!text) return;
    if (EMOJI && EMOJI.test(text.replace(/[\u00A9\u00AE\u2122]/g, ''))) { setErr('Emoji are not supported in chat yet. Please use plain text.'); return; }
    S.busy = true; $('msSend').disabled = true; setErr('');
    var r = await Vane.api('POST', '/api/messages/' + encodeURIComponent(S.openId), { text: text });
    S.busy = false; $('msSend').disabled = false;
    if (!r.ok) { setErr(r.error); if (r.data && r.data.chat) paintChat(r.data.chat); return; }
    box.value = ''; grow();
    addMessages([r.data.message], 'append');
    S.lastId = Math.max(S.lastId, r.data.message.id);
    paintChat(r.data.chat);
    renderList(); toBottom();
    box.focus();
  }
  function grow() { var t = $('msText'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 144) + 'px'; }

  async function action(name, extra) {
    if (!S.openId || S.busy) return;
    S.busy = true;
    var r = await Vane.api('PUT', '/api/messages/' + encodeURIComponent(S.openId), Object.assign({ action: name }, extra || {}));
    S.busy = false;
    if (!r.ok) { Vane.toast('err', r.error); return; }
    if (!r.data.chat) {   // a request you declined leaves your list
      S.chats = S.chats.filter(function (c) { return c.id !== S.openId; });
      Vane.toast('ok', 'Request declined.'); home(); return;
    }
    paintChat(r.data.chat); renderList();
    if (name === 'accept') Vane.toast('ok', 'You can chat now.');
    if (name === 'block') Vane.toast('ok', 'Blocked.');
    if (name === 'report') Vane.toast('ok', 'Thank you. Our team will look at this chat.');
  }

  // ───────────────────────── a new request ─────────────────────────
  async function openNew(handle) {
    var r = await Vane.api('GET', '/api/messages?with=' + encodeURIComponent(handle));
    if (!r.ok) { Vane.toast('err', r.error || 'No such profile.'); home(); return; }
    if (r.data.chat) { await openChat(r.data.chat.id); return; }
    var p = r.data.peer;
    S.openId = null; S.newTo = p.handle;
    show('new'); view('chat');
    var av = $('msNewAv');
    av.style.backgroundImage = p.avatarKey ? 'url(' + media(p.avatarKey) + ')' : '';
    av.textContent = p.avatarKey ? '' : (shown(p).replace(/^@/, '').charAt(0) || '·').toUpperCase();
    $('msNewName').textContent = shown(p);
    var following = !!r.data.following;
    $('msNewForm').hidden = !following; $('msNewFollow').hidden = following;
    $('msNewText').textContent = following
      ? 'Ask ' + shown(p) + ' to chat. They get your request and decide if they accept. Until then you can send one message with it.'
      : 'You can ask to chat with people you follow. Follow ' + shown(p) + ' first, then come back and press Message.';
    $('msNewLink').setAttribute('href', profileUrl(p.handle));
    $('msNewIntro').value = ''; $('msNewErr').hidden = true;
    try { history.replaceState(null, '', '/messages?to=' + encodeURIComponent(p.handle)); } catch (e) { /* fine */ }
  }
  async function sendRequest() {
    if (S.busy || !S.newTo) return;
    var text = $('msNewIntro').value.trim(), err = $('msNewErr');
    err.hidden = true;
    if (EMOJI && EMOJI.test(text.replace(/[\u00A9\u00AE\u2122]/g, ''))) { err.textContent = 'Emoji are not supported in chat yet. Please use plain text.'; err.hidden = false; return; }
    S.busy = true; $('msNewSend').disabled = true;
    var r = await Vane.api('POST', '/api/messages', { handle: S.newTo, text: text });
    S.busy = false; $('msNewSend').disabled = false;
    if (!r.ok) {
      err.innerHTML = esc(r.error || 'Could not send the request.') + (r.data && r.data.code === 'profile_required' ? ' <a href="/profile#edit" class="underline">Set it up</a>' : '');
      err.hidden = false; return;
    }
    await loadList();
    await openChat(r.data.chat.id);
    if (!r.data.existing) Vane.toast('ok', 'Request sent.');
  }

  // ───────────────────────── report dialog ─────────────────────────
  function openReport() { $('msMenu').hidden = true; $('msMenuBtn').setAttribute('aria-expanded', 'false'); $('msNote').value = ''; $('msReportDlg').showModal(); }
  async function sendReport() {
    var dlg = $('msReportDlg');
    $('msReportSend').disabled = true;
    await action('report', { reason: $('msReason').value, note: $('msNote').value });
    $('msReportSend').disabled = false;
    dlg.close();
  }

  // ───────────────────────── wiring ─────────────────────────
  function wire() {
    $('msList').addEventListener('click', function (e) {
      if (e.target.closest('[data-act-open]')) { openActivity(); return; }
      var b = e.target.closest('[data-chat]'); if (b) openChat(b.getAttribute('data-chat'));
    });
    $('msActBack').addEventListener('click', home);
    $('msActTabs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-filter]');
      if (!b || b.getAttribute('data-filter') === S.actFilter) return;
      S.actFilter = b.getAttribute('data-filter'); S.actItems = []; S.actCursor = null; S.actMore = false; S.actPosted = true;
      paintTabs(); $('msActList').innerHTML = '<p class="ms-note">Loading…</p>'; loadActivity(false);
    });
    $('msActList').addEventListener('click', function (e) {
      var f = e.target.closest('[data-follow]'); if (f) { followBack(f); return; }
      if (e.target.closest('[data-act="actmore"]')) { S.actPosted = true; loadActivity(true); }
    });
    $('msActNote').addEventListener('click', function (e) { if (e.target.closest('[data-act="visits-on"]')) setVisits(true); });
    $('msActMenuBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      var m = $('msActMenu'); m.hidden = !m.hidden;
      $('msActMenuBtn').setAttribute('aria-expanded', String(!m.hidden));
    });
    $('msActVisits').addEventListener('click', function () { $('msActMenu').hidden = true; $('msActMenuBtn').setAttribute('aria-expanded', 'false'); setVisits(!S.actOn); });
    $('msBack').addEventListener('click', home);
    $('msNewBack').addEventListener('click', home);
    $('msForm').addEventListener('submit', send);
    $('msText').addEventListener('input', grow);
    $('msText').addEventListener('keydown', function (e) {
      // Enter sends, Shift+Enter is a new line (on a phone the Send button does it)
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia && !window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); $('msForm').requestSubmit(); }
    });
    $('msThread').addEventListener('click', function (e) { if (e.target.closest('[data-act="older"]')) older(); });
    $('msBanner').addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (b) action(b.getAttribute('data-act')); });
    $('msNewSend').addEventListener('click', sendRequest);
    $('msMenuBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      var m = $('msMenu'); m.hidden = !m.hidden;
      $('msMenuBtn').setAttribute('aria-expanded', String(!m.hidden));
    });
    document.addEventListener('click', function () {
      $('msMenu').hidden = true; $('msMenuBtn').setAttribute('aria-expanded', 'false');
      $('msActMenu').hidden = true; $('msActMenuBtn').setAttribute('aria-expanded', 'false');
    });
    $('msBlock').addEventListener('click', function () { $('msMenu').hidden = true; action(S.chat && S.chat.blocked === 'you' ? 'unblock' : 'block'); });
    $('msReport').addEventListener('click', openReport);
    $('msReportSend').addEventListener('click', sendReport);
    $('msReportCancel').addEventListener('click', function () { $('msReportDlg').close(); });
    $('msReportDlg').addEventListener('click', function (e) { if (e.target === $('msReportDlg')) $('msReportDlg').close(); });
    // new messages: ask again every few seconds, only while the page is in front
    setInterval(function () {
      if (document.hidden || S.unavailable) return;
      S.tick++;
      if (S.openId) poll();
      if (!S.openId || S.tick % 4 === 0) loadList();
    }, POLL_MS);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !S.unavailable) { loadList(); if (S.openId) poll(); } });
  }

  async function boot() {
    var res = await Vane.api('GET', '/api/auth/me');   // a 401 sends the visitor to the sign-in page
    if (!res.ok) return;
    wire();
    await loadList();
    var q = new URLSearchParams(location.search);
    if (q.get('activity')) await openActivity();
    else if (q.get('chat')) await openChat(q.get('chat'), true);
    else if (q.get('to')) await openNew(q.get('to').toLowerCase());
  }
  boot();
})();
