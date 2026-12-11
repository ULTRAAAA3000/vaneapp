(function () {
  'use strict';
  // Media Kit: edit the public page (/kit/<address>) and see it as a brand will, with your own live numbers.
  var esc = CR.esc;
  var COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6'];
  var K = null, cand = [], stats = {}, suggest = '', saved = '', links = [], linkTotal = 0;

  function blank() { return { slug: suggest, title: '', tagline: '', bio: '', niche: '', email: '', accent: COLORS[0], rates: [], show: { followers: true, reach: true, engagement: true, posts: false, top: true, links: false }, topPosts: [], published: false }; }
  var snap = function () { return JSON.stringify(K); };

  // the kit as brands see it: a storefront (cover, who, live numbers, networks, packages with prices, work that performed)
  var NETS = { bluesky: ['Bluesky', '#1185fe', 'B'], mastodon: ['Mastodon', '#6364ff', 'M'], telegram: ['Telegram', '#29a9eb', 'T'], threads: ['Threads', '#e7e7ea', '@'], x: ['X', '#e7e7ea', 'X'], linkedin: ['LinkedIn', '#0a66c2', 'in'], discord: ['Discord', '#5865f2', 'D'], youtube: ['YouTube', '#ff0033', 'YT'], instagram: ['Instagram', '#e1306c', 'ig'], devto: ['dev.to', '#e7e7ea', 'dev'] };
  function net(t) { var n = NETS[t] || [t, '#8b8d98', '•']; return '<span class="wv-net" style="--n:' + n[1] + ';' + (/e7e7ea/.test(n[1]) ? 'color:#0b0b0e;' : '') + '" title="' + esc(n[0]) + '">' + esc(n[2]) + '</span>'; }
  function preview() {
    var s = [];
    if (K.show.followers) s.push([CR.num(stats.followers || 0), 'Followers']);
    if (K.show.reach) s.push([CR.num(stats.reach || 0), 'Views, 90 days']);
    if (K.show.engagement) s.push([stats.engagement === null || stats.engagement === undefined ? '–' : stats.engagement + '%', 'Engagement']);
    if (K.show.posts) s.push([CR.num(stats.posts || 0), 'Posts, 90 days']);
    var picked = K.show.top ? cand.filter(function (c) { return K.topPosts.indexOf(c.id) >= 0; }) : [];
    var lk = K.show.links ? links.filter(function (l) { return l.clicks > 0; }).slice(0, 5) : [];
    var chans = K.show.followers && stats.channels ? stats.channels : [];
    var name = K.title || 'Your name', rates = K.rates.filter(function (r) { return r.label; });
    return '<div class="ck" style="--a:' + esc(K.accent) + '"><div class="ck-cover"></div><div class="ck-body">' +
      '<div class="ck-who"><span class="ck-ava">' + esc(name.trim().charAt(0).toUpperCase() || 'Y') + '</span>' + (K.email ? '<span class="ck-cta">Book a collab</span>' : '') + '</div>' +
      '<h3 class="ck-name' + (K.title ? '' : ' dim') + '">' + esc(name) + '</h3>' +
      '<p class="ck-tag' + (K.tagline ? '' : ' dim') + '">' + esc(K.tagline || 'A one-line pitch') + '</p>' +
      '<div class="ck-chips">' + (K.niche ? K.niche.split(/[,·]/).map(function (x) { return x.trim() ? '<span>' + esc(x.trim()) + '</span>' : ''; }).join('') : '') + chans.map(function (c) { return '<span class="ck-net">' + net(c.type) + CR.num(c.followers) + '</span>'; }).join('') + '</div>' +
      (K.bio ? '<p class="ck-bio">' + esc(K.bio) + '</p>' : '') +
      (s.length ? '<div class="ck-stats">' + s.map(function (x) { return '<div><b>' + esc(x[0]) + '</b><span>' + esc(x[1]) + '</span></div>'; }).join('') + '</div>' : '') +
      (rates.length ? '<h4 class="ck-h">Packages</h4><div class="ck-packs">' + rates.map(function (r, i) { return '<div class="ck-pack' + (i === 0 ? ' top' : '') + '"><b>' + esc(r.label) + '</b>' + (r.note ? '<small>' + esc(r.note) + '</small>' : '') + '<strong>' + esc(r.price || 'Ask') + '</strong></div>'; }).join('') + '</div>' : '') +
      (picked.length ? '<h4 class="ck-h">Work that performed</h4><div class="ck-posts">' + picked.map(function (p) { return '<div><p>' + esc(p.text.slice(0, 140)) + (p.text.length > 140 ? '…' : '') + '</p><small>' + CR.num(p.views) + ' views · ' + CR.num(p.reactions) + ' reactions</small></div>'; }).join('') + '</div>' : '') +
      (lk.length ? '<h4 class="ck-h">Links people open</h4><div class="ck-links">' + lk.map(function (l) { return '<div><span>' + esc(linkLabel(l.url)) + '</span><b>' + CR.num(l.clicks) + '</b></div>'; }).join('') + '</div>' : '') +
      '</div></div>';
  }
  function linkLabel(u) { try { var x = new URL(u), t = (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, ''); return t.length > 60 ? t.slice(0, 57) + '…' : t; } catch (e) { return String(u).slice(0, 60); } }
  function linkList() {
    if (!links.length) return '<p class="text-xs text-white/45">Nothing yet. When you write a post, tick “Count clicks on links”: the link is swapped for a short one and every open is counted here, per network.</p>';
    return '<div class="cr-links">' + links.slice(0, 12).map(function (l) {
      var nets = l.networks.filter(function (n) { return n.clicks > 0; }).map(function (n) { return esc(n.network || 'other') + ' ' + CR.num(n.clicks); }).join(' · ');
      return '<div class="cr-link"><span class="min-w-0 flex-1"><a href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer" class="block truncate">' + esc(linkLabel(l.url)) + '</a>' + (nets ? '<small class="block text-white/45">' + nets + '</small>' : '') + '</span><b>' + CR.num(l.clicks) + '</b></div>';
    }).join('') + '</div>';
  }
  function rateRow(r, i) {
    return '<div class="cr-rate" data-i="' + i + '"><input class="field" data-f="label" maxlength="50" placeholder="e.g. Sponsored post" value="' + esc(r.label) + '" aria-label="Service" /><input class="field cr-price" data-f="price" maxlength="30" placeholder="$300" value="' + esc(r.price) + '" aria-label="Price" /><input class="field cr-note" data-f="note" maxlength="120" placeholder="Note (optional)" value="' + esc(r.note) + '" aria-label="Note" /><button type="button" class="btn btn-ghost btn-sm" data-delrate="' + i + '" aria-label="Remove">' + CR.icon('trash', 'h-4 w-4') + '</button></div>';
  }
  function chk(k, label) { return '<label class="cr-chk"><input type="checkbox" data-show="' + k + '"' + (K.show[k] ? ' checked' : '') + ' /> ' + esc(label) + '</label>'; }

  function paint(view) {
    var live = K.published && saved && JSON.parse(saved).published, url = CR.origin + '/kit/' + K.slug;
    view.innerHTML = '<div class="ws-head"><div><h1 class="ws-h1">Media kit</h1><p class="ws-sub">One page for brands: who you are, your audience with live numbers, your rates and the posts that worked. You choose what is shown.</p></div>' +
      '<div class="flex flex-wrap items-center gap-2">' + (live ? '<button class="btn btn-ghost" data-copy="' + esc(url) + '">' + CR.icon('copy', 'mr-1 inline h-4 w-4') + ' Copy link</button><a class="btn btn-ghost" href="' + esc(url) + '" target="_blank" rel="noopener">View page ' + CR.icon('ext', 'ml-1 inline h-3.5 w-3.5') + '</a>' : '') + '<button class="btn btn-white" id="kSave">Save</button></div></div>' +
      '<div class="cr-split"><form class="ws-card ws-form" id="kForm" autocomplete="off" novalidate>' +
        '<h2 class="ws-h2">About you</h2>' +
        '<label>Address<span class="cr-addr"><i>vaneapp.dev/kit/</i><input class="field" id="kSlug" maxlength="30" value="' + esc(K.slug) + '" spellcheck="false" /></span></label>' +
        '<label>Name or title<input class="field w-full" id="kTitle" maxlength="60" value="' + esc(K.title) + '" placeholder="Anna Kovalenko" /></label>' +
        '<label>One-line pitch<input class="field w-full" id="kTag" maxlength="120" value="' + esc(K.tagline) + '" placeholder="Travel stories for curious people" /></label>' +
        '<label>Niche<input class="field w-full" id="kNiche" maxlength="40" value="' + esc(K.niche) + '" placeholder="Travel, Tech, Food…" /></label>' +
        '<label>About<textarea class="field w-full" id="kBio" rows="5" maxlength="1200" placeholder="Who you make content for and what makes it yours.">' + esc(K.bio) + '</textarea></label>' +
        '<label>Contact e-mail shown on the page<input class="field w-full" id="kEmail" maxlength="120" type="email" value="' + esc(K.email) + '" placeholder="hello@example.com" /></label>' +
        '<label>Accent colour</label><div class="cr-colors">' + COLORS.map(function (c) { return '<button type="button" class="cr-sw" data-color="' + c + '" style="background:' + c + '" aria-label="' + c + '" aria-pressed="' + (K.accent === c) + '"></button>'; }).join('') + '<input type="color" id="kColor" value="' + esc(K.accent) + '" aria-label="Custom colour" /></div>' +
        '<h2 class="ws-h2 mt-6">Numbers brands see</h2><p class="text-xs text-white/45">Live from your own channels, the last 90 days. Switch off anything you do not want to show.</p>' +
        '<div class="cr-chks">' + chk('followers', 'Followers') + chk('reach', 'Views') + chk('engagement', 'Engagement') + chk('posts', 'Posts count') + chk('top', 'Posts that worked') + chk('links', 'Link clicks') + '</div>' +
        '<h2 class="ws-h2 mt-6">Link clicks · 90 days' + (linkTotal ? ' · ' + CR.num(linkTotal) + ' in total' : '') + '</h2>' + linkList() +
        '<h2 class="ws-h2 mt-6">Rates</h2><div id="kRates">' + K.rates.map(rateRow).join('') + '</div>' +
        '<button type="button" class="btn btn-ghost btn-sm mt-2" id="kAddRate"' + (K.rates.length >= 8 ? ' disabled' : '') + '>' + CR.icon('plus', 'mr-1 inline h-4 w-4') + ' Add a rate</button>' +
        '<h2 class="ws-h2 mt-6">Posts that worked · pick up to 6</h2>' + (cand.length ? '<div class="cr-posts">' + cand.slice(0, 12).map(function (c) {
          var on = K.topPosts.indexOf(c.id) >= 0;
          return '<label class="cr-pick' + (on ? ' on' : '') + '"><input type="checkbox" data-top="' + esc(c.id) + '"' + (on ? ' checked' : '') + ' /><span class="min-w-0 flex-1"><span class="block truncate">' + esc(c.text) + '</span><small>' + CR.num(c.views) + ' views · ' + CR.num(c.reactions) + ' reactions</small></span></label>'; }).join('') + '</div>' : '<p class="text-sm text-white/45">Your best posts appear here once your channels have results.</p>') +
        '<div class="cr-pub"><div><b>Publish the page</b><p class="text-xs text-white/50">Anyone with the link can open it. Unpublish at any time.</p></div><button type="button" class="cr-switch" role="switch" id="kPub" aria-checked="' + K.published + '" aria-label="Publish the page"></button></div>' +
      '</form><aside class="cr-sticky"><h2 class="ws-h2">Preview</h2><div id="kPrev">' + preview() + '</div></aside></div>';
    bind(view);
  }
  function read() {
    K.slug = document.getElementById('kSlug').value.trim().toLowerCase();
    K.title = document.getElementById('kTitle').value; K.tagline = document.getElementById('kTag').value; K.niche = document.getElementById('kNiche').value;
    K.bio = document.getElementById('kBio').value; K.email = document.getElementById('kEmail').value;
  }
  function bind(view) {
    var form = document.getElementById('kForm'), prev = document.getElementById('kPrev');
    var refresh = function () { read(); prev.innerHTML = preview(); };
    form.addEventListener('input', function (e) {
      var row = e.target.closest ? e.target.closest('.cr-rate') : null;
      if (row) { K.rates[+row.getAttribute('data-i')][e.target.getAttribute('data-f')] = e.target.value; }
      if (e.target.id === 'kColor') { K.accent = e.target.value; [].forEach.call(form.querySelectorAll('.cr-sw'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-color') === K.accent)); }); }
      refresh();
    });
    form.addEventListener('change', function (e) {
      var t = e.target;
      if (t.hasAttribute('data-show')) K.show[t.getAttribute('data-show')] = t.checked;
      if (t.hasAttribute('data-top')) {
        var id = t.getAttribute('data-top'), i = K.topPosts.indexOf(id);
        if (t.checked && i < 0) { if (K.topPosts.length >= 6) { t.checked = false; return CR.toast('Up to 6 posts.', true); } K.topPosts.push(id); } else if (!t.checked && i >= 0) K.topPosts.splice(i, 1);
        t.closest('.cr-pick').classList.toggle('on', t.checked);
      }
      refresh();
    });
    form.addEventListener('click', function (e) {
      var sw = e.target.closest ? e.target.closest('[data-color]') : null;
      if (sw) { K.accent = sw.getAttribute('data-color'); document.getElementById('kColor').value = K.accent; [].forEach.call(form.querySelectorAll('.cr-sw'), function (b) { b.setAttribute('aria-pressed', String(b === sw)); }); refresh(); return; }
      var del = e.target.closest ? e.target.closest('[data-delrate]') : null;
      if (del) { read(); K.rates.splice(+del.getAttribute('data-delrate'), 1); paint(view); return; }
      if (e.target.closest && e.target.closest('#kAddRate')) { read(); K.rates.push({ label: '', price: '', note: '' }); paint(view); var rows = view.querySelectorAll('.cr-rate input'); if (rows.length) rows[rows.length - 3].focus(); return; }
      if (e.target.closest && e.target.closest('#kPub')) { K.published = !K.published; e.target.closest('#kPub').setAttribute('aria-checked', String(K.published)); }
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    view.addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('[data-copy]') : null; if (b) CR.copy(b.getAttribute('data-copy')); });
    document.getElementById('kSave').addEventListener('click', function () {
      var btn = this; read();
      if (K.published && !K.title.trim()) return CR.toast('Add a name before you publish.', true);
      btn.disabled = true;
      CR.api('PUT', '/api/creator/kit', K).then(function (r) {
        btn.disabled = false;
        if (!r.ok) return CR.toast(r.error || 'Could not save.', true);
        K = r.data.kit; saved = snap();
        CR.S.kit = { slug: K.slug, published: K.published, title: K.title };
        CR.toast(K.published ? 'Saved. Your page is live.' : 'Saved.'); paint(view);
      });
    });
  }

  function render(view) {
    view.innerHTML = '<div class="ws-skel" style="height:320px"></div>';
    CR.api('GET', '/api/creator/kit').then(function (r) {
      if (!r.ok) { view.innerHTML = CR.emptyState('kit', 'Could not load', r.error || 'Please try again.'); return; }
      stats = r.data.stats; cand = r.data.candidates || []; suggest = r.data.suggest || '';
      K = r.data.kit || blank(); saved = r.data.kit ? snap() : '';
      CR.api('GET', '/api/links?days=90').then(function (l) { links = l.ok ? l.data.links || [] : []; linkTotal = l.ok ? l.data.total || 0 : 0; paint(view); });
    });
  }
  CR.register({ id: 'kit', label: 'Media kit', icon: 'kit', order: 2, render: render });
})();
