(function () {
  'use strict';
  // The Cowork workspace: core. State, helpers, the shell (sidebar, header), the router, drawers and modals, and the screens that come before
  // the workspace itself (sign in, accept an invitation, create the workspace, the plan is needed). Sections register themselves with WS.register.
  var WS = window.WS = { S: { ws: null, role: null, meId: null, frozen: false, plan: null, members: [], invites: [], seats: null, items: [], channels: [], log: [], ready: false }, sections: [] };
  var $ = function (id) { return document.getElementById(id); };
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  WS.esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); };
  var esc = WS.esc;
  WS.api = function (m, p, b) {
    var write = m !== 'GET' && p.indexOf('/api/cowork/presence') !== 0;
    return Vane.api(m, p, b, { noRedirect: true }).then(function (r) { if (write && r.ok && WS.live) WS.live.mine = Date.now(); return r; });   // the presence layer must not "reload" for a change I just made myself
  };
  WS.toast = function (t, bad) { if (window.Vane && Vane.toast) Vane.toast(bad ? 'err' : 'ok', t); };
  WS.root = /^workspace\.vaneapp\.dev$/i.test(location.hostname) ? 'https://vaneapp.dev' : '';
  WS.productUrl = function (p) { return Vane.productUrl(p); };

  // ── icons (one stroke style)
  var P = { search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.3-4.3', home: 'M3 11l9-8 9 8M5 10v10h14V10', posts: 'M4 5h16v4H4zM4 12h7v7H4zM14 12h6v7h-6z', ideas: 'M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z', map: 'M12 5a2.5 2.5 0 100 .01M5 17a2.5 2.5 0 100 .01M19 17a2.5 2.5 0 100 .01M12 7.5v4M12 11.5L6 15M12 11.5l6 3.5', tasks: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2', plan: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', clients: 'M16 11a4 4 0 10-8 0M4 20c0-3.3 3.6-6 8-6s8 2.7 8 6', library: 'M5 4h5v16H5zM12 6h4v14h-4zM18 8l2 .5-3 11.5-2-.5', team: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20c0-3 3-5 7-5s7 2 7 5M17 4a3.5 3.5 0 010 7M18 15c2.5.4 4 2 4 4', analytics: 'M4 20V10M10 20V4M16 20v-8M22 20H2', ext: 'M7 17L17 7M9 7h8v8', check: 'M5 13l4 4L19 7', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', flask: 'M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3M8 15h8', spark: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z' };
  WS.icon = function (n, cls) { return '<svg viewBox="0 0 24 24" class="' + (cls || '') + '" aria-hidden="true"><path d="' + (P[n] || P.spark) + '"/></svg>'; };
  WS.emptyState = function (icon, title, text, action) { return '<div class="ws-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (P[icon] || P.spark) + '"/></svg><b>' + esc(title) + '</b><p class="mx-auto max-w-sm text-sm">' + esc(text) + '</p>' + (action || '') + '</div>'; };

  // ── small helpers
  var COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#ef4444'];
  WS.colorOf = function (label) { var s = String(label || '?'), h = 0, i; for (i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return COLORS[h % COLORS.length]; };
  WS.live = { surface: null, node: '', nx: null, ny: null, mine: 0, item: '' };   // sections tell the presence layer what board is on screen and what is being held
  WS.avatar = function (label, size) { var s = String(label || '?'), h = 0, i; for (i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; var ini = s.replace(/@.*/, '').slice(0, 2).toUpperCase() || '?'; return '<span class="ws-av" style="background:' + COLORS[h % COLORS.length] + (size ? ';width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size / 2.5) + 'px' : '') + '" title="' + esc(s) + '">' + esc(ini) + '</span>'; };
  WS.when = function (sec) { return sec ? new Date(sec * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'no time set'; };
  WS.ago = function (sec) { var d = Math.max(0, Math.floor(Date.now() / 1000) - sec); if (d < 60) return 'just now'; if (d < 3600) return Math.floor(d / 60) + ' min ago'; if (d < 86400) return Math.floor(d / 3600) + ' h ago'; return Math.floor(d / 86400) + ' d ago'; };
  WS.localValue = function (sec) { if (!sec) return ''; var d = new Date(sec * 1000), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  WS.countUp = function (root) {
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    [].forEach.call(root.querySelectorAll('[data-count]'), function (n) {
      var to = Number(n.getAttribute('data-count')) || 0;
      if (reduce || to === 0) { n.textContent = String(to); return; }
      var t0 = performance.now();
      (function tick(t) { var k = Math.min(1, (t - t0) / 700); n.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(tick); })(t0);
    });
  };
  // Roles: owner · manager (an editor who also approves or returns posts) · editor · analyst (reads everything, Analytics included) · viewer. Only the owner schedules and manages.
  WS.can = function (a) { var r = WS.S.role; if (r === 'owner') return true; if (r === 'manager') return a === 'view' || a === 'edit' || a === 'review' || a === 'approve'; if (r === 'editor') return a === 'view' || a === 'edit' || a === 'review'; return a === 'view'; };
  WS.roleName = function (r) { return { owner: 'Owner', manager: 'Manager', editor: 'Editor', analyst: 'Analyst', viewer: 'Viewer' }[r] || 'Viewer'; };
  /** Writes posts, ideas and tasks (owner, manager, editor). */
  WS.isEditor = function (r) { r = r || WS.S.role; return r === 'owner' || r === 'manager' || r === 'editor'; };
  /** How a person is called inside the team: their own name for it, else the account name, else the start of the e-mail. */
  WS.who = function (email) {
    var m = (WS.S.members || []).filter(function (x) { return x.email === email; })[0];
    return m ? (m.displayName || m.name || m.email.split('@')[0]) : String(email || '').split('@')[0];
  };
  // networks as people recognise them: a brand colour and a glyph (used by the post previews and the week strip)
  var NETS = { bluesky: ['Bluesky', '#1185fe', 'B'], mastodon: ['Mastodon', '#6364ff', 'M'], telegram: ['Telegram', '#29a9eb', 'T'], threads: ['Threads', '#e7e7ea', '@'], x: ['X', '#e7e7ea', 'X'], linkedin: ['LinkedIn', '#0a66c2', 'in'], discord: ['Discord', '#5865f2', 'D'], slack: ['Slack', '#e01e5a', 'S'], devto: ['dev.to', '#e7e7ea', 'dev'], hashnode: ['Hashnode', '#2962ff', 'H'], reddit: ['Reddit', '#ff4500', 'r'], facebook: ['Facebook', '#1877f2', 'f'], instagram: ['Instagram', '#e1306c', 'ig'], pinterest: ['Pinterest', '#e60023', 'P'], youtube: ['YouTube', '#ff0033', 'YT'], webhook: ['Webhook', '#8b8d98', '↗'], vane: ['Vane feed', '#7c83ff', 'V'] };
  WS.net = function (type) { var n = NETS[type] || [type || 'Channel', '#8b8d98', '•']; return { name: n[0], color: n[1], glyph: n[2] }; };
  WS.chan = function (id) { return WS.S.channels.filter(function (x) { return x.id === id; })[0] || null; };
  WS.netBadge = function (type, size) { var n = WS.net(type), dark = /#e7e7ea/.test(n.color); return '<span class="wv-net" title="' + WS.esc(n.name) + '" style="--n:' + n.color + ';' + (size ? 'width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.45) + 'px;' : '') + (dark ? 'color:#0b0b0e;' : '') + '">' + WS.esc(n.glyph) + '</span>'; };
  var STATUS = { draft: ['Draft', 'gray'], returned: ['Returned', 'red'], review: ['In review', 'amber'], approved: ['Approved', 'green'], scheduled: ['Scheduled', 'blue'] };
  WS.statusPill = function (st) { var s = STATUS[st] || [st, 'gray']; return '<span class="wv-pill t-' + s[1] + '">' + WS.esc(s[0]) + '</span>'; };
  WS.when = function (t) {
    if (!t) return 'No time yet';
    var d = new Date(t * 1000), today = new Date(), tm = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    var day = d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === tm.toDateString() ? 'Tomorrow' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
    return day + ' · ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  /** a post as it will look on the network: who posts it, where, the text, the picture; the footer is for the team */
  WS.postPreview = function (it, foot) {
    var ch = (it.channelIds || []).map(WS.chan).filter(Boolean), first = ch[0], ws = (WS.S.ws && WS.S.ws.name) || 'Your brand';
    var handle = first ? first.name : 'No channel yet';
    var media = it.mediaUrl ? (/\.(mp4|mov|webm)(\?|$)/i.test(it.mediaUrl) ? '<div class="wv-media wv-video">▶ Video</div>' : '<div class="wv-media"><img src="' + WS.esc(it.mediaUrl) + '" alt="" loading="lazy" /></div>') : '';
    return '<article class="wv-post" data-open="' + WS.esc(it.id) + '" tabindex="0" data-status="' + WS.esc(it.status) + '">' +
      '<header><span class="wv-brand">' + WS.esc(ws.trim().charAt(0).toUpperCase()) + '</span><span class="min-w-0 flex-1"><b>' + WS.esc(ws) + '</b><small>' + WS.esc(handle) + '</small></span>' +
      '<span class="wv-nets">' + (ch.length ? ch.map(function (c) { return WS.netBadge(c.type); }).join('') : '') + '</span></header>' +
      '<p class="wv-text">' + WS.esc(it.content || 'Empty post') + '</p>' + media +
      '<footer>' + WS.statusPill(it.status) + '<span class="wv-time">' + WS.esc(WS.when(it.scheduledAt)) + '</span>' + (it.comments ? '<span class="wv-com">' + it.comments + ' 💬</span>' : '') + '<span class="flex-1"></span>' + WS.avatar(it.authorEmail, 22) + (foot || '') + '</footer></article>';
  };
  WS.chanName = function (id) { var c = WS.S.channels.filter(function (x) { return x.id === id; })[0]; return c ? c.name : 'removed channel'; };

  // ── drawers and modals (focus is kept inside, Escape closes)
  var layer = $('layer'), lastFocus = null;
  function close() { layer.innerHTML = ''; document.body.style.overflow = ''; if (lastFocus && lastFocus.focus) lastFocus.focus(); if (WS.onClose) { var f = WS.onClose; WS.onClose = null; f(); } }
  WS.close = close;
  function open(kind, html, onClose) {
    lastFocus = document.activeElement;
    layer.innerHTML = '<div class="ws-drawer-wrap open" role="dialog" aria-modal="true"><div class="scrim" data-close="1"></div><div class="' + (kind === 'drawer' ? 'ws-drawer' : 'ws-modal') + '" id="ws-pane">' + html + '</div></div>';
    document.body.style.overflow = 'hidden'; WS.onClose = onClose || null;
    var pane = $('ws-pane'); var f = pane.querySelector('[autofocus],textarea,input,select,button'); if (f) f.focus();
    return pane;
  }
  WS.drawer = function (html, onClose) { return open('drawer', html, onClose); };
  WS.modal = function (html, onClose) { return open('modal', html, onClose); };
  WS.confirm = function (title, text, okLabel) {
    return new Promise(function (resolve) {
      var pane = WS.modal('<h3 class="text-lg font-semibold">' + esc(title) + '</h3><p class="mt-2 text-sm text-white/60">' + esc(text) + '</p><div class="mt-5 flex justify-end gap-2"><button class="btn btn-ghost btn-sm" data-no="1">Cancel</button><button class="btn btn-white btn-sm" data-yes="1" autofocus>' + esc(okLabel || 'Confirm') + '</button></div>');
      WS.onClose = function () { resolve(false); };
      pane.addEventListener('click', function (e) { if (e.target.closest('[data-yes]')) { WS.onClose = null; close(); resolve(true); } else if (e.target.closest('[data-no]')) close(); });
    });
  };
  layer.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && layer.firstChild) close(); });

  // ── sections and router
  WS.register = function (def) { WS.sections.push(def); WS.sections.sort(function (a, b) { return a.order - b.order; }); };
  var current = null, curSec = null;
  function route() {
    var h = (location.hash || '').replace(/^#\/?/, ''), parts = h.split('/'), id = parts[0] || 'home';
    var sec = WS.sections.filter(function (s) { return s.id === id && visible(s); })[0] || WS.sections[0];
    if (!sec) return;
    current = sec.id; curSec = sec;
    drawSide(); $('wsTopTitle').textContent = sec.label;
    if (window.VaneShell) { VaneShell.mount(WS.S.solo ? 'workspace' : 'workspace', { search: true }); VaneShell.bar([WS.S.ws ? WS.S.ws.name : 'Workspace', sec.label], WS.S.me || ''); }
    var old = $('view'), view = document.createElement('div');   // a fresh element each time: the entrance animation restarts and no old listener survives
    view.id = 'view'; view.className = 'ws-view'; old.parentNode.replaceChild(view, old);
    close();
    sec.render(view, parts.slice(1));
    if (sec.id !== 'home') {   // an icon tile before the title; sections repaint their header, so it is put back whenever it goes missing
      var tile = function () { var h1 = view.querySelector('.ws-h1'); if (h1 && !h1.querySelector('.ws-h1ico')) h1.insertAdjacentHTML('afterbegin', '<span class="ws-h1ico">' + WS.icon(sec.icon) + '</span>'); };
      tile(); try { new MutationObserver(tile).observe(view, { childList: true, subtree: true }); } catch (e) { /* decoration only */ }
    }
    $('wsSide').classList.remove('open'); $('wsScrim').classList.remove('open'); $('wsMenu').setAttribute('aria-expanded', 'false');
    window.scrollTo(0, 0);
  }
  WS.go = function (id, sub) { var t = '#/' + id + (sub ? '/' + sub : ''); if (location.hash === t) route(); else location.hash = t; };
  var visible = function (s) { if (WS.S.solo && (s.id === 'team' || s.id === 'clients')) return false; return !s.roles || s.roles.indexOf(WS.S.role) !== -1; };   // Pro Lab: a workspace of one person has no team and no clients
  WS.refresh = function (quiet) { return loadState().then(function () { if (!WS.S.ready) return; drawSide(); if (curSec && curSec.update && quiet) curSec.update($('view'), (location.hash || '').replace(/^#\/?/, '').split('/').slice(1)); }); };

  var GROUP = { posts: 'Create', ideas: 'Create', map: 'Create', tasks: 'Organize', plan: 'Organize', clients: 'Organize', library: 'Organize', insights: 'Grow', experiments: 'Grow', team: 'People' };
  function drawSide() {
    var S = WS.S, side = $('wsSide'), items = WS.sections.filter(visible), lastGroup = '';
    var link = function (s) { return '<button type="button" class="ws-link" data-go="' + s.id + '"' + (current === s.id ? ' aria-current="page"' : '') + '>' + WS.icon(s.icon) + '<span>' + esc(s.label) + '</span>' + (s.badge ? (function () { var n = s.badge(); return n ? '<span class="ws-badge">' + n + '</span>' : ''; })() : '') + '</button>'; };
    side.innerHTML = '<div class="ws-brand"><b>vane</b><span>' + (S.solo ? 'Pro Lab' : 'Workspace') + '</span></div>' +
      '<div class="ws-wsname" data-initial="' + esc((S.ws.name || 'W').trim().charAt(0).toUpperCase()) + '"><p>' + esc(S.ws.name) + '</p><p class="mt-0.5 text-xs text-white/45">' + esc(WS.roleName(S.role)) + (S.frozen ? ' · paused' : '') + '</p></div>' +
      '<nav class="ws-nav"><button type="button" class="ws-link ws-search" data-search="1">' + WS.icon('search') + '<span>Search</span><kbd>Ctrl K</kbd></button>' + items.map(function (s2) { var g = GROUP[s2.id] || '', out = g && g !== lastGroup ? '<p class="ws-group">' + g + '</p>' : ''; lastGroup = g || lastGroup; return out + link(s2); }).join('') + '<div class="ws-sep"></div>' +
      (S.analytics ? '<a class="ws-link" href="' + WS.productUrl('analytics') + '?from=workspace' + (S.role === 'owner' ? '' : '&team=1') + '#overview" data-ext="analytics">' + WS.icon('analytics') + '<span>Analytics</span>' + WS.icon('ext', 'ml-auto !h-3.5 !w-3.5 opacity-60') + '</a>' : '') +
      '<a class="ws-link" href="' + WS.productUrl('post') + '">' + WS.icon('posts') + '<span>Vane Post</span>' + WS.icon('ext', 'ml-auto !h-3.5 !w-3.5 opacity-60') + '</a></nav>' +
      '<button type="button" class="ws-me ws-me-btn" data-account="1" aria-haspopup="menu" title="Your profile, sign out">' + WS.avatar(S.me || '') + '<span class="min-w-0 truncate">' + esc(S.me || '') + '</span></button>';
  }
  $('wsSide').addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('[data-go]') : null; if (b) WS.go(b.getAttribute('data-go')); });
  $('wsMenu').addEventListener('click', function () { var o = $('wsSide').classList.toggle('open'); $('wsScrim').classList.toggle('open', o); $('wsMenu').setAttribute('aria-expanded', String(o)); });
  $('wsScrim').addEventListener('click', function () { $('wsSide').classList.remove('open'); $('wsScrim').classList.remove('open'); });
  window.addEventListener('hashchange', function () { if (WS.S.ready) route(); });

  // ── state
  function loadState() {
    return Promise.all([WS.api('GET', '/api/cowork/workspace'), WS.api('GET', '/api/cowork/items')]).then(function (res) {
      var w = res[0], it = res[1];
      if (!w.ok) return w;
      var d = w.data, S = WS.S;
      if (!d.workspace) { S.ready = false; return w; }
      S.ws = d.workspace; S.role = d.role; S.meId = d.meId; S.frozen = d.frozen; S.solo = d.solo === true; S.analytics = d.analytics !== false; S.plan = d.plan; S.members = d.members; S.invites = d.invites || []; S.seats = d.seats;
      var me = d.members.filter(function (m) { return m.userId === d.meId; })[0]; S.me = me ? me.email : '';
      if (it.ok) { S.items = it.data.items; S.channels = it.data.channels; S.log = it.data.log; }
      S.ready = true;
      return w;
    });
  }

  // ── screens before the workspace
  function gate(html) { $('app').hidden = true; var g = $('gate'); g.hidden = false; g.innerHTML = '<div class="ws-card">' + html + '</div>'; return g; }
  var logoRow = '<div class="mb-5 flex items-center gap-2"><b class="text-xl">vane</b><span class="ws-chip acc">Workspace</span></div>';
  function signedOut() {
    gate(logoRow + '<h1 class="ws-h1">Your team’s home for content</h1><p class="ws-sub">Ideas, a shared post board, approvals, clients and results. Sign in to open your workspace.</p><div class="mt-6 flex flex-wrap gap-2"><a class="btn btn-white" href="' + Vane.loginUrl() + '">Sign in</a><a class="btn btn-ghost" href="' + Vane.loginUrl() + '">Create an account</a></div>');
  }
  function joinScreen(token) {
    gate(logoRow + '<h1 class="ws-h1">You were invited to a workspace</h1><p class="ws-sub">Accept to join the team. You do not need a plan: the owner pays for the workspace.</p><div class="mt-6 flex flex-wrap gap-2"><button class="btn btn-white" id="jn">Join the workspace</button><a class="btn btn-ghost" href="#/home" id="jnNo">Not now</a></div><p id="jnErr" class="mt-3 text-sm text-rose-300"></p>');
    $('jn').addEventListener('click', function () {
      $('jn').disabled = true;
      WS.api('POST', '/api/cowork/invites', { accept: token }).then(function (r) {
        if (!r.ok) { $('jn').disabled = false; $('jnErr').textContent = r.error || 'This invite does not work.'; return; }
        history.replaceState(null, '', location.pathname + '#/home'); boot();
      });
    });
    $('jnNo').addEventListener('click', function (e) { e.preventDefault(); history.replaceState(null, '', location.pathname); boot(true); });
  }
  function noWorkspace(d) {
    var plan = WS.root + '/checkout?plan=cowork';
    var inbox = WS.S.inbox || [];
    var invites = inbox.length ? '<div class="mb-6 space-y-2">' + inbox.map(function (i) { return '<div class="ws-role"><div class="min-w-0 flex-1"><b>' + esc(i.workspaceName) + '</b>Invited by ' + esc(i.invitedBy) + ' as ' + esc(i.role) + '</div><button class="btn btn-white btn-sm" data-acc="' + esc(i.id) + '">Accept</button><button class="btn btn-ghost btn-sm" data-dec="' + esc(i.id) + '">Decline</button></div>'; }).join('') + '</div>' : '';
    var create = d.canCreate
      ? (d.soloOnly ? '<h1 class="ws-h1">Create your Pro Lab workspace</h1><p class="ws-sub">Your own place to think and plan: an ideas board, a mind map, a content plan, a library, Notion and AI in the editor, next to your posts.</p><ol class="ws-steps"><li><span class="min-w-0">Name it (your brand or project).</span></li><li><span class="min-w-0">Write ideas and drafts, plan them on the calendar.</span></li><li><span class="min-w-0">Schedule a draft straight to your channels.</span></li></ol>' : '<h1 class="ws-h1">Create your workspace</h1><p class="ws-sub">One place where your team proposes posts and ideas, you approve and schedule, and clients see their results.</p><ol class="ws-steps"><li>Name it (your agency, brand or project).</li><li>Invite people and give each a role.</li><li>Pick the channels they may write for, and start.</li></ol>') + '<form id="wsCreate" class="flex flex-col gap-2 sm:flex-row" autocomplete="off"><input class="field min-w-0 flex-1" id="wsName" maxlength="60" placeholder="Workspace name" aria-label="Workspace name" /><button class="btn btn-white" type="submit">Create</button></form>'
      : '<h1 class="ws-h1">Workspace needs a Cowork plan</h1><p class="ws-sub">Your team works in a shared workspace: an ideas board, a mind map, a post board with approvals, tasks, a plan, client reports and more. The owner subscribes; everybody they invite works for free (5 seats included).</p><div class="mt-5 flex flex-wrap gap-2"><a class="btn btn-white" href="' + plan + '">Get Cowork</a></div><p class="mt-4 text-xs text-white/45">Were you invited? Open the link from the e-mail, or accept the invitation here when it appears.</p>';
    gate(logoRow + invites + create + '<p id="wsGErr" class="mt-3 text-sm text-rose-300"></p>');
    var f = $('wsCreate');
    if (f) f.addEventListener('submit', function (e) { e.preventDefault(); WS.api('POST', '/api/cowork/workspace', { name: $('wsName').value }).then(function (r) { if (!r.ok) return ($('wsGErr').textContent = r.error || 'Could not create.'); boot(); }); });
    $('gate').onclick = function (e) {
      var a = e.target.closest ? e.target.closest('[data-acc],[data-dec]') : null;
      if (!a) return;
      var acc = a.hasAttribute('data-acc');
      WS.api('POST', '/api/cowork/inbox', { action: acc ? 'accept' : 'decline', inviteId: a.getAttribute(acc ? 'data-acc' : 'data-dec') }).then(function (r) { if (!r.ok) return ($('wsGErr').textContent = r.error || 'Could not do that.'); boot(); });
    };
  }

  // ── boot
  function boot(skipJoin) {
    var m = /^#join\/([0-9a-f]{64})$/.exec(location.hash);
    WS.api('GET', '/api/cowork/workspace').then(function (w) {
      if (w.status === 401) return signedOut();
      if (m && !skipJoin) return joinScreen(m[1]);
      if (!w.ok) return gate(logoRow + '<h1 class="ws-h1">Workspace is not available</h1><p class="ws-sub">' + esc(w.error || 'Please try again in a moment.') + '</p>');
      if (w.data.workspace) return loadState().then(function () { start(); });
      WS.api('GET', '/api/cowork/inbox').then(function (i) { WS.S.inbox = i.ok ? i.data.invites : []; noWorkspace(w.data); });
    });
  }
  function start() {
    $('gate').hidden = true; $('app').hidden = false;
    if (WS.S.frozen) WS.frozenBanner = true;
    if (!/^#\//.test(location.hash)) history.replaceState(null, '', location.pathname + '#/home');
    route();
    if (WS.poll) clearInterval(WS.poll);
    WS.poll = setInterval(function () { if (!document.hidden && !layer.firstChild && !(WS.presence && WS.presence.fresh())) WS.refresh(true); }, 30000);   // the safety net: not needed while the live layer is answering
    if (WS.presence) WS.presence.start();
  }
  WS.boot = boot;
  WS.frozenHtml = function () {
    var S = WS.S; if (!S.frozen) return '';
    return '<div class="ws-banner"><b>This workspace is paused.</b><span class="text-white/65">' + (S.role === 'owner' ? 'Your ' + (S.solo ? 'Pro Lab' : 'Cowork') + ' plan has ended. Everything is kept; renew to edit again.' : 'The owner’s Cowork plan has ended. You can still read and comment.') + '</span>' + (S.role === 'owner' ? '<a class="btn btn-white btn-sm" href="' + WS.root + '/checkout?plan=cowork">Renew</a>' : '') + '</div>';
  };
})();
