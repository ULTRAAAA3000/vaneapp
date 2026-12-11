(function () {
  'use strict';
  // Library: text the team reuses. Snippets (a sign-off, a disclaimer) and hashtag sets. Posts can insert them in one click.
  var esc = WS.esc, view = null, $ = function (id) { return document.getElementById(id); };
  var L = { entries: [], limit: 100, kind: 'snippet' };
  var canEdit = function () { return WS.can('edit') && !WS.S.frozen; };
  var LABEL = { snippet: 'Snippets', hashtags: 'Hashtag sets', brand: 'Brand rules' };
  var B = null;

  function load() { return WS.api('GET', '/api/cowork/library').then(function (r) { if (r.ok) { L.entries = r.data.entries; L.limit = r.data.limit || 100; } return r; }); }
  function paint() {
    var box = $('lBody'); if (!box) return;
    if (L.kind === 'brand') return paintBrand(box);
    var list = L.entries.filter(function (x) { return x.kind === L.kind; });
    box.innerHTML = list.length ? '<div class="grid gap-3 md:grid-cols-2">' + list.map(function (x, k) { return '<div class="wp-card" style="animation-delay:' + Math.min(k * 35, 280) + 'ms"><div class="flex items-start justify-between gap-2"><b class="min-w-0 truncate">' + esc(x.title) + '</b><span class="flex gap-1"><button class="btn btn-ghost btn-sm" data-copy="' + esc(x.id) + '">Copy</button>' + (canEdit() ? '<button class="btn btn-ghost btn-sm" data-edit="' + esc(x.id) + '">Edit</button>' : '') + '</span></div><p class="mt-2 whitespace-pre-wrap break-words text-sm text-white/65" style="display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden">' + esc(x.body) + '</p></div>'; }).join('') + '</div>'
      : WS.emptyState('library', 'Nothing saved yet', L.kind === 'snippet' ? 'Save the lines you type again and again: a sign-off, an address, a disclaimer.' : 'Save sets of hashtags for a topic so nobody retypes them.', canEdit() ? '<button class="btn btn-white btn-sm mt-4" data-add="1">Add one</button>' : '');
  }
  function shell() {
    view.innerHTML = WS.frozenHtml() + '<div class="ws-head"><div><h1 class="ws-h1">Library</h1><p class="ws-sub">Reusable text for the whole team. Insert it into any post from the editor.</p></div>' + (canEdit() && L.kind !== 'brand' ? '<button class="btn btn-white" data-add="1">' + WS.icon('plus', 'mr-1 inline h-4 w-4') + ' Add</button>' : '') + '</div><div class="mb-4"><span class="ws-seg" role="group">' + Object.keys(LABEL).map(function (k) { return '<button data-kind="' + k + '" aria-pressed="' + (L.kind === k) + '">' + LABEL[k] + '</button>'; }).join('') + '</span></div><div id="lBody"></div>'; paint();
  }
  function paintBrand(box) {
    if (!B) { box.innerHTML = '<div class="ws-skel h-40"></div>'; WS.api('GET', '/api/cowork/brand').then(function (r) { B = r.ok ? r.data.brand : { tone: '', banned: [], requiredTags: [] }; if (L.kind === 'brand') paintBrand($('lBody')); }); return; }
    var own = WS.S.role === 'owner' && !WS.S.frozen;
    box.innerHTML = '<div class="wp-card max-w-2xl"><p class="text-sm text-white/60">Set the rules once. People writing posts get a gentle warning when a post breaks them, and reviewers see it too. Nothing is blocked or rewritten.</p>' +
      (own ? '<form id="bForm" class="ws-form" autocomplete="off"><label>Tone of voice<textarea id="bTone" class="field w-full" rows="3" maxlength="400" placeholder="Warm, short, no jargon. We say “you”, not “customers”.">' + esc(B.tone) + '</textarea></label><label>Words to avoid <span class="text-white/35">(commas or new lines)</span><textarea id="bBan" class="field w-full" rows="3" placeholder="cheap, best ever, free money">' + esc(B.banned.join(', ')) + '</textarea></label><label>Hashtags every post needs<input id="bTags" class="field w-full" placeholder="#brewco, #coffee" value="' + esc(B.requiredTags.join(', ')) + '" /></label><div class="mt-4"><button class="btn btn-white btn-sm" type="submit">Save rules</button></div></form>'
        : '<dl class="mt-4 grid gap-3 text-sm"><div><dt class="text-xs text-white/40">Tone</dt><dd>' + esc(B.tone || 'Not set') + '</dd></div><div><dt class="text-xs text-white/40">Avoid</dt><dd class="flex flex-wrap gap-1.5">' + (B.banned.length ? B.banned.map(function (w) { return '<span class="ws-chip bad">' + esc(w) + '</span>'; }).join('') : 'Nothing') + '</dd></div><div><dt class="text-xs text-white/40">Every post needs</dt><dd class="flex flex-wrap gap-1.5">' + (B.requiredTags.length ? B.requiredTags.map(function (w) { return '<span class="ws-chip acc">' + esc(w) + '</span>'; }).join('') : 'Nothing') + '</dd></div></dl>') + '</div>';
    var f = $('bForm');
    if (f) f.addEventListener('submit', function (e) { e.preventDefault(); WS.api('PATCH', '/api/cowork/brand', { tone: $('bTone').value, banned: $('bBan').value, requiredTags: $('bTags').value }).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); B = r.data.brand; WS.toast('Rules saved.'); paintBrand($('lBody')); }); });
  }
  function form(x) {
    var pane = WS.modal('<h3 class="text-lg font-semibold">' + (x ? 'Edit' : 'New') + ' ' + (L.kind === 'snippet' ? 'snippet' : 'hashtag set') + '</h3><form id="lForm" class="ws-form" autocomplete="off"><label>Name<input id="lTitle" class="field w-full" maxlength="60" value="' + esc(x ? x.title : '') + '" autofocus /></label><label>' + (L.kind === 'snippet' ? 'Text' : 'Hashtags') + '<textarea id="lText" class="field w-full" rows="6" maxlength="2000" placeholder="' + (L.kind === 'snippet' ? '' : '#coffee #roastery #morning') + '">' + esc(x ? x.body : '') + '</textarea></label><div class="mt-5 flex flex-wrap justify-between gap-2"><span>' + (x ? '<button type="button" class="btn btn-ghost btn-sm" id="lDel">Delete</button>' : '') + '</span><span class="flex gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Save</button></span></div></form>');
    pane.querySelector('#lForm').addEventListener('submit', function (e) { e.preventDefault(); var body = { title: $('lTitle').value, body: $('lText').value }; if (x) body.id = x.id; else body.kind = L.kind; WS.api(x ? 'PATCH' : 'POST', '/api/cowork/library', body).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not save.', true); WS.close(); load().then(paint); }); });
    var d = pane.querySelector('#lDel'); if (d) d.addEventListener('click', function () { WS.confirm('Delete “' + x.title + '”?', '', 'Delete').then(function (ok) { if (ok) WS.api('DELETE', '/api/cowork/library?id=' + encodeURIComponent(x.id)).then(function (r) { if (!r.ok) return WS.toast(r.error || 'Could not delete.', true); WS.close(); load().then(paint); }); }); });
  }
  function wire() {
    view.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-add],[data-edit],[data-copy],[data-kind]') : null; if (!t) return;
      var en = function (id) { return L.entries.filter(function (x) { return x.id === id; })[0]; };
      if (t.hasAttribute('data-kind')) { L.kind = t.getAttribute('data-kind'); return shell(); }
      if (t.hasAttribute('data-add')) return form(null);
      if (t.hasAttribute('data-edit')) return form(en(t.getAttribute('data-edit')));
      var x = en(t.getAttribute('data-copy')); if (!x) return;
      try { navigator.clipboard.writeText(x.body).then(function () { WS.toast('Copied.'); }, function () { WS.toast('Could not copy.', true); }); } catch (err) { WS.toast('Could not copy.', true); }
    });
  }
  WS.register({ id: 'library', label: 'Library', icon: 'library', order: 33, render: function (v) { view = v; shell(); wire(); load().then(paint); } });
})();
