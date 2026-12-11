/* Inbox (Vane Post → Inbox): replies, mentions and quotes from your Bluesky and Mastodon channels in one list; answer without leaving.
   GET/POST/PATCH /api/inbox (functions/api/inbox.ts). Keys: j / k move, e marks done, r focuses the reply, Ctrl+Enter sends. */
(function () {
  'use strict';
  var box = document.getElementById('viewInbox');
  if (!box || !window.Vane) return;
  var S = { items: [], counts: { open: 0, done: 0 }, channels: [], status: 'open', net: 'all', sel: null, busy: false, loaded: false };
  var LIMIT = { bluesky: 300, mastodon: 500 };
  // Real brand marks (same path data Vane Post uses for its own connect dialog: public/assets/dashboard.js), not a drawn letter badge.
  var NET = {
    bluesky: { name: 'Bluesky', color: '#1185fe', icon: 'M5.202 2.857C7.954 4.922 10.913 9.11 12 11.358c1.087-2.247 4.046-6.436 6.798-8.501C20.783 1.366 24 .213 24 3.883c0 .732-.42 6.156-.667 7.037-.856 3.061-3.978 3.842-6.755 3.37 4.854.826 6.089 3.562 3.422 6.299-5.065 5.196-7.28-1.304-7.847-2.97-.104-.305-.152-.448-.153-.327 0-.121-.05.022-.153.327-.568 1.666-2.782 8.166-7.847 2.97-2.667-2.737-1.432-5.473 3.422-6.3-2.777.473-5.899-.308-6.755-3.369C.42 10.04 0 4.615 0 3.883c0-3.67 3.217-2.517 5.202-1.026' },
    mastodon: { name: 'Mastodon', color: '#6364ff', icon: 'M23.268 5.313c-.35-2.578-2.617-4.61-5.304-5.004C17.51.242 15.792 0 11.813 0h-.03c-3.98 0-4.835.242-5.288.309C3.882.692 1.496 2.518.917 5.127.64 6.412.61 7.837.661 9.143c.074 1.874.088 3.745.26 5.611.118 1.24.325 2.47.62 3.68.55 2.237 2.777 4.098 4.96 4.857 2.336.792 4.849.923 7.256.38.265-.061.527-.132.786-.213.585-.184 1.27-.39 1.774-.753a.057.057 0 0 0 .023-.043v-1.809a.052.052 0 0 0-.02-.041.053.053 0 0 0-.046-.01 20.282 20.282 0 0 1-4.709.545c-2.73 0-3.463-1.284-3.674-1.818a5.593 5.593 0 0 1-.319-1.433.053.053 0 0 1 .066-.054c1.517.363 3.072.546 4.632.546.376 0 .75 0 1.125-.01 1.57-.044 3.224-.124 4.768-.422.038-.008.077-.015.11-.024 2.435-.464 4.753-1.92 4.989-5.604.008-.145.03-1.52.03-1.67.002-.512.167-3.63-.024-5.545zm-3.748 9.195h-2.561V8.29c0-1.309-.55-1.976-1.67-1.976-1.23 0-1.846.79-1.846 2.35v3.403h-2.546V8.663c0-1.56-.617-2.35-1.848-2.35-1.112 0-1.668.668-1.67 1.977v6.218H4.822V8.102c0-1.31.337-2.35 1.011-3.12.696-.77 1.608-1.164 2.74-1.164 1.311 0 2.302.5 2.962 1.498l.638 1.06.638-1.06c.66-.999 1.65-1.498 2.96-1.498 1.13 0 2.043.395 2.74 1.164.675.77 1.012 1.81 1.012 3.12z' },
    devto: { name: 'dev.to', color: '#e7e7ea', icon: 'M7.42 10.05c-.18-.16-.46-.23-.84-.23H6l.02 2.44.04 2.45.56-.02c.41 0 .63-.07.83-.26.24-.24.26-.36.26-2.2 0-1.91-.02-1.96-.29-2.18zM0 4.94v14.12h24V4.94H0zM8.56 15.3c-.44.58-1.06.77-2.53.77H4.71V8.53h1.4c1.67 0 2.16.18 2.6.9.27.43.29.6.32 2.57.05 2.23-.02 2.73-.47 3.3zm5.09-5.47h-2.47v1.77h1.52v1.28l-.72.04-.75.03v1.77l1.22.03 1.2.04v1.28h-1.6c-1.53 0-1.6-.01-1.87-.3l-.3-.28v-3.16c0-3.02.01-3.18.25-3.48.23-.31.25-.31 1.88-.31h1.64v1.3zm4.68 5.45c-.17.43-.64.79-1 .79-.18 0-.45-.15-.67-.39-.32-.32-.45-.63-.82-2.08l-.9-3.39-.45-1.67h.76c.4 0 .75.02.75.05 0 .06 1.16 4.54 1.26 4.83.04.15.32-.7.73-2.3l.66-2.52.74-.04c.4-.02.73 0 .73.04 0 .14-1.67 6.38-1.8 6.68z' },
    github: { name: 'GitHub', color: '#e7e7ea', icon: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12' },
    hn: { name: 'Hacker News', color: '#ff6600', letter: 'Y' }
  };
  var KIND = { reply: 'replied', mention: 'mentioned you', quote: 'quoted you' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function badge(n) {
    var x = NET[n] || { name: n, color: '#8b8d98', letter: (n || '•').charAt(0).toUpperCase() };
    var dark = /e7e7ea/.test(x.color);
    var inner = x.icon ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + x.icon + '"/></svg>' : esc(x.letter);
    return '<span class="wv-net" title="' + esc(x.name) + '" style="--n:' + x.color + ';' + (dark ? 'color:#0b0b0e;' : '') + '">' + inner + '</span>';
  }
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
      '<div class="ibx-nets">' + nets.map(function (n) { return '<button type="button" class="ibx-chip' + (S.net === n ? ' on' : '') + '" data-net="' + n + '">' + (n === 'all' ? 'All networks' : n === 'other' ? 'Watched' : badge(n) + ' ' + NET[n].name) + '</button>'; }).join('') + '</div>' +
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
    if (Array.from(text).length > LIMIT[it.network]) return Vane.toast('err', 'Too long for ' + NET[it.network].name + '.');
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
