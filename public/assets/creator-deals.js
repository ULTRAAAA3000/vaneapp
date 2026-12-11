(function () {
  'use strict';
  // Deals: the brand pipeline. Cards move between stages (drag, or the stage field in the drawer); each deal has deliverables and an optional status page for the brand.
  var esc = CR.esc;
  var STAGES = [['lead', 'Lead'], ['negotiating', 'Negotiating'], ['agreed', 'Agreed'], ['producing', 'Producing'], ['published', 'Published'], ['paid', 'Paid'], ['lost', 'Lost']];
  var CURS = ['USD', 'EUR', 'UAH', 'GBP', 'PLN', 'CZK'];
  var deals = [], summary = null, host = null, posts = null;

  function load(view) {
    CR.api('GET', '/api/creator/deals').then(function (r) {
      if (!r.ok) { view.innerHTML = CR.emptyState('deals', 'Could not load', r.error || 'Please try again.'); return; }
      deals = r.data.deals; summary = r.data.summary; paint(view);
    });
  }
  function progress(d) { var n = d.deliverables.length, k = d.deliverables.filter(function (x) { return x.done; }).length; return n ? k + '/' + n : ''; }
  function card(d) {
    var late = d.dueAt && d.dueAt * 1000 < Date.now() && ['agreed', 'producing'].indexOf(d.stage) >= 0;
    var h = 0, i; for (i = 0; i < d.brand.length; i++) h = (h * 31 + d.brand.charCodeAt(i)) >>> 0;
    var hue = h % 360, ini = d.brand.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?';
    return '<button type="button" class="ws-post cr-deal dv" draggable="true" data-id="' + d.id + '">' +
      '<span class="dv-top"><span class="dv-logo" style="--h:' + hue + '">' + esc(ini) + '</span><span class="min-w-0 flex-1"><b class="block truncate">' + esc(d.brand) + '</b>' + (d.title ? '<small class="block truncate">' + esc(d.title) + '</small>' : '') + '</span></span>' +
      (d.valueCents ? '<span class="dv-value">' + esc(CR.money(d.valueCents, d.currency)) + '</span>' : '') +
      '<span class="cr-deal-meta">' + (d.dueAt ? '<span class="ws-chip' + (late ? ' bad' : '') + '">' + CR.icon('clock', 'h-3 w-3') + ' ' + CR.date(d.dueAt) + '</span>' : '') + (progress(d) ? '<span class="ws-chip">' + progress(d) + '</span>' : '') + (d.share ? '<span class="ws-chip acc">' + CR.icon('link', 'h-3 w-3') + ' shared</span>' : '') + '</span></button>';
  }
  function paint(view) {
    var s = summary;
    view.innerHTML = '<div class="ws-head"><div><h1 class="ws-h1">Deals</h1><p class="ws-sub">Every brand from the first message to the payment. Drag a card to the next stage.</p></div><button class="btn btn-white" id="dNew">' + CR.icon('plus', 'mr-1 inline h-4 w-4') + ' New deal</button></div>' +
      '<div class="ws-grid c4 mb-4">' + [['In the pipeline', s.openCents], ['Due this month', s.monthCents], ['Paid', s.paidCents]].map(function (x) { return '<div class="ws-card ws-stat"><b class="cr-big">' + esc(CR.money(x[1], s.currency)) + '</b><span>' + x[0] + '</span></div>'; }).join('') +
      '<div class="ws-card ws-stat"><b data-count="' + s.open + '">0</b><span>open deals</span></div></div>' + (s.byCurrency ? '<p class="mb-3 text-xs text-white/40">Money is added up for deals in ' + esc(s.currency) + ' only.</p>' : '') +
      (deals.length ? '' : CR.emptyState('deals', 'No deals yet', 'Add the first brand you talk to. You will see what is in progress and what is waiting for a payment.', '<button class="btn btn-white btn-sm mt-3" id="dNew2">Add a deal</button>')) +
      '<div class="ws-board cr-board" id="dBoard">' + STAGES.map(function (st) {
        var list = deals.filter(function (d) { return d.stage === st[0]; });
        return '<div class="ws-col" data-stage="' + st[0] + '"><h3>' + st[1] + ' <span>' + list.length + '</span></h3>' + list.map(card).join('') + '</div>'; }).join('') + '</div>';
    CR.countUp(view);
    var board = document.getElementById('dBoard'), drag = null;
    var nw = function () { edit(null); };
    document.getElementById('dNew').addEventListener('click', nw);
    var n2 = document.getElementById('dNew2'); if (n2) n2.addEventListener('click', nw);
    board.addEventListener('click', function (e) { var c = e.target.closest ? e.target.closest('.cr-deal') : null; if (c) edit(deals.filter(function (d) { return d.id === c.getAttribute('data-id'); })[0]); });
    board.addEventListener('dragstart', function (e) { var c = e.target.closest ? e.target.closest('.cr-deal') : null; if (!c) return; drag = c.getAttribute('data-id'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', drag); } catch (x) { /* ok */ } });
    board.addEventListener('dragover', function (e) { var col = e.target.closest ? e.target.closest('.ws-col') : null; if (col && drag) { e.preventDefault(); [].forEach.call(board.querySelectorAll('.ws-col'), function (c) { c.classList.toggle('over', c === col); }); } });
    board.addEventListener('dragleave', function (e) { if (!board.contains(e.relatedTarget)) [].forEach.call(board.querySelectorAll('.ws-col'), function (c) { c.classList.remove('over'); }); });
    board.addEventListener('drop', function (e) {
      var col = e.target.closest ? e.target.closest('.ws-col') : null; e.preventDefault();
      [].forEach.call(board.querySelectorAll('.ws-col'), function (c) { c.classList.remove('over'); });
      if (!col || !drag) return;
      var id = drag, st = col.getAttribute('data-stage'); drag = null;
      var d = deals.filter(function (x) { return x.id === id; })[0]; if (!d || d.stage === st) return;
      var before = d.stage; d.stage = st; paint(view);
      CR.api('PATCH', '/api/creator/deals', { id: id, stage: st }).then(function (r) { if (!r.ok) { d.stage = before; paint(view); CR.toast(r.error || 'Could not move the deal.', true); } else CR.refresh(); });
    });
  }
  function candidates(cb) {
    if (posts) return cb(posts);
    CR.api('GET', '/api/creator/kit').then(function (r) { posts = r.ok ? (r.data.candidates || []) : []; cb(posts); });
  }
  function edit(d) {
    var isNew = !d, cur = d ? JSON.parse(JSON.stringify(d)) : { brand: '', contact: '', title: '', stage: 'lead', valueCents: 0, currency: 'USD', dueAt: null, notes: '', deliverables: [], share: false, token: '' };
    candidates(function (cands) {
      var pane = CR.drawer('');
      var link = function () { return CR.origin + '/deal/' + cur.token; };
      var paintDrawer = function () {
        pane.innerHTML = '<div class="flex items-start justify-between gap-3"><h3 class="text-lg font-semibold">' + (isNew ? 'New deal' : esc(cur.brand)) + '</h3><button class="btn btn-ghost btn-sm" data-close="1" aria-label="Close">✕</button></div>' +
          '<form id="dForm" class="ws-form" autocomplete="off" novalidate>' +
          '<label>Brand<input class="field w-full" id="dBrand" maxlength="80" value="' + esc(cur.brand) + '" placeholder="Acme" autofocus /></label>' +
          '<label>Deal<input class="field w-full" id="dTitle" maxlength="120" value="' + esc(cur.title) + '" placeholder="Spring campaign, 2 reels + 3 stories" /></label>' +
          '<div class="cr-two"><label>Stage<select class="field w-full" id="dStage">' + STAGES.map(function (s) { return '<option value="' + s[0] + '"' + (cur.stage === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></label>' +
          '<label>Due date<input class="field w-full" id="dDue" type="date" value="' + CR.dateInput(cur.dueAt) + '" /></label></div>' +
          '<div class="cr-two"><label>Value<input class="field w-full" id="dVal" type="number" min="0" step="1" value="' + (cur.valueCents ? cur.valueCents / 100 : '') + '" placeholder="0" /></label>' +
          '<label>Currency<select class="field w-full" id="dCur">' + CURS.map(function (c) { return '<option' + (cur.currency === c ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label></div>' +
          '<label>Contact<input class="field w-full" id="dContact" maxlength="120" value="' + esc(cur.contact) + '" placeholder="Name, e-mail or phone" /></label>' +
          '<label>Notes (only you see them)<textarea class="field w-full" id="dNotes" rows="3" maxlength="2000">' + esc(cur.notes) + '</textarea></label>' +
          '<h4 class="ws-h2 mt-5">Deliverables</h4><div id="dItems">' + cur.deliverables.map(function (x, i) {
            return '<div class="cr-item" data-i="' + i + '"><button type="button" class="ws-tick' + (x.done ? ' done' : '') + '" data-tick="' + i + '" aria-label="Done" aria-pressed="' + x.done + '">' + (x.done ? CR.icon('check') : '') + '</button><input class="field" data-t="' + i + '" maxlength="160" value="' + esc(x.text) + '" aria-label="Deliverable" />' +
              '<select class="field cr-link" data-p="' + i + '" aria-label="Linked post"><option value="">No post</option>' + cands.map(function (c) { return '<option value="' + esc(c.id) + '"' + (x.postId === c.id ? ' selected' : '') + '>' + esc(c.text.slice(0, 40)) + '</option>'; }).join('') + '</select>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-rm="' + i + '" aria-label="Remove">' + CR.icon('trash', 'h-4 w-4') + '</button></div>'; }).join('') + '</div>' +
          '<div class="mt-2 flex gap-2"><input class="field flex-1" id="dNewItem" maxlength="160" placeholder="e.g. 1 reel, 2 stories" /><button type="button" class="btn btn-ghost btn-sm" id="dAddItem">Add</button></div>' +
          (isNew ? '' : '<h4 class="ws-h2 mt-6">Page for the brand</h4><p class="text-xs text-white/50">A read-only page with the stage, the deliverables and the results of the linked posts. It never shows the value, your notes or the contact.</p>' +
            '<div class="cr-pub"><div><b>Share the status page</b></div><button type="button" class="cr-switch" role="switch" id="dShare" aria-checked="' + cur.share + '" aria-label="Share the status page"></button></div>' +
            (cur.share ? '<p class="cr-url mt-2">' + esc(link().replace(/^https?:\/\//, '')) + '</p><div class="mt-2 flex flex-wrap gap-2"><button type="button" class="btn btn-ghost btn-sm" id="dCopy">Copy link</button><a class="btn btn-ghost btn-sm" href="' + esc(link()) + '" target="_blank" rel="noopener">Open</a><button type="button" class="btn btn-ghost btn-sm" id="dNewLink">New link</button></div>' : '')) +
          '<p id="dErr" class="mt-3 text-sm text-rose-300"></p>' +
          '<div class="mt-5 flex items-center justify-between gap-2">' + (isNew ? '<span></span>' : '<button type="button" class="btn btn-ghost btn-sm" id="dDel">Delete</button>') + '<button type="submit" class="btn btn-white" id="dSave">' + (isNew ? 'Add deal' : 'Save') + '</button></div></form>';
        bind();
      };
      var grab = function () {
        cur.brand = document.getElementById('dBrand').value; cur.title = document.getElementById('dTitle').value; cur.stage = document.getElementById('dStage').value;
        cur.dueAt = CR.inputDate(document.getElementById('dDue').value); var v = document.getElementById('dVal').value; cur.valueCents = v === '' ? 0 : Math.round(Number(v) * 100);
        cur.currency = document.getElementById('dCur').value; cur.contact = document.getElementById('dContact').value; cur.notes = document.getElementById('dNotes').value;
      };
      var addItem = function () { var i = document.getElementById('dNewItem'), t = i.value.trim(); if (!t || cur.deliverables.length >= 30) return; grab(); cur.deliverables.push({ id: 'n' + Date.now().toString(36) + cur.deliverables.length, text: t, done: false, postId: null }); paintDrawer(); document.getElementById('dNewItem').focus(); };
      function bind() {
        var form = document.getElementById('dForm');
        form.addEventListener('click', function (e) {
          var t = e.target.closest ? e.target.closest('[data-tick]') : null;
          if (t) { grab(); var x = cur.deliverables[+t.getAttribute('data-tick')]; x.done = !x.done; paintDrawer(); return; }
          var rm = e.target.closest ? e.target.closest('[data-rm]') : null;
          if (rm) { grab(); cur.deliverables.splice(+rm.getAttribute('data-rm'), 1); paintDrawer(); return; }
          if (e.target.closest && e.target.closest('#dAddItem')) return addItem();
          if (e.target.closest && e.target.closest('#dCopy')) return CR.copy(link());
          if (e.target.closest && e.target.closest('#dNewLink')) { CR.confirm('Make a new link?', 'The old link of the brand stops working.', 'New link').then(function (ok) { if (!ok) return; CR.api('POST', '/api/creator/deals', { action: 'new_link', id: cur.id }).then(function (r) { if (!r.ok) return CR.toast(r.error || 'Could not do that.', true); cur.token = r.data.token; edit2(); }); }); return; }
          if (e.target.closest && e.target.closest('#dShare')) { grab(); var want = !cur.share; CR.api('PATCH', '/api/creator/deals', { id: cur.id, share: want }).then(function (r) { if (!r.ok) return CR.toast(r.error || 'Could not change that.', true); cur.share = want; var l = deals.filter(function (x) { return x.id === cur.id; })[0]; if (l) l.share = want; paintDrawer(); }); return; }
          if (e.target.closest && e.target.closest('#dDel')) { CR.confirm('Delete this deal?', 'The deal, its deliverables and the brand page are removed for good.', 'Delete').then(function (ok) { if (!ok) return; CR.api('DELETE', '/api/creator/deals?id=' + cur.id).then(function (r) { if (!r.ok) return CR.toast(r.error || 'Could not delete.', true); CR.close(); route(); }); }); }
        });
        form.addEventListener('input', function (e) { var t = e.target; if (t.hasAttribute('data-t')) cur.deliverables[+t.getAttribute('data-t')].text = t.value; });
        form.addEventListener('change', function (e) { var t = e.target; if (t.hasAttribute('data-p')) cur.deliverables[+t.getAttribute('data-p')].postId = t.value || null; });
        document.getElementById('dNewItem').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addItem(); } });
        form.addEventListener('submit', function (e) {
          e.preventDefault(); grab();
          if (!cur.brand.trim()) { document.getElementById('dErr').textContent = 'Who is the brand?'; return; }
          var body = { brand: cur.brand, title: cur.title, stage: cur.stage, dueAt: cur.dueAt, value: cur.valueCents / 100, currency: cur.currency, contact: cur.contact, notes: cur.notes, deliverables: cur.deliverables };
          var go = document.getElementById('dSave'); go.disabled = true;
          var req = isNew ? CR.api('POST', '/api/creator/deals', body) : CR.api('PATCH', '/api/creator/deals', Object.assign({ id: cur.id, share: cur.share }, body));
          req.then(function (r) { go.disabled = false; if (!r.ok) { document.getElementById('dErr').textContent = r.error || 'Could not save.'; return; } CR.toast(isNew ? 'Deal added.' : 'Saved.'); CR.close(); route(); });
        });
      }
      var edit2 = paintDrawer;
      paintDrawer();
    });
  }
  var routeView = null;
  function route() { CR.refresh(); if (routeView) load(routeView); }
  function render(view) { routeView = view; view.innerHTML = '<div class="ws-skel" style="height:280px"></div>'; load(view); }
  CR.register({ id: 'deals', label: 'Deals', icon: 'deals', order: 3, render: render, badge: function () { return CR.S.deals && CR.S.deals.open ? String(CR.S.deals.open) : ''; } });
})();
