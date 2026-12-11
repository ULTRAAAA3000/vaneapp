/**
 * The /messages page: your conversations on the left, the open one on the right (one at a time on a phone).
 *
 * Data: GET /api/messages (the chats), GET /api/messages?with=handle (the screen for /messages?to=handle), POST /api/messages (ask to chat),
 * GET|POST|PUT /api/messages/:id (read, send, accept / decline / block / unblock / report). The rules are in functions/api/lib/chat.ts:
 * you can only ask someone you follow, they accept, and until then you can send one intro message. Text only, no emoji.
 * New messages arrive by asking again every few seconds while the page is in front (no sockets). Everything from the server is put into
 * the page escaped, and a chat always shows the name and @handle of the profile: nobody can rename anybody.
 *
 * Activity is pinned first in the list (like Inbox → Activity in TikTok) and has its own screen: who followed you, liked a post of your profile or
 * visited it (GET /api/activity, filters All / Visitors / Followers / Likes, "Follow back", the switch for profile visits); the rules are in
 * functions/api/lib/chatactivity.ts.
 *
 * Look: every person has a hue worked out from their @handle (the same one the Authors page uses). It colours their avatar, the top of their
 * conversation and the glow behind the page. Messages in a row from one person are grouped, and the time shows once per group.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = Vane.esc;
  var POLL_MS = 4000, GROUP_SECONDS = 300, NEAR = 80;
  var S = { chats: [], openId: null, chat: null, msgs: [], firstId: 0, lastId: 0, more: false, busy: false, loading: false, tick: 0, unavailable: false, loaded: false, newTo: null, unseen: 0, sig: '',
            queue: Promise.resolve(), temp: 0, sigs: {}, listShown: false,
            activity: null, q: '', qRaw: '', actOpen: false, actFilter: 'all', actItems: [], actCursor: null, actMore: false, actOn: true, actGap: 3, actBase: 0, actPosted: false };
  var EMOJI = null;
  try { EMOJI = new RegExp('\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\u20E3', 'u'); } catch (e) { /* an old browser: the server checks anyway */ }
  var calm = function () { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
  var phone = function () { return !!(window.matchMedia && window.matchMedia('(max-width: 759px)').matches); };

  var ICON = {
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    ban: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
    follow: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6"/></svg>',
    like: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z"/></svg>',
    visit: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    comment: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.9 8.4 9 9 0 0 1-3.2-.6L3.5 21l1.6-4.7A8.3 8.3 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5z"/></svg>',
    repost: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    moderation: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM12 8v4M12 16h.01"/></svg>'
  };
  var WHAT = { follow: ' started following you', like: ' liked your post', visit: ' visited your profile', comment: ' commented on your post', repost: ' reposted your post' };
  // what moderation did (functions/api/lib/postmoderation.ts)
  var NOTICE = { warning: ' sent you a warning', post_removed: ' removed your post', posting_blocked: ' switched off posting to the Vane feed for your account', posting_unblocked: ' switched posting to the Vane feed back on for your account', comment_removed: ' removed your comment', comments_removed: ' removed your comments', commenting_blocked: ' switched off commenting for your account', commenting_unblocked: ' switched commenting back on for your account' };
  var what = function (it) { return it.kind === 'moderation' ? NOTICE[it.notice] || '' : WHAT[it.kind]; };

  var KIND_NAME = { like: 'likes', follow: 'new followers', visit: 'visits', comment: 'comments', repost: 'reposts', moderation: 'from moderation' };

  /** The pinned card at the top of the list: Activity, the latest entry, and (while there is something new) chips by kind and who it was. */
  function pinned() {
    var a = S.activity;
    if (!a || !a.enabled) return '';
    var sub = a.latest ? shown(a.latest) + what(a.latest) : 'Followers, likes and profile visits';
    var dot = a.unread ? '<span class="ms-dot" aria-label="' + a.unread + ' new">' + (a.unread >= 99 ? '99+' : a.unread) + '</span>' : '';
    var c = a.counts || {}, chips = '';
    ['moderation', 'like', 'comment', 'repost', 'follow', 'visit'].forEach(function (k) {
      if (c[k]) chips += '<span class="ms-chip ' + k + '" title="' + c[k] + ' ' + KIND_NAME[k] + '">' + ICON[k] + c[k] + '</span>';
    });
    var stack = (a.recent || []).slice(0, 3).map(function (p) { return avatar(p); }).join('');
    var meta = a.unread && (chips || stack) ? '<span class="ms-act-meta"><span class="ms-chips">' + chips + '</span><span class="ms-stack">' + stack + '</span></span>' : '';
    return '<button type="button" class="ms-act' + (a.unread ? ' unread' : '') + '" data-act-open="1"' + (S.actOpen ? ' aria-current="true"' : '') + '>' +
      '<span class="ms-act-top"><span class="ms-av act" aria-hidden="true">' + ICON.bell + '</span>' +
      '<span class="ms-who"><span class="ms-row"><b>Activity</b></span><span class="ms-row"><small>' + esc(sub) + '</small></span></span>' + dot + '</span>' + meta + '</button>';
  }
  /** The card at the bottom of the column: the way to the people you can chat with. */
  function findCard() {
    return '<a class="ms-find" href="/authors"><i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-1.5a4.5 4.5 0 0 0-4.5-4.5h-5A4.5 4.5 0 0 0 2 19.5V21"/><circle cx="9" cy="8" r="4"/><path d="M19 8v6M22 11h-6"/></svg></i>' +
      '<span><b>Find authors to follow</b><small>Follow an author, open their profile and press Message to start a chat.</small></span></a>';
  }
  var actUnread = function () { return S.activity && S.activity.enabled ? S.activity.unread || 0 : 0; };

  var media = function (key) { return key ? '/api/media/' + encodeURIComponent(key) : ''; };
  var shown = function (p) { return p.name || (p.handle ? '@' + p.handle : 'Deleted profile'); };
  var initial = function (p) { return (shown(p).replace(/^@/, '').charAt(0) || '·').toUpperCase(); };
  var profileUrl = function (handle) { return Vane.profileUrl ? Vane.profileUrl(handle) : Vane.siteHome().replace(/\/$/, '') + '/@' + encodeURIComponent(handle); };

  // ───────────────────────── colour: one hue per person ─────────────────────────
  function hue(handle) {
    var h = 0, s = handle || 'x';
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  var tint = function (p) { var h = hue(p.handle); return '--h:' + h + ';--h2:' + ((h + 52) % 360); };
  function setPeer(p) {   // the conversation on the right, and the glow behind the page, take the person's hue
    var h = hue(p && p.handle), m = $('msMain');
    m.style.setProperty('--h', String(h)); m.style.setProperty('--h2', String((h + 52) % 360));
    document.documentElement.style.setProperty('--ms-bloom', String(h));
  }
  function resetPeer() { $('msMain').style.removeProperty('--h'); $('msMain').style.removeProperty('--h2'); document.documentElement.style.setProperty('--ms-bloom', '215'); }
  function avatar(p, cls) {
    var img = p.avatarKey ? ';background-image:url(' + esc(media(p.avatarKey)) + ')' : '';
    return '<span class="ms-av' + (cls ? ' ' + cls : '') + '" style="' + tint(p) + img + '" aria-hidden="true">' + (p.avatarKey ? '' : esc(initial(p))) + '</span>';
  }
  function fillAvatar(el, p) {
    el.style.cssText = tint(p) + (p.avatarKey ? ';background-image:url(' + media(p.avatarKey) + ')' : '');
    el.textContent = p.avatarKey ? '' : initial(p);
  }

  // ───────────────────────── time ─────────────────────────
  function hhmm(ts) { return new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function dayKey(ts) { var d = new Date(ts * 1000); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
  function dayLabel(ts) {
    var now = Date.now() / 1000;
    if (dayKey(ts) === dayKey(now)) return 'Today';
    if (dayKey(ts) === dayKey(now - 86400)) return 'Yesterday';
    return new Date(ts * 1000).toLocaleDateString([], { month: 'long', day: 'numeric', year: new Date(ts * 1000).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }
  function short(ts) {
    var now = Date.now() / 1000;
    if (dayKey(ts) === dayKey(now)) return hhmm(ts);
    if (dayKey(ts) === dayKey(now - 86400)) return 'Yesterday';
    return new Date(ts * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  // ───────────────────────── the list ─────────────────────────
  function preview(c) {
    if (c.blocked === 'you') return 'Blocked';
    if (c.status === 'declined') return 'Request declined';
    if (c.last) return (c.last.mine ? 'You: ' : '') + c.last.body.replace(/\s+/g, ' ');
    return c.status === 'pending' ? (c.role === 'requester' ? 'Request sent' : 'Wants to chat') : 'No messages yet';
  }
  function item(c, i) {
    var request = c.status === 'pending' && c.role === 'recipient';
    var tag = request ? '<span class="ms-tag">Request</span>' : (c.status === 'pending' ? '<span class="ms-tag quiet">Waiting</span>' : '');
    var dot = c.unread ? '<span class="ms-dot" aria-label="' + c.unread + ' unread">' + (c.unread > 9 ? '9+' : c.unread) + '</span>' : '';
    var sig = c.unread + '|' + c.status + '|' + (c.last ? c.last.at + ':' + c.last.body.length : ''), motion = '';
    if (!S.listShown) motion = ' rise'; else if (S.sigs[c.id] !== undefined && S.sigs[c.id] !== sig) motion = ' flash';   // arrives with the page / something just changed in it
    S.sigs[c.id] = sig;
    return '<button type="button" class="ms-item' + (c.unread ? ' unread' : '') + (request ? ' req' : '') + motion + '" style="' + tint(c.peer) + ';--i:' + (i || 0) + '" data-chat="' + esc(c.id) + '"' + (c.id === S.openId ? ' aria-current="true"' : '') + '>' +
      avatar(c.peer) + '<span class="ms-who"><span class="ms-row"><b>' + esc(shown(c.peer)) + '</b><time>' + esc(short(c.last ? c.last.at : c.lastMessageAt)) + '</time></span>' +
      '<span class="ms-row"><small>' + esc(preview(c)) + '</small>' + (dot || tag) + '</span></span></button>';
  }
  function renderList() {
    var box = $('msList');
    if (S.unavailable) { $('msSearchBox').hidden = true; box.innerHTML = '<p class="ms-note">Messages are not available right now. Please check back soon.</p>'; return; }
    var keep = box.scrollTop, q = S.q, searching = !!q;
    $('msSearchBox').hidden = !S.chats.length;
    var top = searching ? '' : pinned();
    if (!S.chats.length) { box.innerHTML = top + '<p class="ms-note">No conversations yet.<br /><a href="/authors">Find an author</a> to follow, open their profile and press <b>Message</b>.</p>'; setTitle(actUnread()); return; }
    var chats = !searching ? S.chats : S.chats.filter(function (c) { return (shown(c.peer) + ' ' + (c.peer.handle || '') + ' ' + preview(c)).toLowerCase().indexOf(q) >= 0; });
    var requests = chats.filter(function (c) { return c.status === 'pending' && c.role === 'recipient'; });
    var rest = chats.filter(function (c) { return !(c.status === 'pending' && c.role === 'recipient'); });
    var html = top;
    if (requests.length) html += '<h2 class="ms-sec">Requests<span>' + requests.length + '</span></h2><div class="ms-group req">' + requests.map(item).join('') + '</div>';
    if (rest.length) html += '<h2 class="ms-sec">Chats<span>' + rest.length + '</span></h2><div class="ms-group">' + rest.map(item).join('') + '</div>';
    if (searching && !chats.length) html += '<p class="ms-note">No chats match \u201C' + esc(S.qRaw) + '\u201D.</p>';
    if (!searching) html += findCard();
    box.innerHTML = html;
    box.scrollTop = keep;
    if (S.loaded) S.listShown = true;
    setTitle(S.chats.reduce(function (n, c) { return n + c.unread + (c.status === 'pending' && c.role === 'recipient' ? 1 : 0); }, 0) + actUnread());
  }
  function setTitle(n) { document.title = (n ? '(' + (n > 9 ? '9+' : n) + ') ' : '') + 'Messages — Vane'; }
  async function loadList() {
    var r = await Vane.api('GET', '/api/messages', undefined, { noRedirect: true });
    if (!r.ok) { if (!S.loaded) { S.unavailable = true; renderList(); } return r; }
    S.unavailable = false; S.loaded = true;
    S.chats = r.data.chats || [];
    S.activity = r.data.activity || null;
    // something new arrived while Activity is on the screen: show it (and tell the server it was seen again)
    if (S.actOpen && S.activity && S.activity.unread > 0) { S.actPosted = false; loadActivity(false); }
    renderList();
    return r;
  }

  // ───────────────────────── views ─────────────────────────
  function view(name) { $('ms').setAttribute('data-view', name); }   // 'list' | 'chat' (phones show one of them)
  function show(which) {
    var screens = { empty: 'msEmpty', 'new': 'msNew', chat: 'msChat', act: 'msAct' };
    Object.keys(screens).forEach(function (k) {
      var el = $(screens[k]), on = k === which;
      if (on && el.hidden) { el.hidden = false; Vane.enter(el, 'ms-enter'); } else el.hidden = !on;   // a screen that was not there fades up into place
    });
    S.actOpen = which === 'act';
  }
  function home() {
    S.openId = null; S.chat = null; S.newTo = null; S.msgs = []; S.sig = '';
    resetPeer(); show('empty'); view('list'); renderList();
    try { history.replaceState(null, '', '/messages'); } catch (e) { /* fine */ }
  }

  // ───────────────────────── the thread ─────────────────────────
  var distance = function () { var t = $('msThread'); return t.scrollHeight - t.scrollTop - t.clientHeight; };
  var atBottom = function () { return distance() < NEAR; };
  function toBottom(smooth) {
    var t = $('msThread');
    if (smooth && !calm() && t.scrollTo) t.scrollTo({ top: t.scrollHeight, behavior: 'smooth' }); else t.scrollTop = t.scrollHeight;
    S.unseen = 0; updateJump();
  }
  function updateJump() {
    var j = $('msJump'), far = distance() > 240;
    j.hidden = !far;
    j.classList.toggle('only-icon', !S.unseen);
    $('msJumpText').textContent = S.unseen ? S.unseen + (S.unseen === 1 ? ' new message' : ' new messages') : '';
    $('msJumpText').hidden = !S.unseen;
  }
  function hello() {
    if (!S.chat) return '';
    if (S.chat.status === 'pending') return S.chat.role === 'requester' ? 'Introduce yourself with a first message.' : '';
    return S.chat.canSend ? 'No messages yet. Say hello.' : '';
  }

  /** Draw the whole thread from S.msgs. Messages in a row from one person (under 5 minutes apart) form one group; the time shows under the group. */
  function render(o) {
    o = o || {};
    var th = $('msThread'), stick = !!o.bottom || atBottom(), prevH = th.scrollHeight, prevTop = th.scrollTop;
    var html = S.more ? '<button type="button" class="ms-more" data-act="older">Show earlier messages</button>' : '';
    if (!S.msgs.length) html += '<p class="ms-hello">' + esc(hello()) + '</p>';
    var day = '';
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i], p = S.msgs[i - 1], n = S.msgs[i + 1], k = dayKey(m.at);
      if (k !== day) { html += '<div class="ms-day">' + esc(dayLabel(m.at)) + '</div>'; day = k; }
      var joinPrev = p && p.mine === m.mine && dayKey(p.at) === k && m.at - p.at < GROUP_SECONDS;
      var joinNext = n && n.mine === m.mine && dayKey(n.at) === k && n.at - m.at < GROUP_SECONDS;
      var pos = joinPrev ? (joinNext ? 'mid' : 'last') : (joinNext ? 'first' : 'only');
      if (!joinPrev) html += '<div class="ms-g ' + (m.mine ? 'out' : 'in') + '">';
      html += '<div class="ms-b ' + pos + (m.pending ? ' pending' : '') + (o.fresh !== undefined && m.id > o.fresh || o.pop === m.id ? ' pop' : '') + '" data-id="' + m.id + '">' + esc(m.body) + '</div>';
      if (!joinNext) html += '<time class="ms-t" datetime="' + new Date(m.at * 1000).toISOString() + '">' + esc(m.pending ? 'Sending…' : hhmm(m.at)) + '</time></div>';
    }
    th.innerHTML = html;
    th.classList.toggle('flush', !(S.chat && S.chat.canSend));
    if (stick) th.scrollTop = th.scrollHeight;
    else if (o.prepend) th.scrollTop = th.scrollHeight - prevH + prevTop;
    else th.scrollTop = prevTop;
    if (stick) S.unseen = 0;
    updateJump();
  }

  // ───────────────────────── the top, the notice, the box ─────────────────────────
  function notice(cls, icon, title, text, buttons) {
    var b = $('msBanner');
    b.className = 'ms-notice' + (cls ? ' ' + cls : '');
    b.innerHTML = '<div class="top"><span class="ico">' + ICON[icon] + '</span><div><b>' + title + '</b>' + (text ? '<p>' + text + '</p>' : '') + '</div></div>' + (buttons ? '<div class="row">' + buttons + '</div>' : '');
    b.hidden = false; Vane.enter(b, 'rise');
  }
  function banner(c) {
    var n = esc(shown(c.peer));
    if (c.blocked === 'you') notice('', 'ban', 'You blocked ' + n, 'They cannot write to you.', '<button type="button" class="btn btn-white btn-sm" data-act="unblock">Unblock</button>');
    else if (c.blocked === 'them') notice('warn', 'ban', 'You cannot message this person', '');
    else if (c.status === 'pending' && c.role === 'recipient') notice('req', 'mail', n + ' wants to chat', 'Their message is below. Nothing else can be sent until you accept.', '<button type="button" class="btn btn-white btn-sm" data-act="accept">Accept</button><button type="button" class="btn btn-ghost btn-sm" data-act="decline">Decline</button>');
    else if (c.status === 'pending') notice('', 'clock', 'Waiting for ' + n, c.canSend ? 'You can send one message with your request.' : 'You can chat as soon as they accept.');
    else if (c.status === 'declined') notice('warn', 'x', n + ' declined your request', 'You can ask again in a few weeks.');
    else $('msBanner').hidden = true;
  }
  function paintChat(c) {
    S.chat = c;
    var p = c.peer;
    setPeer(p); fillAvatar($('msHeadAv'), p);
    $('msHeadName').textContent = shown(p);
    $('msHeadHandle').textContent = p.handle ? '@' + p.handle : '';
    if (p.handle) $('msHead').setAttribute('href', profileUrl(p.handle)); else $('msHead').removeAttribute('href');
    var sig = [c.id, c.status, c.role, c.blocked, c.canSend].join('|');
    if (sig !== S.sig) {   // the parts that depend on the state of the request are redrawn only when it changes
      S.sig = sig;
      $('msBlockText').textContent = c.blocked === 'you' ? 'Unblock' : 'Block';
      $('msBlock').hidden = c.blocked === 'them';
      banner(c);
      $('msForm').hidden = !c.canSend;
      $('msText').placeholder = c.status === 'pending' ? 'Introduce yourself in one message' : 'Message';
      $('msHint').textContent = c.status === 'pending' ? 'One message until they accept.' : 'Plain text, no emoji yet.';
      if (!S.msgs.length) render();
    }
    var i = S.chats.findIndex(function (x) { return x.id === c.id; });
    if (i >= 0) S.chats[i] = c; else S.chats.unshift(c);
  }
  function setErr(text) { var e = $('msErr'); e.hidden = !text; e.textContent = text || ''; }
  function grow() {
    var t = $('msText'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 152) + 'px';
    var n = t.value.length, ok = !!t.value.trim();
    $('msSend').disabled = !ok || S.busy;
    $('msCount').textContent = n >= 850 ? n + ' / 1000' : '';
  }

  // ───────────────────────── one conversation ─────────────────────────
  async function openChat(id, quiet) {
    S.openId = id; S.newTo = null; S.loading = true; S.msgs = []; S.more = false; S.unseen = 0; S.sig = ''; setErr('');
    show('chat'); view('chat'); renderList();
    var known = S.chats.find(function (c) { return c.id === id; });
    if (known) paintChat(known);   // the top of the conversation is there at once, the messages follow
    $('msThread').innerHTML = '<div class="ms-skelb" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
    var r = await Vane.api('GET', '/api/messages/' + encodeURIComponent(id));
    S.loading = false;
    if (S.openId !== id) return;
    if (!r.ok) { Vane.toast('err', r.error); if (r.status === 404) home(); return; }
    var msgs = r.data.messages;
    S.msgs = msgs; S.more = !!r.data.more;
    S.firstId = msgs.length ? msgs[0].id : 0; S.lastId = msgs.length ? msgs[msgs.length - 1].id : 0;
    S.sig = '';
    paintChat(r.data.chat);
    render({ bottom: true });
    Vane.enter($('msThread'), 'ms-enter');
    renderList(); grow();
    try { history.replaceState(null, '', '/messages?chat=' + encodeURIComponent(id)); } catch (e) { /* fine */ }
    if (!quiet && !phone() && S.chat.canSend) $('msText').focus();
  }
  async function older() {
    if (!S.openId || S.busy || !S.firstId) return;
    S.busy = true;
    var r = await Vane.api('GET', '/api/messages/' + encodeURIComponent(S.openId) + '?before=' + S.firstId);
    S.busy = false;
    if (!r.ok) { Vane.toast('err', r.error); return; }
    var msgs = r.data.messages;
    S.more = !!r.data.more;
    if (msgs.length) { S.msgs = msgs.concat(S.msgs); S.firstId = msgs[0].id; }
    render({ prepend: true });
  }
  async function poll() {
    if (!S.openId || S.loading) return;
    var id = S.openId;
    var r = await Vane.api('GET', '/api/messages/' + encodeURIComponent(id) + '?after=' + S.lastId, undefined, { noRedirect: true });
    if (!r.ok || S.openId !== id) return;
    var msgs = r.data.messages;
    paintChat(r.data.chat);
    if (!msgs.length) return;
    var have = {};
    S.msgs.forEach(function (m) { have[m.id] = 1; });
    msgs = msgs.filter(function (m) { return !have[m.id]; });
    if (!msgs.length) return;
    var stick = atBottom(), before = S.lastId;
    S.msgs = S.msgs.concat(msgs); S.lastId = msgs[msgs.length - 1].id;
    if (!stick) S.unseen += msgs.filter(function (m) { return !m.mine; }).length;
    render({ fresh: before, bottom: stick });
  }

  /** Sending is optimistic: the bubble is on the screen the moment you press Send (a little faded, "Sending…"), and the answer from the server
   *  confirms it. If the server says no, the bubble leaves and your text goes back into the box. Messages go out one after the other, in order. */
  function send(e) {
    e.preventDefault();
    if (!S.openId) return;
    var box = $('msText'), text = box.value.trim();
    if (!text) return;
    if (EMOJI && EMOJI.test(text.replace(/[\u00A9\u00AE\u2122]/g, ''))) { setErr('Emoji are not supported in chat yet. Please use plain text.'); return; }
    setErr('');
    var id = S.openId, before = S.lastId;
    var temp = { id: -(++S.temp), mine: true, body: text, at: Math.floor(Date.now() / 1000), pending: true };
    S.msgs.push(temp);
    box.value = ''; grow();
    render({ bottom: true, fresh: before, pop: temp.id });
    box.focus();
    S.queue = S.queue.then(function () { return deliver(id, temp, text); });
  }
  async function deliver(id, temp, text) {
    var r = await Vane.api('POST', '/api/messages/' + encodeURIComponent(id), { text: text });
    if (S.openId !== id) return;   // you went somewhere else meanwhile; the list catches up on its own
    var i = S.msgs.indexOf(temp);
    if (!r.ok) {
      if (i >= 0) S.msgs.splice(i, 1);
      setErr(r.error);
      if (r.data && r.data.chat) paintChat(r.data.chat);
      if (!$('msText').value) { $('msText').value = text; grow(); }
      render({ bottom: true });
      return;
    }
    var real = r.data.message;
    var dup = S.msgs.some(function (m) { return m.id === real.id; });   // the poll may have brought it already
    if (i >= 0) { if (dup) S.msgs.splice(i, 1); else S.msgs[i] = real; }
    S.lastId = Math.max(S.lastId, real.id);
    paintChat(r.data.chat);
    render({ bottom: true });
    renderList();
  }

  async function action(name, extra) {
    if (!S.openId || S.busy) return;
    S.busy = true;
    var r = await Vane.api('PUT', '/api/messages/' + encodeURIComponent(S.openId), Object.assign({ action: name }, extra || {}));
    S.busy = false;
    if (!r.ok) { Vane.toast('err', r.error); return; }
    if (!r.data.chat) {   // a request you declined leaves your list
      S.chats = S.chats.filter(function (c) { return c.id !== S.openId; });
      Vane.toast('ok', name === 'close' ? 'Chat closed.' : 'Request declined.'); home(); return;
    }
    paintChat(r.data.chat); renderList();
    if (name === 'accept') { Vane.toast('ok', 'You can chat now.'); render({ bottom: true }); }
    if (name === 'block') Vane.toast('ok', 'Blocked.');
    if (name === 'report') Vane.toast('ok', 'Thank you. Our team will look at this chat.');
  }

  // ───────────────────────── a new request ─────────────────────────
  async function openNew(handle) {
    var r = await Vane.api('GET', '/api/messages?with=' + encodeURIComponent(handle));
    if (!r.ok) { Vane.toast('err', r.error || 'No such profile.'); home(); return; }
    if (r.data.chat) { await openChat(r.data.chat.id); return; }
    var p = r.data.peer;
    S.openId = null; S.newTo = p.handle; renderList();
    setPeer(p); show('new'); view('chat');
    fillAvatar($('msNewAv'), p);
    $('msNewName').textContent = shown(p);
    $('msNewHandle').textContent = '@' + p.handle;
    var following = !!r.data.following;
    $('msNewForm').hidden = !following; $('msNewFollow').hidden = following;
    $('msNewText').textContent = 'You can ask to chat with people you follow. Follow ' + shown(p) + ' first, then come back and press Message.';
    $('msNewLink').setAttribute('href', profileUrl(p.handle));
    $('msNewIntro').value = ''; $('msNewCount').textContent = '0 / 300'; $('msNewErr').hidden = true;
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
  function closeMenu() {
    $('msMenu').hidden = true; $('msMenuBtn').setAttribute('aria-expanded', 'false');
    $('msActMenu').hidden = true; $('msActMenuBtn').setAttribute('aria-expanded', 'false');
  }
  function openReport() { closeMenu(); $('msNote').value = ''; $('msReportDlg').showModal(); }
  async function sendReport() {
    var dlg = $('msReportDlg');
    $('msReportSend').disabled = true;
    await action('report', { reason: $('msReason').value, note: $('msNote').value });
    $('msReportSend').disabled = false;
    dlg.close();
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
  /** A notice from moderation: no person behind it, so no picture of one and nothing to open. */
  function noticeRow(it, i) {
    return '<div class="ms-ev' + (it.at > S.actBase ? ' new' : '') + (S.actAnimate ? ' rise' : '') + '" style="--i:' + (i || 0) + '"><div class="ms-ev-main">' +
      '<span class="ms-avk"><span class="ms-av mod" aria-hidden="true">' + ICON.moderation.replace('width="12" height="12"', 'width="22" height="22"') + '</span></span>' +
      '<span class="ms-ev-text"><b>' + esc(it.name) + '</b>' + esc(what(it)) + '<time datetime="' + new Date(it.at * 1000).toISOString() + '">' + esc(ago(it.at)) + '</time>' +
      (it.text ? '<q>\u201C' + esc(it.text) + '\u201D</q>' : '') + (it.reason ? '<q>Reason: ' + esc(it.reason) + '</q>' : '') + '</span></div></div>';
  }
  function eventRow(it, i) {
    if (it.kind === 'moderation') return noticeRow(it, i);
    var text = '<b>' + esc(shown(it)) + '</b>' + esc(WHAT[it.kind]) + (it.kind === 'visit' && it.visits > 1 ? ' · ' + it.visits + ' visits' : '') +
      '<time datetime="' + new Date(it.at * 1000).toISOString() + '">' + esc(ago(it.at)) + '</time>' +
      ((it.kind === 'like' || it.kind === 'repost' || it.kind === 'comment') && it.text ? '<q>\u201C' + esc(it.text) + '\u201D</q>' : '');
    var btn = it.kind !== 'follow' ? '' : it.youFollow
      ? '<button type="button" class="ms-fb on" disabled>Following</button>'
      : '<button type="button" class="ms-fb" data-follow="' + esc(it.handle) + '">Follow back</button>';
    var href = it.postId ? profileUrl(it.handle) + '#p-' + encodeURIComponent(it.postId) : profileUrl(it.handle);
    return '<div class="ms-ev' + (it.at > S.actBase ? ' new' : '') + (S.actAnimate ? ' rise' : '') + '" style="' + tint(it) + ';--i:' + (i || 0) + '"><a class="ms-ev-main" href="' + esc(href) + '">' +
      '<span class="ms-avk">' + avatar(it) + '<span class="ms-kind ' + it.kind + '" aria-hidden="true">' + ICON[it.kind] + '</span></span>' +
      '<span class="ms-ev-text">' + text + '</span></a>' + btn + '</div>';
  }
  var EMPTY = {
    all: 'Nothing yet.<br />When someone follows you, likes, comments on or reposts a post of your profile, or visits it, you will see it here.',
    visits: 'Nobody visited your profile in the last 30 days.<br />A visit shows when a signed-in author with a live page of their own opens your profile.',
    follows: 'No new followers yet.',
    likes: 'No likes on your posts yet.'
  };
  function paintActivity(animate) {
    S.actAnimate = !!animate;
    var items = S.actItems, html = '', note = $('msActNote');
    var offNote = !S.actOn && (S.actFilter === 'all' || S.actFilter === 'visits');
    note.hidden = !offNote;
    if (offNote) note.innerHTML = '<div class="top"><span class="ico">' + ICON.visit.replace('width="12" height="12"', '') + '</span><div><b>Profile visits are off</b><p>You do not see who visited you, and people you visit do not see you either.</p></div></div><div class="row"><button type="button" class="btn btn-white btn-sm" data-act="visits-on">Turn on</button></div>';
    $('msActVisits').textContent = S.actOn ? 'Turn off profile visits' : 'Turn on profile visits';
    $('msActGap').value = String(S.actGap);
    if (!$('msActGap').value) { var o = document.createElement('option'); o.value = String(S.actGap); o.textContent = 'Every ' + S.actGap + ' days'; $('msActGap').appendChild(o); $('msActGap').value = String(S.actGap); }   // a value set elsewhere (the API takes 0 to 30)
    $('msActGapNote').textContent = S.actGap === -1 ? 'You get no visit alerts. People can still see your profile.' : S.actGap === 0 ? 'Every visit is shown, at least 30 minutes apart.' : 'One person opening your profile again and again is shown once in ' + (S.actGap === 1 ? 'a day' : S.actGap + ' days') + ', not every time.';
    if (!items.length) html = '<p class="ms-note">' + (S.actFilter === 'visits' && !S.actOn ? 'Visitors are hidden while profile visits are off.' : EMPTY[S.actFilter]) + '</p>';
    else {
      var fresh = items.filter(function (i) { return i.at > S.actBase; }), old = items.filter(function (i) { return i.at <= S.actBase; }), day = '';
      if (fresh.length) html += '<h2 class="ms-sec">New</h2>' + fresh.map(eventRow).join('');
      old.forEach(function (i, n) {
        var k = dayKey(i.at);
        if (k !== day) { html += '<h2 class="ms-sec">' + esc(dayLabel(i.at)) + '</h2>'; day = k; }
        html += eventRow(i, fresh.length + n);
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
    S.actGap = d.visits && typeof d.visits.gapDays === 'number' ? d.visits.gapDays : 3;
    if (S.actBase === null) S.actBase = d.seenAt || 0;
    S.actItems = (more ? S.actItems : []).concat(d.items || []);
    S.actCursor = d.cursor || null; S.actMore = !!d.more;
    paintActivity(!more);
    // what was new stays marked on this screen (S.actBase is when it was opened before); the number on the list and on the button goes away
    if (!more && !S.actPosted) {
      S.actPosted = true;
      Vane.api('POST', '/api/activity/seen').then(function (x) { if (x.ok && S.activity) { S.activity.unread = 0; renderList(); } });
    }
  }
  async function openActivity() {
    S.openId = null; S.chat = null; S.newTo = null; S.msgs = []; S.sig = '';
    S.actFilter = 'all'; S.actItems = []; S.actCursor = null; S.actMore = false; S.actPosted = false;
    S.actBase = null;   // set from the first answer: "new" is everything after the last time Activity was opened
    resetPeer(); show('act'); view('chat'); paintTabs();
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
  async function setGap(days) {
    var r = await Vane.api('PUT', '/api/activity', { visitGapDays: days });
    if (!r.ok) { Vane.toast('err', r.error || 'Could not save.'); paintActivity(); return; }
    S.actGap = r.data.visits.gapDays;
    Vane.toast('ok', S.actGap === -1 ? 'No visit alerts.' : S.actGap === 0 ? 'You will see every visit.' : 'The same visitor is shown once in ' + (S.actGap === 1 ? 'a day' : S.actGap + ' days') + '.');
    S.actPosted = true; await loadActivity(false);
  }
  async function setVisits(on) {
    var r = await Vane.api('PUT', '/api/activity', { showMyVisits: on });
    if (!r.ok) { Vane.toast('err', r.error || 'Could not save.'); return; }
    S.actOn = on;
    Vane.toast('ok', on ? 'Profile visits are on.' : 'Profile visits are off.');
    S.actPosted = true; await loadActivity(false);
  }

  // ───────────────────────── wiring ─────────────────────────
  function wire() {
    $('msList').addEventListener('click', function (e) {
      if (e.target.closest('[data-act-open]')) { openActivity(); return; }
      var b = e.target.closest('[data-chat]'); if (b) openChat(b.getAttribute('data-chat'));
    });
    $('msSearch').addEventListener('input', function () { S.qRaw = this.value.trim(); S.q = S.qRaw.toLowerCase(); renderList(); });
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
    $('msActVisits').addEventListener('click', function () { closeMenu(); setVisits(!S.actOn); });
    $('msActGap').addEventListener('change', function () { setGap(Number(this.value)); });
    // A tap inside the menu (the choice of days, the explanations) must not reach the document handler that closes menus, or the menu shuts
    // before the choice can be made. Its buttons close it themselves.
    $('msActMenu').addEventListener('click', function (e) { e.stopPropagation(); });
    $('msBack').addEventListener('click', home);
    $('msNewBack').addEventListener('click', home);
    $('msForm').addEventListener('submit', send);
    $('msText').addEventListener('input', grow);
    $('msText').addEventListener('keydown', function (e) {
      // Enter sends, Shift+Enter is a new line (on a phone the Send button does it)
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia && !window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); $('msForm').requestSubmit(); }
    });
    $('msThread').addEventListener('click', function (e) { if (e.target.closest('[data-act="older"]')) older(); });
    $('msThread').addEventListener('scroll', function () { if (atBottom()) S.unseen = 0; updateJump(); }, { passive: true });
    $('msJump').addEventListener('click', function () { toBottom(true); });
    $('msBanner').addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (b) action(b.getAttribute('data-act')); });
    $('msNewIntro').addEventListener('input', function () { $('msNewCount').textContent = $('msNewIntro').value.length + ' / 300'; });
    $('msNewSend').addEventListener('click', sendRequest);
    $('msMenuBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      var m = $('msMenu'); m.hidden = !m.hidden;
      $('msMenuBtn').setAttribute('aria-expanded', String(!m.hidden));
    });
    document.addEventListener('click', closeMenu);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
    $('msClose').addEventListener('click', function () { closeMenu(); if (window.confirm('Close this chat? Nothing more can be sent in it.')) action('close'); });
    $('msBlock').addEventListener('click', function () { closeMenu(); action(S.chat && S.chat.blocked === 'you' ? 'unblock' : 'block'); });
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
