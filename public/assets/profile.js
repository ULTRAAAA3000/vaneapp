/**
 * The /profile page: your own public profile, laid out like a Threads or X profile (banner, big picture, name, @handle, bio, links),
 * with an "Edit profile" dialog for everything that can be set. The public page itself is vaneapp.dev/@handle (lib/publicprofile.ts).
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = Vane.esc;
  var LINK_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.5 4.43"/><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.33-1.33"/></svg>';
  var S = { p: null, hasChannel: false, networks: [], email: '', promo: null };
  var shotKey = null;
  var draft = { avatarKey: null, bgKey: null, links: [] };
  var opener = null;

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
    var av = $('pAvatar');
    if (p.avatarKey) { av.textContent = ''; av.style.cssText = 'background:#2a2d33 url(' + media(p.avatarKey) + ') center / cover no-repeat'; }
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
      rows += '<a class="pf-lnk" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + LINK_ICON + '<span>' + esc(l.label || l.url) + '</span></a>';
    });
    $('pLinks').innerHTML = rows;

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
    $('eAvatar').style.backgroundImage = draft.avatarKey ? 'url(' + media(draft.avatarKey) + ')' : '';
    $('eBannerClear').hidden = !draft.bgKey;
    $('eAvatarClear').hidden = !draft.avatarKey;
  }
  function linkRow(i, l) {
    return '<div class="pf-lrow" data-i="' + i + '">' +
      '<input class="field" style="flex:1;min-width:0" data-f="label" maxlength="40" placeholder="Label" value="' + esc(l.label || '') + '" aria-label="Link label" />' +
      '<input class="field" style="flex:2;min-width:0" data-f="url" type="url" placeholder="https://…" value="' + esc(l.url || '') + '" aria-label="Link address" />' +
      '<button type="button" class="pf-icon" data-act="rmlink" aria-label="Remove the link">✕</button></div>';
  }
  function renderLinks() { $('eLinks').innerHTML = draft.links.map(linkRow).join(''); }
  function counters() {
    $('eNameN').textContent = $('eName').value.length + '/60';
    $('eBioN').textContent = $('eBio').value.length + '/280';
  }

  function openEditor() {
    var p = S.p;
    opener = document.activeElement;
    draft = { avatarKey: p.avatarKey || null, bgKey: p.backgroundKey || null, links: (p.links || []).map(function (l) { return { label: l.label || '', url: l.url || '' }; }) };
    $('eName').value = p.name || '';
    $('eHandle').value = p.handle || '';
    $('eBio').value = p.bio || '';
    $('eEnabled').checked = p.handle ? !!p.enabled : true;   // a first-time profile starts as public: the page still waits for a channel
    renderLinks(); paintPics(); counters();
    $('editOv').classList.add('open');
    document.body.style.overflow = 'hidden';
    $('eName').focus();
  }
  function closeEditor() {
    $('editOv').classList.remove('open');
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
    var btn = $('editSave');
    btn.disabled = true;
    var r = await Vane.api('PUT', '/api/profile', {
      handle: $('eHandle').value.trim().toLowerCase(),
      name: $('eName').value,
      bio: $('eBio').value,
      avatarKey: draft.avatarKey,
      backgroundKey: draft.bgKey,
      links: draft.links.filter(function (l) { return l.url; }),
      enabled: $('eEnabled').checked,
    });
    btn.disabled = false;
    if (!r.ok) { Vane.toast('err', r.error || 'Could not save the profile.'); return; }
    S.p = r.data.profile; S.hasChannel = !!r.data.hasChannel;
    closeEditor(); render(); loadPromo();
    Vane.toast('ok', 'Saved.');
  }

  // ───────────────────────── wiring ─────────────────────────
  $('editBtn').addEventListener('click', openEditor);
  $('editClose').addEventListener('click', closeEditor);
  $('editOv').addEventListener('mousedown', function (e) { if (e.target === $('editOv')) closeEditor(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('editOv').classList.contains('open')) closeEditor(); });
  $('editForm').addEventListener('submit', save);
  $('eName').addEventListener('input', counters);
  $('eBio').addEventListener('input', counters);
  $('eBannerBtn').addEventListener('click', function () { pickImage('eBannerBtn', 'background'); });
  $('eAvatarBtn').addEventListener('click', function () { pickImage('eAvatarBtn', 'avatar'); });
  $('eBannerClear').addEventListener('click', function () { draft.bgKey = null; paintPics(); });
  $('eAvatarClear').addEventListener('click', function () { draft.avatarKey = null; paintPics(); });
  $('eLinkAdd').addEventListener('click', function () {
    if (draft.links.length >= 8) { Vane.toast('info', 'Up to 8 links.'); return; }
    draft.links.push({ label: '', url: '' });
    renderLinks();
  });
  $('eLinks').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act=rmlink]');
    if (!b) return;
    draft.links.splice(Number(b.closest('[data-i]').getAttribute('data-i')), 1);
    renderLinks();
  });
  $('eLinks').addEventListener('input', function (e) {
    var row = e.target.closest('[data-i]');
    if (row) draft.links[Number(row.getAttribute('data-i'))][e.target.getAttribute('data-f')] = e.target.value;
  });
  $('copyBtn').addEventListener('click', async function () {
    var url = $('copyBtn').dataset.url;
    if (!url) return;
    try { await navigator.clipboard.writeText(url); Vane.toast('ok', 'Link copied.'); } catch (err) { Vane.toast('err', 'Could not copy.'); }
  });
  // Back goes to where you came from (the post dashboard or Studio); opened directly, it goes to the dashboard.
  $('backBtn').addEventListener('click', function (e) {
    try { if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) { e.preventDefault(); history.back(); } } catch (err) { /* the plain link works */ }
  });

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
      '<div class="pf-box"><h3>Your invite link</h3>' +
        '<div class="pf-row"><input id="refUrl" class="field" style="flex:1;min-width:0" readonly value="' + esc(r.url) + '" aria-label="Your invite link" /><button type="button" class="pf-pill" data-act="refcopy">Copy</button></div>' +
        '<p class="pf-hint">Use it whenever you talk about Vane. ' + esc(num(r.clicks)) + (r.clicks === 1 ? ' visit' : ' visits') + ' and ' + esc(num(r.signups)) + (r.signups === 1 ? ' sign-up' : ' sign-ups') + ' came through it.</p></div>' +
      '<div class="pf-box"><h3>Your application</h3>' + state + btn + '</div>';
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

  async function boot() {
    var res = await Promise.all([Vane.api('GET', '/api/auth/me'), Vane.api('GET', '/api/profile')]);   // a 401 sends the visitor to the sign-in page
    var me = res[0], pr = res[1];
    if (!me.ok) return;
    S.email = (me.data.user && me.data.user.email) || '';
    if (!pr.ok) { $('unavailable').classList.remove('hidden'); return; }   // e.g. the module is switched off in /admin → Modules
    S.p = pr.data.profile; S.hasChannel = !!pr.data.hasChannel; S.networks = pr.data.networks || [];
    render();
    loadPromo();
    if (location.hash === '#edit') openEditor();
  }
  boot();
})();
