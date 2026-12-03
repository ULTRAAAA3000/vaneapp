/**
 * The /messages page: your conversations on the left, the open one on the right (one at a time on a phone).
 *
 * Data: GET /api/messages (the chats), GET /api/messages?with=handle (the screen for /messages?to=handle), POST /api/messages (ask to chat),
 * GET|POST|PUT /api/messages/:id (read, send, accept / decline / block / unblock / report). The rules are in functions/api/lib/chat.ts:
 * you can only ask someone you follow, they accept, and until then you can send one intro message. Text only, no emoji.
 * New messages arrive by asking again every few seconds while the page is in front (no sockets). Everything from the server is put into
 * the page escaped, and a chat always shows the name and @handle of the profile: nobody can rename anybody.
 *
 * Look: every person has a hue worked out from their @handle (the same one the Authors page uses). It colours their avatar, the top of their
 * conversation and the glow behind the page. Messages in a row from one person are grouped, and the time shows once per group.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = Vane.esc;
  var POLL_MS = 4000, GROUP_SECONDS = 300, NEAR = 80;
  var S = { chats: [], openId: null, chat: null, msgs: [], firstId: 0, lastId: 0, more: false, busy: false, loading: false, tick: 0, unavailable: false, loaded: false, newTo: null, unseen: 0, sig: '' };
  var EMOJI = null;
  try { EMOJI = new RegExp('\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\u20E3', 'u'); } catch (e) { /* an old browser: the server checks anyway */ }
  var calm = function () { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
  var phone = function () { return !!(window.matchMedia && window.matchMedia('(max-width: 759px)').matches); };

  var ICON = {
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    ban: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  };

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
  function item(c) {
    var request = c.status === 'pending' && c.role === 'recipient';
    var tag = request ? '<span class="ms-tag">Request</span>' : (c.status === 'pending' ? '<span class="ms-tag quiet">Waiting</span>' : '');
    var dot = c.unread ? '<span class="ms-dot" aria-label="' + c.unread + ' unread">' + (c.unread > 9 ? '9+' : c.unread) + '</span>' : '';
    return '<button type="button" class="ms-item' + (c.unread ? ' unread' : '') + (request ? ' req' : '') + '" style="' + tint(c.peer) + '" data-chat="' + esc(c.id) + '"' + (c.id === S.openId ? ' aria-current="true"' : '') + '>' +
      avatar(c.peer) + '<span class="ms-who"><span class="ms-row"><b>' + esc(shown(c.peer)) + '</b><time>' + esc(short(c.last ? c.last.at : c.lastMessageAt)) + '</time></span>' +
      '<span class="ms-row"><small>' + esc(preview(c)) + '</small>' + (dot || tag) + '</span></span></button>';
  }
  function renderList() {
    var box = $('msList');
    if (S.unavailable) { box.innerHTML = '<p class="ms-note">Messages are not available right now. Please check back soon.</p>'; return; }
    var top = box.scrollTop;
    if (!S.chats.length) { box.innerHTML = '<p class="ms-note">No conversations yet.<br /><a href="/authors">Find an author</a> to follow, open their profile and press <b>Message</b>.</p>'; setTitle(0); return; }
    var requests = S.chats.filter(function (c) { return c.status === 'pending' && c.role === 'recipient'; });
    var rest = S.chats.filter(function (c) { return !(c.status === 'pending' && c.role === 'recipient'); });
    box.innerHTML = (requests.length ? '<h2 class="ms-sec">Requests</h2>' + requests.map(item).join('') : '') +
      (rest.length ? (requests.length ? '<h2 class="ms-sec">Chats</h2>' : '') + rest.map(item).join('') : '');
    box.scrollTop = top;
    setTitle(S.chats.reduce(function (n, c) { return n + c.unread + (c.status === 'pending' && c.role === 'recipient' ? 1 : 0); }, 0));
  }
  function setTitle(n) { document.title = (n ? '(' + (n > 9 ? '9+' : n) + ') ' : '') + 'Messages — Vane'; }
  async function loadList() {
    var r = await Vane.api('GET', '/api/messages', undefined, { noRedirect: true });
    if (!r.ok) { if (!S.loaded) { S.unavailable = true; renderList(); } return r; }
    S.unavailable = false; S.loaded = true;
    S.chats = r.data.chats || [];
    renderList();
    return r;
  }

  // ───────────────────────── views ─────────────────────────
  function view(name) { $('ms').setAttribute('data-view', name); }   // 'list' | 'chat' (phones show one of them)
  function show(which) {
    $('msEmpty').hidden = which !== 'empty'; $('msNew').hidden = which !== 'new'; $('msChat').hidden = which !== 'chat';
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
      html += '<div class="ms-b ' + pos + (o.fresh !== undefined && m.id > o.fresh ? ' pop' : '') + '" data-id="' + m.id + '">' + esc(m.body) + '</div>';
      if (!joinNext) html += '<time class="ms-t" datetime="' + new Date(m.at * 1000).toISOString() + '">' + esc(hhmm(m.at)) + '</time></div>';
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
    b.hidden = false;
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
    var stick = atBottom(), before = S.lastId;
    S.msgs = S.msgs.concat(msgs); S.lastId = msgs[msgs.length - 1].id;
    if (!stick) S.unseen += msgs.filter(function (m) { return !m.mine; }).length;
    render({ fresh: before, bottom: stick });
  }

  async function send(e) {
    e.preventDefault();
    if (S.busy || !S.openId) return;
    var box = $('msText'), text = box.value.trim();
    if (!text) return;
    if (EMOJI && EMOJI.test(text.replace(/[\u00A9\u00AE\u2122]/g, ''))) { setErr('Emoji are not supported in chat yet. Please use plain text.'); return; }
    S.busy = true; $('msSend').disabled = true; setErr('');
    var r = await Vane.api('POST', '/api/messages/' + encodeURIComponent(S.openId), { text: text });
    S.busy = false;
    if (!r.ok) { setErr(r.error); if (r.data && r.data.chat) paintChat(r.data.chat); grow(); return; }
    box.value = ''; grow();
    var before = S.lastId;
    S.msgs.push(r.data.message); S.lastId = Math.max(S.lastId, r.data.message.id);
    paintChat(r.data.chat);
    render({ bottom: true, fresh: before });
    renderList();
    box.focus();
  }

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
  function closeMenu() { $('msMenu').hidden = true; $('msMenuBtn').setAttribute('aria-expanded', 'false'); }
  function openReport() { closeMenu(); $('msNote').value = ''; $('msReportDlg').showModal(); }
  async function sendReport() {
    var dlg = $('msReportDlg');
    $('msReportSend').disabled = true;
    await action('report', { reason: $('msReason').value, note: $('msNote').value });
    $('msReportSend').disabled = false;
    dlg.close();
  }

  // ───────────────────────── wiring ─────────────────────────
  function wire() {
    $('msList').addEventListener('click', function (e) { var b = e.target.closest('[data-chat]'); if (b) openChat(b.getAttribute('data-chat')); });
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
    if (q.get('chat')) await openChat(q.get('chat'), true);
    else if (q.get('to')) await openNew(q.get('to').toLowerCase());
  }
  boot();
})();
