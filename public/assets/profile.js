(function () {
  'use strict';
  var form = document.getElementById('profileForm');
  if (!form) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = Vane.esc;
  var links = [];
  var avatarKey = null, bgKey = null;

  function linkRow(i, l) {
    return '<div class="flex items-center gap-2" data-i="' + i + '">' +
      '<input class="field flex-1" data-f="label" maxlength="40" placeholder="Label" value="' + esc(l.label || '') + '" aria-label="Link label" />' +
      '<input class="field flex-[2]" data-f="url" type="url" placeholder="https://…" value="' + esc(l.url || '') + '" aria-label="Link address" />' +
      '<button type="button" class="btn btn-ghost btn-sm" data-act="rmlink">✕</button></div>';
  }
  function renderLinks() { $('profileLinks').innerHTML = links.map(linkRow).join(''); }

  function fillPic(key, previewId, clearId) {
    var img = $(previewId), clear = $(clearId);
    if (key) { img.src = '/api/media/' + key; img.hidden = false; clear.classList.remove('hidden'); }
    else { img.hidden = true; clear.classList.add('hidden'); }
  }

  function fill(p, hasChannel) {
    $('profileHandle').value = p.handle || '';
    $('profileName').value = p.name || '';
    $('profileBio').value = p.bio || '';
    $('profileEnabled').checked = !!p.enabled;
    links = (p.links || []).slice();
    renderLinks();
    avatarKey = p.avatarKey || null; bgKey = p.backgroundKey || null;
    fillPic(avatarKey, 'profileAvatarPreview', 'profileAvatarClear');
    fillPic(bgKey, 'profileBgPreview', 'profileBgClear');
    $('profileNoChannel').classList.toggle('hidden', !!hasChannel);
    var a = $('profileLink');
    if (p.publicUrl) { a.href = p.publicUrl; a.dataset.url = p.publicUrl; $('profileLinkWrap').classList.remove('hidden'); } else { $('profileLinkWrap').classList.add('hidden'); }
  }

  async function load() {
    var r = await Vane.api('GET', '/api/profile');
    if (!r.ok) return;
    fill(r.data.profile, r.data.hasChannel);
  }

  async function uploadInto(btnId, which) {
    var input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp';
    input.addEventListener('change', async function () {
      var file = input.files[0];
      if (!file) return;
      var btn = $(btnId), old = btn.textContent;
      btn.disabled = true; btn.textContent = 'Uploading…';
      var res = await Vane.uploadFile(file).promise;
      btn.disabled = false; btn.textContent = old;
      if (!res.ok) { Vane.toast('err', res.error || 'Upload failed.'); return; }
      if (which === 'avatar') { avatarKey = res.key; fillPic(avatarKey, 'profileAvatarPreview', 'profileAvatarClear'); }
      else { bgKey = res.key; fillPic(bgKey, 'profileBgPreview', 'profileBgClear'); }
    });
    input.click();
  }

  $('profileCopy').addEventListener('click', async function () {
    var url = $('profileLink').dataset.url;
    if (!url) return;
    try { await navigator.clipboard.writeText(url); Vane.toast('ok', 'Copied.'); } catch (err) { Vane.toast('err', 'Could not copy.'); }
  });
  $('profileAvatarBtn').addEventListener('click', function () { uploadInto('profileAvatarBtn', 'avatar'); });
  $('profileBgBtn').addEventListener('click', function () { uploadInto('profileBgBtn', 'background'); });
  $('profileAvatarClear').addEventListener('click', function () { avatarKey = null; fillPic(null, 'profileAvatarPreview', 'profileAvatarClear'); });
  $('profileBgClear').addEventListener('click', function () { bgKey = null; fillPic(null, 'profileBgPreview', 'profileBgClear'); });

  $('profileLinkAdd').addEventListener('click', function () {
    if (links.length >= 8) { Vane.toast('info', 'Up to 8 links.'); return; }
    links.push({ label: '', url: '' });
    renderLinks();
  });
  $('profileLinks').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act=rmlink]');
    if (!b) return;
    links.splice(Number(b.closest('[data-i]').getAttribute('data-i')), 1);
    renderLinks();
  });
  $('profileLinks').addEventListener('input', function (e) {
    var row = e.target.closest('[data-i]');
    if (!row) return;
    links[Number(row.getAttribute('data-i'))][e.target.getAttribute('data-f')] = e.target.value;
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    var r = await Vane.api('PUT', '/api/profile', {
      handle: $('profileHandle').value.trim().toLowerCase(),
      name: $('profileName').value,
      bio: $('profileBio').value,
      avatarKey: avatarKey,
      backgroundKey: bgKey,
      links: links.filter(function (l) { return l.url; }),
      enabled: $('profileEnabled').checked,
    });
    btn.disabled = false;
    if (!r.ok) { Vane.toast('err', r.error || 'Could not save the profile.'); return; }
    Vane.toast('ok', 'Saved.');
    fill(r.data.profile, r.data.hasChannel);
  });

  document.addEventListener('vane:profile', load);
})();
