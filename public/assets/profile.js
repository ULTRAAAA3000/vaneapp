/**
 * The /profile page: your own public profile, laid out like a Threads or X profile (banner, big picture, name, @handle, bio, links),
 * with an "Edit profile" dialog for everything that can be set. The public page itself is vaneapp.dev/@handle (lib/publicprofile.ts).
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = Vane.esc;
  var LINK_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.5 4.43"/><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.33-1.33"/></svg>';
  var S = { p: null, hasChannel: false, networks: [], email: '', suggestions: [], followers: null, promo: null };
  var shotKey = null;
  var PL = Vane.profileLinks;
  var MAX_LINKS = 8;
  var HANDLE_RE = /^[a-z0-9_-]{3,30}$/;
  var draft = { avatarKey: null, bgKey: null, links: [] };   // links: [{ platform, value, label }] as typed in the editor
  var opener = null;
  var list = { type: '', page: 1, more: false, busy: false };   // the open Following / Followers dialog

  var glyph = function (id, size) {
    var p = PL.get(id), n = size || 18;
    if (id === 'website' || !p.d) return LINK_ICON.replace(/width="18" height="18"/, 'width="' + n + '" height="' + n + '"');
    return '<svg viewBox="0 0 24 24" width="' + n + '" height="' + n + '" fill="currentColor" aria-hidden="true"><path d="' + p.d + '"/></svg>';
  };
  /** The brand colour of a network as an inline custom property (the icon tiles and chips tint themselves with it). */
  var tint = function (id) { return ' style="--c:' + esc(PL.get(id).color || '#e7e9ea') + '"'; };
  var media = function (key) { return key ? '/api/media/' + encodeURIComponent(key) : ''; };
  var shownName = function (p) { return p.name || (p.handle ? '@' + p.handle : (S.email.split('@')[0] || 'Your profile')); };
  var isLive = function (p) { return !!(p.handle && p.enabled && S.hasChannel); };

  // ───────────────────────── the page ─────────────────────────
  function render() {
    var p = S.p, live = isLive(p), name = shownName(p);
    document.title = name + ' — Vane';
    $('topName').textContent = name;
    $('topSub').textContent = S.networks.length ? S.networks.length + (S.networks.length === 1 ? ' network' : ' networks') + ' connected' : 'Your public profile';
    $('cover').style.backgroundImage = p.backgroundKey ? 'url(' + media(p.backgroundKey) + ')' : '';
    $('cover').classList.toggle('has-img', !!p.backgroundKey);   // without a picture the cover shows its gradient
    var av = $('pAvatar');
    if (p.avatarKey) { av.textContent = ''; av.style.cssText = 'background:#0d1117 url(' + media(p.avatarKey) + ') center / cover no-repeat'; }
    else { av.style.cssText = ''; av.textContent = name.replace(/^@/, '').charAt(0).toUpperCase() || '·'; }
    $('pName').textContent = name;
    $('pHandle').textContent = p.handle ? '@' + p.handle : 'No handle yet';

    var st = $('pStatus');
    if (!p.handle) { st.hidden = true; }
    else if (live) { st.hidden = false; st.className = 'pf-badge live'; st.innerHTML = '<i></i>Live'; }
    else if (p.enabled) { st.hidden = false; st.className = 'pf-badge warn'; st.innerHTML = '<i></i>Waiting for a channel'; }
    else { st.hidden = false; st.className = 'pf-badge'; st.innerHTML = '<i></i>Hidden'; }

    $('pBio').innerHTML = p.bio ? esc(p.bio) : '<span class="pf-muted">' + (p.handle ? 'No bio yet.' : 'Pick a handle and write a few words about yourself.') + '</span>';

    var rows = '';
    if (p.handle) rows += live
      ? '<a class="pf-lnk" href="' + esc(p.publicUrl) + '" target="_blank" rel="noopener">' + LINK_ICON + '<span>vaneapp.dev/@' + esc(p.handle) + '</span></a>'
      : '<span class="pf-lnk pf-muted" style="cursor:default">' + LINK_ICON + '<span>vaneapp.dev/@' + esc(p.handle) + '</span></span>';
    (p.links || []).forEach(function (l) {
      rows += '<a class="pf-lnk"' + tint(l.network || PL.detect(l.url)) + ' href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + glyph(l.network || PL.detect(l.url)) + '<span>' + esc(l.label || l.url) + '</span></a>';
    });
    if (p.handle && !(p.links || []).length) rows += '<button type="button" class="pf-lnk" data-act="addlinks" style="background:none;border:0;padding:0;cursor:pointer;font:inherit">' + glyph('website') + '<span>Add your social links</span></button>';
    $('pLinks').innerHTML = rows;
    $('pStats').hidden = !p.handle || S.followers === null;
    if (!$('pStats').hidden) { $('fNum').textContent = S.followers.toLocaleString('en-US'); $('fLabel').textContent = S.followers === 1 ? 'follower' : 'followers'; }
    $('moreBtn').hidden = !p.handle;

    var open = $('openBtn'), copy = $('copyBtn');
    open.hidden = copy.hidden = !live;
    if (live) { open.href = p.publicUrl; copy.dataset.url = p.publicUrl; }
    $('editBtn').textContent = p.handle ? 'Edit profile' : 'Set up profile';
    $('editBtn').className = p.handle ? 'pf-pill' : 'pf-pill solid';

    var note = $('pNote');
    if (p.handle && p.enabled && !S.hasChannel) { note.hidden = false; note.textContent = 'Connect at least one channel first. Your page goes live only after that.'; }
    else if (p.handle && !p.enabled) { note.hidden = false; note.textContent = 'Your page is hidden. Open Edit profile and turn on “Show the page publicly” to publish it.'; }
    else note.hidden = true;

    $('pNets').innerHTML = S.networks.map(function (n) { return '<span class="pf-chip">' + esc(n.name) + '</span>'; }).join('');
    $('netEmpty').hidden = S.networks.length > 0;
    $('app').classList.remove('opacity-0');
  }

  // ───────────────────────── the edit dialog ─────────────────────────
  function paintPics() {
    $('eBanner').style.backgroundImage = draft.bgKey ? 'url(' + media(draft.bgKey) + ')' : '';
    $('eBanner').classList.toggle('has-img', !!draft.bgKey);
    $('eAvatar').style.backgroundImage = draft.avatarKey ? 'url(' + media(draft.avatarKey) + ')' : '';
    $('eBannerClear').hidden = !draft.bgKey;
    $('eAvatarClear').hidden = !draft.avatarKey;
  }
  // ── the links list ──
  var linkOf = function (i) { return $('eLinks').querySelector('[data-i="' + i + '"]'); };
  function rowHtml(i, it) {
    var p = PL.get(it.platform), kindUser = p.kind === 'user';
    return '<div class="pf-lr" data-i="' + i + '">' +
      '<span class="pf-li" data-r="icon"' + tint(it.platform) + ' aria-hidden="true">' + glyph(it.platform, 20) + '</span>' +
      '<div class="pf-lb">' +
        '<div class="pf-lin">' + (kindUser ? '<span data-r="pre">' + esc(p.prefix) + '</span>' : '<span data-r="pre" hidden></span>') +
          '<input data-f="value" inputmode="' + (kindUser ? 'text' : 'url') + '" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="' + esc(p.placeholder) + '" value="' + esc(it.value) + '" aria-label="' + esc(p.name) + ' link" /></div>' +
        (it.platform === 'website' ? '<input class="pf-lt" data-f="label" maxlength="40" placeholder="Title (optional), e.g. My blog" value="' + esc(it.label) + '" aria-label="Link title" />' : '') +
        '<p class="pf-lm" data-r="msg" aria-live="polite"></p>' +
      '</div>' +
      '<button type="button" class="pf-icon" data-act="rmlink" aria-label="Remove this link" title="Remove"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
    '</div>';
  }
  /** The line under a row: the address that will be saved, or what to fix. `quiet` = do not nag while the field is empty. */
  function paintMsg(i) {
    var it = draft.links[i], row = linkOf(i);
    if (!row) return null;
    var r = PL.resolve(it.platform, it.value), msg = row.querySelector('[data-r=msg]');
    msg.className = 'pf-lm' + (r.error ? ' err' : r.url ? ' ok' : '');
    msg.textContent = r.error || (r.url ? '→ ' + r.url : '');
    row.classList.toggle('bad', !!r.error);
    return r;
  }
  function paintRow(i) {
    var it = draft.links[i], row = linkOf(i), p = PL.get(it.platform);
    var ic = row.querySelector('[data-r=icon]');
    ic.innerHTML = glyph(it.platform, 20);
    ic.style.setProperty('--c', p.color || '#e7e9ea');
    var pre = row.querySelector('[data-r=pre]');
    pre.hidden = p.kind !== 'user'; pre.textContent = p.prefix || '';
    var inp = row.querySelector('[data-f=value]');
    inp.placeholder = p.placeholder; inp.setAttribute('aria-label', p.name + ' link');
    paintMsg(i);
  }
  function paintPicker() {
    var have = {};
    draft.links.forEach(function (it) { have[it.platform] = true; });
    var full = draft.links.length >= MAX_LINKS;
    $('ePicker').innerHTML = PL.all().map(function (p) {
      var on = have[p.id] && p.id !== 'website';
      return '<button type="button" class="pf-pc' + (on ? ' on' : '') + '"' + tint(p.id) + ' data-add="' + esc(p.id) + '"' + (full && !on ? ' disabled' : '') + ' title="' + (on ? 'Already added' : 'Add ' + esc(p.name)) + '">' + glyph(p.id, 16) + esc(p.name) + '</button>';
    }).join('');
    $('eLinkN').textContent = draft.links.length + '/' + MAX_LINKS;
    var sug = S.suggestions.filter(function (x) {
      return !draft.links.some(function (it) { var r = PL.resolve(it.platform, it.value); return PL.same(r.url, x.url); });
    });
    $('eSuggest').hidden = !sug.length || full;
    $('eSugChips').innerHTML = sug.map(function (x) {
      return '<button type="button" class="pf-pc"' + tint(x.network) + ' data-sug="' + esc(x.url) + '" data-net="' + esc(x.network) + '" title="' + esc(x.url) + '">' + glyph(x.network, 16) + '+ ' + esc(x.name) + '<span style="color:#71767b;font-weight:500">' + esc(PL.valueOf(x.network, x.url)) + '</span></button>';
    }).join('');
  }
  function renderLinks(focusIdx) {
    $('eLinks').innerHTML = draft.links.map(function (it, i) { return rowHtml(i, it); }).join('');
    draft.links.forEach(function (it, i) { if (it.value) paintMsg(i); });
    paintPicker();
    if (focusIdx != null) { var f = linkOf(focusIdx); if (f) { f.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); f.querySelector('[data-f=value]').focus(); } }
  }
  function addLink(platform, value) {
    if (draft.links.length >= MAX_LINKS) { Vane.toast('info', 'Up to ' + MAX_LINKS + ' links.'); return; }
    draft.links.push({ platform: platform, value: value || '', label: '' });
    renderLinks(draft.links.length - 1);
  }
  function fromSaved(l) {
    var id = l.network || PL.detect(l.url), p = PL.get(id);
    return { platform: id, value: PL.valueOf(id, l.url), label: l.label && l.label !== p.name ? l.label : '' };
  }

  // ── the handle ──
  function checkHandle() {
    var v = $('eHandle').value.trim().toLowerCase(), bad = !!v && !HANDLE_RE.test(v);
    $('boxHandle').classList.toggle('bad', bad);
    var hint = $('eHandleHint');
    hint.className = 'pf-hint' + (bad ? ' bad' : '');
    hint.textContent = bad
      ? (v.length < 3 ? 'Too short: at least 3 characters.' : 'Only letters, numbers, “_” and “-”. No dots or spaces.')
      : '3 to 30 characters: lowercase letters, numbers, “_” and “-”.';
    return !bad;
  }
  function counters() {
    $('eNameN').textContent = $('eName').value.length + '/60';
    $('eBioN').textContent = $('eBio').value.length + '/280';
  }

  function openEditor(toLinks) {
    var p = S.p;
    opener = document.activeElement;
    draft = { avatarKey: p.avatarKey || null, bgKey: p.backgroundKey || null, links: (p.links || []).map(fromSaved) };
    $('eName').value = p.name || '';
    $('eHandle').value = p.handle || '';
    $('eBio').value = p.bio || '';
    $('eShowLiked').checked = p.showLiked !== false;
    $('eShowReposted').checked = p.showReposted !== false;
    $('eShowInSearch').checked = p.showInSearch !== false;
    $('eEnabled').checked = p.handle ? !!p.enabled : true;   // a first-time profile starts as public: the page still waits for a channel
    renderLinks(); paintPics(); counters(); checkHandle();
    $('editOv').classList.add('open');
    $('app').inert = true;   // the page behind is dimmed and blurred; keep focus and screen readers inside the dialog
    document.body.style.overflow = 'hidden';
    if (toLinks === true) { $('eLinks').scrollIntoView({ block: 'center' }); if (!draft.links.length) $('ePicker').querySelector('button').focus(); }
    else $('eName').focus();
  }
  function closeEditor() {
    $('editOv').classList.remove('open');
    $('app').inert = false;
    document.body.style.overflow = '';
    if (opener && opener.focus) opener.focus();
  }

  function pickImage(btnId, which) {
    var input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp';
    input.addEventListener('change', async function () {
      var file = input.files[0];
      if (!file) return;
      var btn = $(btnId);
      btn.disabled = true; btn.style.opacity = '.5';
      var res = await Vane.uploadFile(file).promise;
      btn.disabled = false; btn.style.opacity = '';
      if (!res.ok) { Vane.toast('err', res.error || 'Upload failed.'); return; }
      if (which === 'avatar') draft.avatarKey = res.key; else draft.bgKey = res.key;
      paintPics();
    });
    input.click();
  }

  async function save(e) {
    e.preventDefault();
    if (!checkHandle()) { $('eHandle').focus(); return; }
    // every filled row must resolve to an address before anything is sent, so a typo is shown on its own row instead of failing the whole save
    var links = [], firstBad = -1;
    draft.links.forEach(function (it, i) {
      if (!it.value.trim()) return;
      var r = paintMsg(i);
      if (r.error) { if (firstBad < 0) firstBad = i; return; }
      links.push({ label: it.label.trim(), url: r.url });
    });
    if (firstBad >= 0) { Vane.toast('err', 'Fix the highlighted link, then save again.'); linkOf(firstBad).scrollIntoView({ block: 'center', behavior: 'smooth' }); linkOf(firstBad).querySelector('[data-f=value]').focus(); return; }
    var btn = $('editSave');
    btn.disabled = true; btn.textContent = 'Saving…';
    var r = await Vane.api('PUT', '/api/profile', {
      handle: $('eHandle').value.trim().toLowerCase(),
      name: $('eName').value,
      bio: $('eBio').value,
      avatarKey: draft.avatarKey,
      backgroundKey: draft.bgKey,
      links: links,
      enabled: $('eEnabled').checked,
      showLiked: $('eShowLiked').checked,
      showReposted: $('eShowReposted').checked,
      showInSearch: $('eShowInSearch').checked,
    });
    btn.disabled = false; btn.textContent = 'Save';
    if (!r.ok) { Vane.toast('err', r.error || 'Could not save the profile.'); return; }
    S.p = r.data.profile; S.hasChannel = !!r.data.hasChannel;
    closeEditor(); render(); loadPromo(); loadFeed(true);
    if (S.followers === null) loadFollowers();
    Vane.toast('ok', 'Saved.');
  }

  // ───────────────────────── promotion: the invite link and the application ─────────────────────────
  function day(ts) { return new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function num(n) { return Number(n || 0).toLocaleString('en-US'); }

  function renderPromo() {
    var P = S.promo, sec = $('promo');
    if (!P) { sec.hidden = true; return; }
    sec.hidden = false;
    if (!P.hasProfile) { $('promoBody').innerHTML = '<p class="pf-muted mt-3 text-sm">Set up your profile first, then you can send an application.</p>'; return; }
    var a = P.application, r = P.referral, state = '';
    if (!a) state = '<p class="pf-muted mt-2 text-sm">You have not sent an application yet.</p>';
    else if (a.status === 'pending') state = '<p class="mt-2 text-sm">Under review. Sent ' + esc(day(a.createdAt)) + '.</p>';
    else if (a.status === 'approved') state = '<p class="mt-2 text-sm" style="color:#00ba7c">Approved. Thank you for telling people about Vane!</p>';
    else state = '<p class="mt-2 text-sm" style="color:#ffad1f">Not approved this time.</p>' + (a.reply ? '<p class="mt-1 text-sm" style="white-space:pre-wrap;overflow-wrap:anywhere">' + esc(a.reply) + '</p>' : '');
    if (a && a.proofUrl) state += '<p class="pf-hint"><a class="underline underline-offset-2" href="' + esc(a.proofUrl) + '" target="_blank" rel="noopener noreferrer nofollow">Your post</a></p>';
    var btn = P.canApply ? '<div class="pf-row"><button type="button" class="pf-pill solid" data-act="apply">' + (a && a.status === 'rejected' ? 'Send another application' : 'Send for review') + '</button></div>' : '';
    $('promoBody').innerHTML =
      '<div class="pf-card"><h3>Your invite link</h3>' +
        '<div class="pf-row"><input id="refUrl" class="field" style="flex:1;min-width:0" readonly value="' + esc(r.url) + '" aria-label="Your invite link" /><button type="button" class="pf-pill" data-act="refcopy">Copy</button></div>' +
        '<p class="pf-hint">Use it whenever you talk about Vane. ' + esc(num(r.clicks)) + (r.clicks === 1 ? ' visit' : ' visits') + ' and ' + esc(num(r.signups)) + (r.signups === 1 ? ' sign-up' : ' sign-ups') + ' came through it.</p></div>' +
      '<div class="pf-card"><h3>Your application</h3>' + state + btn + '</div>';
  }

  function paintShot() {
    $('pShotImg').hidden = !shotKey;
    if (shotKey) $('pShotImg').src = media(shotKey);
    $('pShotClear').hidden = !shotKey;
    $('pShotBtn').textContent = shotKey ? 'Change the screenshot' : 'Upload a screenshot';
  }
  function openApply() {
    opener = document.activeElement;
    shotKey = null;
    $('pUrl').value = ''; $('pMsg').value = ''; $('pMsgN').textContent = '0/500'; $('pErr').classList.add('hidden');
    paintShot();
    $('promoOv').classList.add('open');
    document.body.style.overflow = 'hidden';
    $('pUrl').focus();
  }
  function closeApply() {
    $('promoOv').classList.remove('open');
    document.body.style.overflow = '';
    if (opener && opener.focus) opener.focus();
  }
  async function sendApply(e) {
    e.preventDefault();
    var err = $('pErr'), url = $('pUrl').value.trim();
    err.classList.add('hidden');
    if (!url && !shotKey) { err.textContent = 'Add a link to your post or a screenshot.'; err.classList.remove('hidden'); return; }
    var btn = $('promoSend');
    btn.disabled = true;
    var r = await Vane.api('POST', '/api/profile/promo', { proofUrl: url, screenshotKey: shotKey, message: $('pMsg').value });
    btn.disabled = false;
    if (!r.ok) { err.textContent = r.error || 'Could not send the application.'; err.classList.remove('hidden'); return; }
    var fresh = await Vane.api('GET', '/api/profile/promo');
    if (fresh.ok) S.promo = fresh.data;
    closeApply(); renderPromo();
    Vane.toast('ok', 'Sent. We will look at it soon.');
  }
  async function loadPromo() {
    var r = await Vane.api('GET', '/api/profile/promo');   // not available when the tables are missing: the block stays hidden
    S.promo = r.ok ? r.data : null;
    renderPromo();
    if (location.hash === '#promo' && S.promo) $('promo').scrollIntoView();
  }

  $('promoBody').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'apply') openApply();
    else if (b.dataset.act === 'refcopy') {
      try { await navigator.clipboard.writeText($('refUrl').value); Vane.toast('ok', 'Link copied.'); } catch (err) { Vane.toast('err', 'Could not copy.'); }
    }
  });
  $('promoClose').addEventListener('click', closeApply);
  $('promoOv').addEventListener('mousedown', function (e) { if (e.target === $('promoOv')) closeApply(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('promoOv').classList.contains('open')) closeApply(); });
  $('promoForm').addEventListener('submit', sendApply);
  $('pMsg').addEventListener('input', function () { $('pMsgN').textContent = $('pMsg').value.length + '/500'; });
  $('pShotClear').addEventListener('click', function () { shotKey = null; paintShot(); });
  $('pShotBtn').addEventListener('click', function () {
    var input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp';
    input.addEventListener('change', async function () {
      var file = input.files[0];
      if (!file) return;
      var btn = $('pShotBtn');
      btn.disabled = true; btn.style.opacity = '.5';
      var res = await Vane.uploadFile(file).promise;
      btn.disabled = false; btn.style.opacity = '';
      if (!res.ok) { Vane.toast('err', res.error || 'Upload failed.'); return; }
      shotKey = res.key; paintShot();
    });
    input.click();
  });

  // ───────────────────────── following and followers ─────────────────────────
  // Only your followers are counted. How many people you follow is never shown: the list has no total.
  async function loadFollowers() {
    var r = await Vane.api('GET', '/api/follows?type=followers&page=1');
    if (!r.ok || typeof r.data.followers !== 'number') return;   // e.g. the follows table is not set up yet: the count stays hidden
    S.followers = r.data.followers;
    render();
  }
  function personRow(x) {
    var pic = x.avatarKey ? ' style="background-image:url(' + media(x.avatarKey) + ')"' : '';
    var label = x.youFollow ? 'Following' : 'Follow back';
    return '<div class="pf-fr" data-h="' + esc(x.handle) + '">' +
      '<a class="pf-fa" href="' + esc(Vane.profileUrl(x.handle)) + '" target="_blank" rel="noopener"><span class="pf-fav"' + pic + ' aria-hidden="true">' + (x.avatarKey ? '' : esc((x.name || x.handle).charAt(0).toUpperCase())) + '</span>' +
        '<span class="pf-fw"><b>' + esc(x.name || '@' + x.handle) + '</b><small>@' + esc(x.handle) + '</small></span></a>' +
      '<button type="button" class="pf-pill' + (x.youFollow ? '' : ' solid') + '" data-fh="' + esc(x.handle) + '" data-on="' + (x.youFollow ? '1' : '0') + '">' + label + '</button>' +
    '</div>';
  }
  function paintEmpty() {
    var empty = !$('fList').children.length;
    $('fEmpty').hidden = !empty;
    $('fEmpty').textContent = list.type === 'following'
      ? 'You are not following anyone yet. Open an author’s page and press Follow.'
      : 'No followers yet. Share the link to your page to get the first one.';
  }
  async function loadList(more) {
    if (list.busy) return;
    list.busy = true;
    var page = more ? list.page + 1 : 1;
    var r = await Vane.api('GET', '/api/follows?type=' + list.type + '&page=' + page);
    list.busy = false;
    if (!r.ok) { Vane.toast('err', r.error || 'Could not load the list.'); return; }
    list.page = page; list.more = !!r.data.more;
    if (!more) $('fList').innerHTML = '';
    $('fList').insertAdjacentHTML('beforeend', r.data.people.map(personRow).join(''));
    $('fMore').hidden = !list.more;
    paintEmpty();
    if (typeof r.data.followers === 'number') { S.followers = r.data.followers; render(); }
  }
  function openList(type) {
    opener = document.activeElement;
    list = { type: type, page: 1, more: false, busy: false };
    $('fTitle').textContent = type === 'following' ? 'Following' : 'Followers';
    $('fList').innerHTML = ''; $('fEmpty').hidden = true; $('fMore').hidden = true;
    $('fOv').classList.add('open');
    $('app').inert = true;
    document.body.style.overflow = 'hidden';
    loadList(false);
    $('fClose').focus();
  }
  function closeList() {
    $('fOv').classList.remove('open');
    $('app').inert = false;
    document.body.style.overflow = '';
    if (opener && opener.focus) opener.focus();
  }
  function closeMenu() { $('moreMenu').hidden = true; $('moreBtn').setAttribute('aria-expanded', 'false'); }

  // ───────────────────────── posts and likes ─────────────────────────
  // The same JSON a mini-feed would use: GET /api/feed?handle=…&tab=posts|liked. A like is POST /api/profile/like.
  var F = { tab: 'posts', next: null, busy: false };
  var HEART = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.6 4.6 6.2 4.1c2-.3 3.9.7 5.8 3 1.9-2.3 3.8-3.3 5.8-3 3.6.5 5.3 4.3 3.8 7.7C19.5 16.4 12 21 12 21z"/></svg>';
  var BUBBLE = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';
  var REPOST = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';
  var fmtDate = function (t) { return new Date(t * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
  /** The text of a post: escaped, https addresses made clickable, #hashtags linked to their page on the feed (assets/hashtags.js). */
  function linkify(text) {
    return Vane.hashtags.tokenize(text).map(function (t) {
      if (t.kind === 'tag') return '<a href="' + esc(Vane.hashtags.url(t.tag)) + '" rel="ugc" style="color:#1d9bf0;text-decoration:none">' + esc(t.text) + '</a>';
      if (t.kind === 'site') { var sl = Vane.hashtags.siteLink(t.text); return '<span class="site" data-host="' + esc(sl.host) + '" data-href="' + esc(sl.href) + '" style="color:#1d9bf0">' + esc(sl.text) + '</span>' + esc(sl.rest); }   // a link once the feed says the site exists
      if (t.kind !== 'url') return esc(t.text);
      var m = /^(.*?)([.,;:!?)\]]*)$/.exec(t.text), ok = false;
      try { ok = new URL(m[1]).protocol === 'https:'; } catch (x) { /* not a link */ }
      return ok ? '<a href="' + esc(m[1]) + '" target="_blank" rel="noopener noreferrer nofollow" style="color:#1d9bf0">' + esc(m[1]) + '</a>' + esc(m[2]) : esc(t.text);
    }).join('');
  }
  function postHtml(p) {
    var who = p.name || '@' + p.handle;
    var av = p.avatarUrl ? '<span class="pf-pav" style="background-image:url(' + esc(p.avatarUrl) + ')"></span>' : '<span class="pf-pav">' + esc(who.replace(/^@/, '').charAt(0).toUpperCase()) + '</span>';
    return '<article class="pf-post" data-id="' + esc(p.id) + '">' + av + '<div class="pf-pb"><div class="pf-ph"><a href="' + esc(Vane.profileUrl(p.handle)) + '" target="_blank" rel="noopener"><b>' + esc(who) + '</b> <span class="pf-muted">@' + esc(p.handle) + '</span></a><small>' + esc(fmtDate(p.sentAt)) + '</small></div>' +
      '<p class="pf-txt">' + linkify(p.content) + '</p>' + (p.imageUrl ? '<img class="pf-pic" src="' + esc(p.imageUrl) + '" alt="" loading="lazy" />' : '') +
      '<button type="button" class="pf-like' + (p.liked ? ' on' : '') + '" data-act="like" aria-pressed="' + (p.liked ? 'true' : 'false') + '" aria-label="' + (p.liked ? 'Remove your like' : 'Like') + '"><span class="ic">' + HEART + '</span><span class="n">' + (p.likes > 0 ? p.likes : '') + '</span></button>' +
      '<button type="button" class="pf-repost' + (p.reposted ? ' on' : '') + '" data-act="repost" aria-pressed="' + (p.reposted ? 'true' : 'false') + '" aria-label="' + (p.reposted ? 'Undo repost' : 'Repost') + '"><span class="ic">' + REPOST + '</span><span class="n">' + (p.reposts > 0 ? p.reposts : '') + '</span></button>' +
      (p.comments > 0 ? '<a href="' + esc(Vane.profileUrl(p.handle)) + '#p-' + esc(p.id) + '" class="pf-comments" target="_blank" rel="noopener" aria-label="' + p.comments + ' comments"><span class="ic">' + BUBBLE + '</span><span class="n">' + p.comments + '</span></a>' : '') +
      '</div></article>';
  }
  async function loadFeed(reset) {
    if (!reset && !F.next) { $('feedMore').hidden = true; return; }   // nothing more: never ask for the first page again (it would be added a second time)
    if (!S.p || !S.p.handle || F.busy) { if (S.p && !S.p.handle) { $('feed').innerHTML = '<p class="pf-none">Pick a handle first (Edit profile), then you can publish posts to your page.</p>'; $('feedMore').hidden = true; } return; }
    F.busy = true;
    if (reset) { F.next = null; $('feed').innerHTML = '<p class="pf-none">Loading…</p>'; }
    var r = await Vane.api('GET', '/api/feed?handle=' + encodeURIComponent(S.p.handle) + '&tab=' + F.tab + (!reset && F.next ? '&before=' + encodeURIComponent(F.next) : ''));
    F.busy = false;
    var box = $('feed');
    if (!r.ok) { box.innerHTML = '<p class="pf-none">' + esc(r.error || 'Could not load the posts.') + '</p>'; $('feedMore').hidden = true; return; }
    var have = {};
    if (!reset) Array.prototype.forEach.call(box.querySelectorAll('[data-id]'), function (a) { have[a.getAttribute('data-id')] = 1; });
    var html = r.data.posts.filter(function (p) { return !have[p.id]; }).map(postHtml).join('');   // a post already on the screen is never added again
    if (reset) box.innerHTML = html || '<p class="pf-none">' + (F.tab === 'liked' ? 'Nothing liked yet. Open an author’s page and tap the heart under a post.' : F.tab === 'reposted' ? 'Nothing reposted yet. Open an author’s page and tap repost under a post.' : 'No posts yet. In Vane Post, choose <b>@' + esc(S.p.handle) + '</b> among the channels and publish.') + '</p>';
    else box.insertAdjacentHTML('beforeend', html);
    if (reset) Vane.enter(box, 'rise');   // the new list fades up into place
    F.next = r.data.next; $('feedMore').hidden = !F.next;
    var hint = $('feedHint');
    hint.hidden = !(F.tab === 'posts' && !isLive(S.p));
    if (!hint.hidden) hint.textContent = 'Your posts are saved, but your public page is not live yet: switch it on and keep at least one channel connected, and they appear on it.';
  }
  function setTab(tab) {
    F.tab = tab;
    $('tabPosts').setAttribute('aria-selected', String(tab === 'posts'));
    $('tabLiked').setAttribute('aria-selected', String(tab === 'liked'));
    $('tabReposted').setAttribute('aria-selected', String(tab === 'reposted'));
    $('tabPosts').parentNode.setAttribute('data-tab', tab);   // the underline slides over
    loadFeed(true);
  }
  $('tabPosts').addEventListener('click', function () { setTab('posts'); });
  $('tabLiked').addEventListener('click', function () { setTab('liked'); });
  $('tabReposted').addEventListener('click', function () { setTab('reposted'); });
  $('feedMore').addEventListener('click', function () { loadFeed(false); });
  $('feed').addEventListener('click', async function (e) {
    var rb = e.target.closest('[data-act="repost"]');
    if (rb) {
      var rart = rb.closest('.pf-post'), rwant = rb.getAttribute('aria-pressed') !== 'true';
      rb.disabled = true;
      var rr = await Vane.api('POST', '/api/profile/repost', { postId: rart.getAttribute('data-id'), reposted: rwant });
      rb.disabled = false;
      if (!rr.ok) { Vane.toast('err', rr.error || 'Could not save the repost.'); return; }
      rb.classList.toggle('on', rr.data.reposted); rb.setAttribute('aria-pressed', String(rr.data.reposted)); rb.setAttribute('aria-label', rr.data.reposted ? 'Undo repost' : 'Repost');
      rb.querySelector('.n').textContent = rr.data.count > 0 ? rr.data.count : '';
      if (F.tab === 'reposted' && !rr.data.reposted) {   // taken back: it slides out of the Reposted tab
        rart.style.transition = 'opacity .25s ease, transform .25s ease'; rart.style.opacity = '0'; rart.style.transform = 'translateX(14px)';
        setTimeout(function () { rart.remove(); }, 260);
      }
      return;
    }
    var b = e.target.closest('[data-act="like"]');
    if (!b) return;
    var art = b.closest('.pf-post'), want = b.getAttribute('aria-pressed') !== 'true';
    b.disabled = true;
    var r = await Vane.api('POST', '/api/profile/like', { postId: art.getAttribute('data-id'), liked: want });
    b.disabled = false;
    if (!r.ok) { Vane.toast('err', r.error || 'Could not save the like.'); return; }
    b.classList.toggle('on', r.data.liked); b.setAttribute('aria-pressed', String(r.data.liked)); b.setAttribute('aria-label', r.data.liked ? 'Remove your like' : 'Like');
    b.querySelector('.n').textContent = r.data.count > 0 ? r.data.count : '';
    if (r.data.liked) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    if (F.tab === 'liked' && !r.data.liked) art.remove();   // taken back: it leaves the Liked tab
  });

  // ───────────────────────── wiring ─────────────────────────
  $('editBtn').addEventListener('click', function () { openEditor(); });
  $('editClose').addEventListener('click', closeEditor);
  $('editOv').addEventListener('mousedown', function (e) { if (e.target === $('editOv')) closeEditor(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('moreMenu').hidden) { closeMenu(); $('moreBtn').focus(); }
    else if ($('fOv').classList.contains('open')) closeList();
    else if ($('editOv').classList.contains('open')) closeEditor();
  });
  $('moreBtn').addEventListener('click', function () {
    var open = $('moreMenu').hidden;
    $('moreMenu').hidden = !open;
    $('moreBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) $('moreMenu').querySelector('button').focus();
  });
  document.addEventListener('click', function (e) { if (!$('moreMenu').hidden && !e.target.closest('#moreMenu, #moreBtn')) closeMenu(); });
  $('moreMenu').addEventListener('click', function (e) {
    var b = e.target.closest('[data-list]');
    if (!b) return;
    closeMenu(); openList(b.getAttribute('data-list'));
  });
  $('fCount').addEventListener('click', function () { openList('followers'); });
  $('fClose').addEventListener('click', closeList);
  $('fOv').addEventListener('mousedown', function (e) { if (e.target === $('fOv')) closeList(); });
  $('fMore').addEventListener('click', function () { loadList(true); });
  $('fList').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-fh]');
    if (!b || b.disabled) return;
    var on = b.getAttribute('data-on') === '1';
    b.disabled = true;
    var r = await Vane.api('PUT', '/api/follows', { handle: b.getAttribute('data-fh'), follow: !on });
    b.disabled = false;
    if (!r.ok) { Vane.toast('err', r.error || 'Could not change that.'); return; }
    if (list.type === 'following') { b.closest('.pf-fr').remove(); paintEmpty(); return; }   // unfollowed: gone from the list
    b.setAttribute('data-on', on ? '0' : '1');
    b.textContent = on ? 'Follow back' : 'Following';
    b.classList.toggle('solid', on);
  });
  $('editForm').addEventListener('submit', save);
  $('eName').addEventListener('input', counters);
  $('eBio').addEventListener('input', counters);
  $('eBannerBtn').addEventListener('click', function () { pickImage('eBannerBtn', 'background'); });
  $('eAvatarBtn').addEventListener('click', function () { pickImage('eAvatarBtn', 'avatar'); });
  $('eBannerClear').addEventListener('click', function () { draft.bgKey = null; paintPics(); });
  $('eAvatarClear').addEventListener('click', function () { draft.avatarKey = null; paintPics(); });
  $('eHandle').addEventListener('input', checkHandle);
  $('ePicker').addEventListener('click', function (e) {
    var b = e.target.closest('[data-add]');
    if (!b || b.disabled) return;
    var id = b.getAttribute('data-add'), at = -1;
    if (id !== 'website') draft.links.forEach(function (it, i) { if (it.platform === id) at = i; });
    if (at >= 0) linkOf(at).querySelector('[data-f=value]').focus(); else addLink(id);
  });
  $('eSugChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-sug]');
    if (b) addLink(b.getAttribute('data-net'), PL.valueOf(b.getAttribute('data-net'), b.getAttribute('data-sug')));
  });
  $('eLinks').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act=rmlink]');
    if (!b) return;
    draft.links.splice(Number(b.closest('[data-i]').getAttribute('data-i')), 1);
    renderLinks();
  });
  $('eLinks').addEventListener('input', function (e) {
    var row = e.target.closest('[data-i]');
    if (!row) return;
    var i = Number(row.getAttribute('data-i')), it = draft.links[i], f = e.target.getAttribute('data-f');
    it[f] = e.target.value;
    if (f !== 'value') return;
    // the prefix before the field already shows the address (and the @ where the network has one), so a typed leading @ is dropped
    if (PL.get(it.platform).kind === 'user' && /^@[^@\/]/.test(it.value)) { it.value = it.value.slice(1); e.target.value = it.value; }
    // pasting a link of another network switches the row to that network, swaps the icon and keeps just the username
    var r = PL.resolve(it.platform, it.value);
    if (r.platform !== it.platform) {
      it.platform = r.platform;
      it.value = PL.valueOf(r.platform, r.url);
      renderLinks(i);
      var inp = linkOf(i).querySelector('[data-f=value]');
      inp.setSelectionRange(inp.value.length, inp.value.length);
      return;
    }
    paintMsg(i); paintPicker();
  });
  $('pLinks').addEventListener('click', function (e) { if (e.target.closest('[data-act=addlinks]')) openEditor(true); });
  $('copyBtn').addEventListener('click', async function () {
    var url = $('copyBtn').dataset.url;
    if (!url) return;
    try { await navigator.clipboard.writeText(url); Vane.toast('ok', 'Link copied.'); } catch (err) { Vane.toast('err', 'Could not copy.'); }
  });
  // Back goes to where you came from (the post dashboard or Studio); opened directly, it goes to the dashboard.
  $('backBtn').addEventListener('click', function (e) {
    try { if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) { e.preventDefault(); history.back(); } } catch (err) { /* the plain link works */ }
  });

  async function boot() {
    var res = await Promise.all([Vane.api('GET', '/api/auth/me'), Vane.api('GET', '/api/profile')]);   // a 401 sends the visitor to the sign-in page
    var me = res[0], pr = res[1];
    if (!me.ok) return;
    S.email = (me.data.user && me.data.user.email) || '';
    if (!pr.ok) { $('unavailable').classList.remove('hidden'); return; }   // e.g. the module is switched off in /admin → Modules
    PL.init(pr.data.platforms || []);
    S.suggestions = pr.data.suggestions || [];
    S.p = pr.data.profile; S.hasChannel = !!pr.data.hasChannel; S.networks = pr.data.networks || [];
    render();
    loadPromo();
    if (S.p.handle) loadFollowers();
    loadFeed(true);
    if (location.hash === '#edit') openEditor();
  }
  boot();
})();
