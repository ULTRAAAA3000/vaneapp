/* Inbox (Vane Post → Inbox): replies, mentions and quotes from your Bluesky and Mastodon channels in one list; answer without leaving.
   GET/POST/PATCH /api/inbox (functions/api/inbox.ts). Keys: j / k move, e marks done, r focuses the reply, Ctrl+Enter sends. */
(function () {
  'use strict';
  var box = document.getElementById('viewInbox');
  if (!box || !window.Vane) return;
  var S = { items: [], counts: { open: 0, done: 0 }, channels: [], status: 'open', net: 'all', sel: null, busy: false, loaded: false };
  var LIMIT = { bluesky: 300, mastodon: 500 };
  var NET = { bluesky: ['Bluesky', '#1185fe', 'B'], mastodon: ['Mastodon', '#6364ff', 'M'], hn: ['Hacker News', '#ff6600', 'Y'], devto: ['dev.to', '#e7e7ea', 'dev'], github: ['GitHub', '#e7e7ea', 'GH'] };
  var KIND = { reply: 'replied', mention: 'mentioned you', quote: 'quoted you' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function badge(n) { var x = NET[n] || [n, '#8b8d98', '•']; return '<span class="wv-net" title="' + esc(x[0]) + '" style="--n:' + x[1] + ';' + (/e7e7ea/.test(x[1]) ? 'color:#0b0b0e;' : '') + '">' + esc(x[2]) + '</span>'; }
  function ago(t) { var s = Math.max(1, Math.floor(Date.now() / 1000 - t)); return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd'; }
  function ava(it, size) {
    var ini = (it.authorName || it.author || '?').replace(/^@/, '').charAt(0).toUpperCase();
    return it.avatar ? '<img class="ibx-ava" style="width:' + size + 'px;height:' + size + 'px" src="' + esc(it.avatar) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />' : '<span class="ibx-ava ibx-ini" style="width:' + size + 'px;height:' + size + 'px">' + esc(ini) + '</span>';
  }
  function shown() { return S.items.filter(function (i) { return S.net === 'all' || (S.net === 'other' ? !LIMIT[i.network] : i.network === S.net); }); }
  function cur() { return S.items.filter(function (i) { return i.id === S.sel; })[0] || null; }

  function load() {
    return Vane.api('GET', '/api/inbox?status=' + S.status).then(function (r) {
      S.loaded = true;
      if (!r.ok) { if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname); return; } box.innerHTML = '<div class="ws-card text-sm text-white/60">' + esc(r.status === 503 && r.data && r.data.code === 'module_disabled' ? 'Inbox is not open for this account yet. The admin can open it in Admin → Users → this account → Closed previews.' : (r.error || 'Inbox is not available right now.')) + '</div>'; return; }
      S.items = r.data.items; S.counts = r.data.counts; S.channels = r.data.channels;
      if (!cur()) S.sel = shown()[0] ? shown()[0].id : null;
      paint();
    });
  }

  function listHtml() {
    var list = shown();
    if (!S.channels.length) return '<div class="ibx-empty"><b>Connect Bluesky or Mastodon</b><p>Inbox reads the replies and mentions of your connected Bluesky and Mastodon channels. Connect one in Vane Post.</p><a class="btn btn-white btn-sm" href="' + (Vane.productUrl ? Vane.productUrl('post') : '/app') + '">Open Vane Post</a></div>';
    if (!list.length) return '<div class="ibx-empty"><b>' + (S.status === 'open' ? 'All caught up' : 'Nothing here') + '</b><p>' + (S.status === 'open' ? 'New replies and mentions show up here within about 10 minutes.' : 'Items you mark done are kept here.') + '</p></div>';
    return list.map(function (it) {
      return '<button type="button" class="ibx-row' + (it.id === S.sel ? ' on' : '') + (it.status === 'done' ? ' done' : '') + '" data-id="' + esc(it.id) + '">' + ava(it, 34) +
        '<span class="ibx-mid"><span class="ibx-top"><b>' + esc(it.authorName || it.author) + '</b>' + badge(it.network) + '<i>' + ago(it.createdAt) + '</i></span>' +
        '<span class="ibx-kind">' + esc(KIND[it.kind] || it.kind) + (it.repliedAt ? ' · <em>you replied</em>' : '') + '</span>' +
        '<span class="ibx-txt">' + esc(it.text) + '</span></span></button>';
    }).join('');
  }

  function detailHtml() {
    var it = cur();
    if (!it) return '<div class="ibx-none">Pick a message on the left.</div>';
    var lim = LIMIT[it.network];
    return '<div class="ibx-detail">' +
      '<header class="ibx-dh">' + ava(it, 44) + '<span class="min-w-0 flex-1"><b>' + esc(it.authorName || it.author) + '</b><small>' + esc(it.author) + ' · ' + esc(KIND[it.kind] || it.kind) + ' · ' + new Date(it.createdAt * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + '</small></span>' + badge(it.network) + '</header>' +
      (it.onText ? '<blockquote class="ibx-on"><span>Your post</span>' + esc(it.onText) + '</blockquote>' : '') +
      '<p class="ibx-msg">' + esc(it.text) + '</p>' +
      '<div class="ibx-acts"><a class="btn btn-ghost btn-sm" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">Open ↗</a><button class="btn btn-ghost btn-sm" data-done="' + esc(it.id) + '">' + (it.status === 'done' ? 'Move to open' : 'Mark done') + ' <kbd>E</kbd></button></div>' +
      (it.repliedAt ? '<div class="ibx-sent"><span>You replied · ' + ago(it.repliedAt) + ' ago</span>' + esc(it.replyText) + '</div>' : '') +
      (it.canReply ? '<form class="ibx-reply" id="ibForm"><textarea id="ibText" class="field" rows="4" maxlength="' + (lim * 2) + '" placeholder="Reply to ' + esc(it.author) + '…"></textarea><div class="ibx-rf"><span id="ibCount" class="text-xs text-white/40">0 / ' + lim + '</span><span class="flex-1"></span><span class="text-xs text-white/35">Ctrl+Enter</span><button class="btn btn-white btn-sm" type="submit">Reply</button></div></form>'
        : '<p class="ibx-ro">This one is answered on its own site: open it to reply there.</p>') +
      '</div>';
  }

  function syncLine() {
    var t = S.channels.map(function (c) { return c.syncedAt || 0; }).reduce(function (a, b) { return Math.max(a, b); }, 0);
    var errs = S.channels.filter(function (c) { return c.error; });
    return (t ? 'Checked ' + ago(t) + ' ago' : 'Not checked yet') + (errs.length ? ' · <span class="text-amber-300">' + esc(errs[0].name + ': ' + errs[0].error) + '</span>' : '');
  }

  // the page of its own (vaneapp.dev/inbox): rail, top bar and a sidebar with the views, the networks and the channels
  var PAGE = document.body.classList.contains('ibx-page');
  function side() {
    var el = document.getElementById('wsSide');
    if (!PAGE || !el) return;
    var n = function (net) { return S.items.filter(function (i) { return net === 'other' ? !LIMIT[i.network] : i.network === net; }).length; };
    var link = function (attr, val, on, icon, label, count) { return '<button type="button" class="ws-link" ' + attr + '="' + val + '"' + (on ? ' aria-current="page"' : '') + '>' + icon + '<span>' + label + '</span>' + (count ? '<span class="ws-badge">' + count + '</span>' : '') + '</button>'; };
    var dot = function (c) { return '<span class="ibx-sdot" style="background:' + c + '"></span>'; };
    el.innerHTML = '<div class="ws-brand"><b>vane</b><span>Inbox</span></div>' +
      '<div class="ws-wsname" data-initial="I"><p>Inbox</p><p class="mt-0.5 text-xs text-white/45">' + (S.counts.open ? S.counts.open + ' open' : 'All caught up') + '</p></div>' +
      '<nav class="ws-nav"><p class="ws-group">Views</p>' +
      link('data-st', 'open', S.status === 'open', dot('var(--v-acc)'), 'Open', S.counts.open) + link('data-st', 'done', S.status === 'done', dot('var(--t-green)'), 'Done', 0) + link('data-st', 'all', S.status === 'all', dot('var(--t-gray)'), 'All', 0) +
      '<p class="ws-group">Networks</p>' + link('data-net', 'all', S.net === 'all', dot('#8b8d98'), 'All networks', 0) +
      link('data-net', 'bluesky', S.net === 'bluesky', badge('bluesky'), 'Bluesky', n('bluesky')) + link('data-net', 'mastodon', S.net === 'mastodon', badge('mastodon'), 'Mastodon', n('mastodon')) + link('data-net', 'other', S.net === 'other', dot('#ff6600'), 'Watched (HN, dev.to, GitHub)', n('other')) +
      '<p class="ws-group">Channels</p>' + (S.channels.length ? S.channels.map(function (c) { return '<div class="ibx-ch">' + badge(c.type) + '<span class="min-w-0 flex-1 truncate">' + esc(c.name) + '</span>' + (c.error ? '<i title="' + esc(c.error) + '" class="ibx-cherr">!</i>' : '<i class="ibx-chok"></i>') + '</div>'; }).join('') : '<p class="ibx-chnone">No Bluesky or Mastodon channel yet.</p>') +
      '<a class="ws-link" href="' + (window.Vane && Vane.productUrl ? Vane.productUrl('post') : '/app') + '">' + dot('#8b8d98') + '<span>Connect a channel</span></a>' +
      '</nav><p class="ws-keys">Keys: j / k · e done · r reply</p><button type="button" class="ws-me ws-me-btn" data-account="1" aria-haspopup="menu" title="Your profile, sign out"><span class="ws-av">·</span><span class="min-w-0 truncate">Your account</span></button>';
    if (window.VaneShell) VaneShell.bar(['Inbox', S.status === 'open' ? 'Open' : S.status === 'done' ? 'Done' : 'All'], '');
  }

  function paint() {
    side();
    var nets = ['all', 'bluesky', 'mastodon', 'other'];
    box.innerHTML = '<div class="ibx">' +
      '<div class="ibx-head"><div><h2 class="ibx-h">Inbox' + (S.counts.open ? ' <span class="ibx-count">' + S.counts.open + '</span>' : '') + '</h2><p class="ibx-sub">Replies, mentions and quotes from your channels. Answer here; it goes out from the channel it came to. <span id="ibSync">' + syncLine() + '</span></p></div>' +
      '<div class="ibx-tools"><span class="ws-seg vp-seg" role="group">' + [['open', 'Open'], ['done', 'Done'], ['all', 'All']].map(function (x) { return '<button type="button" data-st="' + x[0] + '" aria-pressed="' + (S.status === x[0]) + '">' + x[1] + (x[0] === 'open' && S.counts.open ? ' · ' + S.counts.open : '') + '</button>'; }).join('') + '</span>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="ibRefresh">' + (S.busy ? 'Checking…' : 'Refresh') + '</button></div></div>' +
      '<div class="ibx-nets">' + nets.map(function (n) { return '<button type="button" class="ibx-chip' + (S.net === n ? ' on' : '') + '" data-net="' + n + '">' + (n === 'all' ? 'All networks' : n === 'other' ? 'Watched' : badge(n) + ' ' + NET[n][0]) + '</button>'; }).join('') + '</div>' +
      '<div class="ibx-panes"><div class="ibx-list" id="ibList">' + listHtml() + '</div><div class="ibx-right">' + detailHtml() + '</div></div></div>';
    wireForm();
  }

  function wireForm() {
    var ta = document.getElementById('ibText'), it = cur();
    if (!ta || !it) return;
    var lim = LIMIT[it.network], cnt = document.getElementById('ibCount');
    ta.addEventListener('input', function () { var n = Array.from(ta.value).length; cnt.textContent = n + ' / ' + lim; cnt.className = 'text-xs ' + (n > lim ? 'text-red-300' : 'text-white/40'); });
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });
    document.getElementById('ibForm').addEventListener('submit', function (e) { e.preventDefault(); send(); });
  }

  function send() {
    var it = cur(), ta = document.getElementById('ibText');
    if (!it || !ta || S.busy) return;
    var text = ta.value.trim();
    if (!text) return ta.focus();
    if (Array.from(text).length > LIMIT[it.network]) return Vane.toast('err', 'Too long for ' + NET[it.network][0] + '.');
    S.busy = true;
    var btn = document.querySelector('#ibForm button[type=submit]'); if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
    Vane.api('POST', '/api/inbox', { action: 'reply', id: it.id, text: text }).then(function (r) {
      S.busy = false;
      if (!r.ok) { if (btn) { btn.disabled = false; btn.textContent = 'Reply'; } return Vane.toast('err', r.error || 'Could not send the reply.'); }
      Vane.toast('ok', 'Reply sent.');
      var next = nextId(it.id); load().then(function () { if (S.status === 'open' && next) { S.sel = next; paint(); } });
    });
  }
  function nextId(id) { var l = shown(), i = l.findIndex(function (x) { return x.id === id; }); return l[i + 1] ? l[i + 1].id : l[i - 1] ? l[i - 1].id : null; }

  function toggleDone(id) {
    var it = S.items.filter(function (x) { return x.id === id; })[0]; if (!it) return;
    var to = it.status === 'done' ? 'open' : 'done', next = nextId(id);
    Vane.api('PATCH', '/api/inbox', { ids: [id], status: to }).then(function (r) {
      if (!r.ok) return Vane.toast('err', r.error || 'Could not change it.');
      if (S.status !== 'all') { S.items = S.items.filter(function (x) { return x.id !== id; }); S.sel = next; } else it.status = to;
      S.counts[to]++; S.counts[to === 'done' ? 'open' : 'done'] = Math.max(0, S.counts[to === 'done' ? 'open' : 'done'] - 1);
      paint();
    });
  }

  function onClick(e) {
    var t = e.target.closest ? e.target.closest('[data-id],[data-st],[data-net],[data-done],#ibRefresh') : null;
    if (!t) return;
    if (t.hasAttribute('data-id')) { S.sel = t.getAttribute('data-id'); return paint(); }
    if (t.hasAttribute('data-st')) { S.status = t.getAttribute('data-st'); S.sel = null; return load(); }
    if (t.hasAttribute('data-net')) { S.net = t.getAttribute('data-net'); if (!shown().some(function (i) { return i.id === S.sel; })) S.sel = shown()[0] ? shown()[0].id : null; return paint(); }
    if (t.hasAttribute('data-done')) return toggleDone(t.getAttribute('data-done'));
    if (t.id === 'ibRefresh' && !S.busy) {
      S.busy = true; paint();
      Vane.api('POST', '/api/inbox', { action: 'sync' }).then(function (r) { S.busy = false; if (!r.ok) Vane.toast('err', r.error || 'Could not check now.'); else if (r.data.fresh) Vane.toast('ok', r.data.fresh + ' new'); load(); });
    }
  }
  box.addEventListener('click', onClick);
  var sideEl = document.getElementById('wsSide');
  if (PAGE && sideEl) sideEl.addEventListener('click', function (e) { onClick(e); document.body.classList.remove('ibx-menu'); sideEl.classList.remove('open'); });
  document.addEventListener('keydown', function (e) {
    if (box.hidden || box.offsetParent === null && !PAGE || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || e.ctrlKey || e.metaKey || e.altKey) return;
    var l = shown(), i = l.findIndex(function (x) { return x.id === S.sel; });
    if (e.key === 'j' && l[i + 1]) { S.sel = l[i + 1].id; paint(); }
    else if (e.key === 'k' && i > 0) { S.sel = l[i - 1].id; paint(); }
    else if (e.key === 'e' && S.sel) toggleDone(S.sel);
    else if (e.key === 'r') { var ta = document.getElementById('ibText'); if (ta) { e.preventDefault(); ta.focus(); } }
  });

  function open() { if (!S.loaded) box.innerHTML = '<div class="glass-d rounded-3xl p-6 text-sm text-white/50">Loading your Inbox…</div>'; load(); }
  if (PAGE) {
    if (window.VaneShell) { VaneShell.mount('inbox'); VaneShell.bar(['Inbox', 'Open'], ''); }
    var menu = document.getElementById('wsMenu'), scrim = document.getElementById('wsScrim');
    if (menu) menu.addEventListener('click', function () { var o = sideEl.classList.toggle('open'); scrim.classList.toggle('open', o); menu.setAttribute('aria-expanded', String(o)); });
    if (scrim) scrim.addEventListener('click', function () { sideEl.classList.remove('open'); scrim.classList.remove('open'); });
    open();
  } else {
    document.addEventListener('vane:inbox', open);
    if (location.hash === '#inbox') open();
  }
})();
