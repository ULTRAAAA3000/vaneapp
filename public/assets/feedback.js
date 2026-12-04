/**
 * Feedback & Roadmap board: a full-width block at the bottom of the dashboard that folds open and shut (it starts shut, so it does not
 * get in the way). Inside, people vote on which network or feature gets built next, and suggest their own. The round button in the
 * bottom-left corner now belongs to the chat (messages-fab.js); this used to be a floating button with a dialog.
 *
 * Data: GET /api/feedback (the ideas with votes), POST /api/feedback { action: 'vote' | 'create' }.
 * You answer ideas (planned / building / shipped), hide spam and add polls in /admin → Feedback.
 * Texts from the server are put into the page escaped.
 */
(function () {
  'use strict';
  var esc = Vane.esc;
  var KINDS = { network: 'Network', feature: 'Feature', bug: 'Bug', other: 'Other' };
  var FILTERS = { all: 'All', network: 'Networks', feature: 'Features', bug: 'Bugs', other: 'Other' };
  var STATUS = { planned: ['Planned', 'bg-sky-400/15 text-sky-300'], building: ['Building now', 'bg-amber-400/15 text-amber-300'], done: ['Shipped', 'bg-emerald-400/15 text-emerald-300'] };
  var S = { items: [], kind: 'all', sort: 'top', loaded: false, busy: false, limits: { title: 80, body: 500 }, unavailable: false };
  var box, toggle, panel, fold;

  function build() {
    var app = document.getElementById('app');
    if (!app) return;
    box = document.createElement('section');
    box.id = 'feedbackBlock';
    box.className = 'glass-d-strong mt-10 rounded-3xl shadow-2xl';
    box.setAttribute('aria-labelledby', 'feedbackTitle');
    box.innerHTML =
      '<button id="feedbackToggle" type="button" class="flex w-full items-center justify-between gap-4 rounded-3xl p-5 text-left transition-colors hover:bg-white/[0.03] sm:p-6" aria-expanded="false" aria-controls="feedbackPanel">' +
        '<span class="min-w-0"><span id="feedbackTitle" class="block text-lg font-semibold tracking-tight">What should we build next?</span>' +
        '<span class="mt-0.5 block text-xs leading-relaxed text-white/50">Vote for the networks and features you want, or suggest your own. The most wanted ones get built first.</span></span>' +
        '<svg id="feedbackChevron" class="h-5 w-5 shrink-0 text-white/60 transition-transform" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>' +
      '</button>' +
      '<div id="feedbackFold" class="fold"><div class="fold-in"><div id="feedbackPanel" class="border-t border-white/10 p-5 sm:p-6">' +
        '<div class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">' +
          '<div id="feedbackVote">' +
            '<div class="flex flex-wrap items-center gap-1.5" id="feedbackKinds"></div>' +
            '<div id="feedbackList" class="mt-3 max-h-[32rem] space-y-2 overflow-y-auto pr-1" aria-live="polite"></div>' +
          '</div>' +
          '<div id="feedbackSuggest" class="space-y-4">' +
            '<h3 class="text-sm font-semibold">Suggest an idea</h3>' +
            '<div><label class="lbl" for="feedbackKind">What is it about?</label>' +
              '<select id="feedbackKind" class="field"><option value="network">A network to add</option><option value="feature" selected>A feature</option><option value="bug">Something that does not work</option><option value="other">Something else</option></select></div>' +
            '<div><label class="lbl" for="feedbackName">Title</label><input id="feedbackName" class="field" maxlength="80" placeholder="e.g. Pinterest, or: Repeat a post every week" autocomplete="off" /></div>' +
            '<div><label class="lbl" for="feedbackBody">Details <span class="normal-case tracking-normal text-white/30">(optional)</span></label>' +
              '<textarea id="feedbackBody" class="field min-h-[6rem] resize-y" maxlength="500" placeholder="What would you use it for?"></textarea>' +
              '<div id="feedbackCount" class="mt-1 text-right text-[11px] text-white/35">0 / 500</div></div>' +
            '<div id="feedbackErr" role="alert" class="hidden rounded-xl border border-red-400/25 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300"></div>' +
            '<button id="feedbackSend" type="button" class="btn btn-white w-full !py-3">Add to the board</button>' +
            '<p class="text-center text-[11px] text-white/35">Your idea is shown to other users without your name, and it starts with your vote.</p>' +
          '</div>' +
        '</div>' +
      '</div></div></div>';
    // before the status badge at the very end of the page
    var tail = app.querySelector('[data-status-badge]');
    if (tail && tail.parentElement && tail.parentElement.parentElement === app) app.insertBefore(box, tail.parentElement); else app.appendChild(box);

    toggle = box.querySelector('#feedbackToggle');
    panel = box.querySelector('#feedbackPanel');
    fold = box.querySelector('#feedbackFold');
    toggle.addEventListener('click', function () { setOpen(!fold.classList.contains('is-open')); });
    box.addEventListener('click', onClick);
    $('feedbackBody').addEventListener('input', function () { $('feedbackCount').textContent = $('feedbackBody').value.length + ' / ' + S.limits.body; });
    $('feedbackSend').addEventListener('click', send);
  }

  /** Our own elements only: looked up inside the block, never on the whole page (the dashboard has ids of its own, e.g. the Facebook panel). */
  function $(id) { return box.querySelector('#' + id); }

  /** Fold the block open or shut. The board is fetched the first time it opens. */
  function setOpen(on) {
    fold.classList.toggle('is-open', on);   // the block eases open and shut (vane.css .fold)
    toggle.setAttribute('aria-expanded', on ? 'true' : 'false');
    $('feedbackChevron').classList.toggle('rotate-180', on);
    if (on && !S.loaded) load();
  }

  async function load() {
    if (!S.loaded) $('feedbackList').innerHTML = '<p class="py-6 text-center text-sm text-white/40">Loading…</p>';
    var r = await Vane.api('GET', '/api/feedback');
    if (!r.ok) { $('feedbackList').innerHTML = '<p class="py-6 text-center text-sm text-red-300">' + esc(r.error || 'Could not load the board.') + '</p>'; return; }
    S.items = r.data.items || [];
    S.unavailable = !!r.data.unavailable;
    if (r.data.limits) S.limits = r.data.limits;
    S.loaded = true;
    render();
  }

  function render() {
    var kinds = ['all'].concat(Object.keys(KINDS));
    $('feedbackKinds').innerHTML = kinds.map(function (k) {
      var on = S.kind === k;
      return '<button type="button" data-fb-kind="' + k + '" aria-pressed="' + on + '" class="rounded-full px-3 py-1 text-xs font-medium transition ' + (on ? 'bg-white text-[#010101]' : 'bg-white/[0.07] text-white/70 hover:bg-white/[0.12]') + '">' + FILTERS[k] + '</button>';
    }).join('') +
      '<button type="button" data-fb-sort="' + (S.sort === 'top' ? 'new' : 'top') + '" class="ml-auto text-xs text-white/50 underline underline-offset-2 hover:text-white">' + (S.sort === 'top' ? 'Most voted first' : 'Newest first') + '</button>';

    var list = S.items.filter(function (i) { return S.kind === 'all' || i.kind === S.kind; });
    list.sort(function (a, b) {
      var da = a.status === 'done' ? 1 : 0, db = b.status === 'done' ? 1 : 0;
      if (da !== db) return da - db;
      return S.sort === 'new' ? b.createdAt - a.createdAt : b.votes - a.votes || b.createdAt - a.createdAt;
    });

    if (S.unavailable) { $('feedbackList').innerHTML = '<p class="py-6 text-center text-sm text-white/45">The feedback board is not available yet. Please check back soon.</p>'; return; }
    if (!list.length) {
      $('feedbackList').innerHTML = '<div class="py-8 text-center"><p class="text-sm text-white/50">' + (S.items.length ? 'Nothing here yet.' : 'No ideas yet.') + '</p><button type="button" data-fb-tab="suggest" class="btn btn-white btn-sm mt-3">Suggest the first one</button></div>';
      return;
    }
    $('feedbackList').innerHTML = list.map(function (i) {
      var st = STATUS[i.status];
      var closed = i.status === 'done';
      return '<div id="fb-' + esc(i.id) + '" class="flex items-start gap-3 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/5">' +
        '<button type="button" data-fb-vote="' + esc(i.id) + '"' + (closed ? ' disabled' : '') + ' aria-pressed="' + i.mine + '" aria-label="' + (i.mine ? 'Take back your vote for ' : 'Vote for ') + esc(i.title) + '" ' +
          'class="flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-xl text-xs font-semibold transition disabled:opacity-50 ' + (i.mine ? 'bg-white text-[#010101]' : 'bg-white/[0.07] text-white hover:bg-white/[0.14]') + '">' +
          '<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg><span class="mt-0.5 text-sm">' + i.votes + '</span></button>' +
        '<div class="min-w-0 flex-1"><div class="flex flex-wrap items-center gap-1.5"><span class="break-words text-sm font-medium">' + esc(i.title) + '</span>' +
          '<span class="rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white/50">' + esc(KINDS[i.kind] || i.kind) + '</span>' +
          (st ? '<span class="rounded-full px-2 py-0.5 text-[10px] font-semibold ' + st[1] + '">' + st[0] + '</span>' : '') +
          (i.own ? '<span class="text-[10px] text-white/35">Yours</span>' : '') + '</div>' +
          (i.body ? '<p class="mt-1 whitespace-pre-line break-words text-xs leading-relaxed text-white/55">' + esc(i.body) + '</p>' : '') + '</div></div>';
    }).join('');
  }

  async function vote(id, el) {
    if (S.busy) return;
    S.busy = true; el.disabled = true;
    var r = await Vane.api('POST', '/api/feedback', { action: 'vote', id: id });
    S.busy = false;
    if (!r.ok) { Vane.toast('err', r.error); el.disabled = false; return; }
    S.items.forEach(function (i) { if (i.id === id) { i.mine = r.data.voted; i.votes = r.data.votes; } });
    render();
  }

  async function send() {
    if (S.busy) return;
    var err = $('feedbackErr'), title = $('feedbackName').value.trim();
    err.classList.add('hidden');
    if (title.length < 3) { err.textContent = 'Give the idea a short title (at least 3 characters).'; err.classList.remove('hidden'); $('feedbackName').focus(); return; }
    S.busy = true; $('feedbackSend').disabled = true;
    var r = await Vane.api('POST', '/api/feedback', { action: 'create', kind: $('feedbackKind').value, title: title, body: $('feedbackBody').value.trim() });
    S.busy = false; $('feedbackSend').disabled = false;
    if (!r.ok) {
      // the same idea is already there: take the person to it instead of leaving them with a dead end
      var dupId = r.data && r.data.itemId;
      if (dupId) { Vane.toast('err', r.error); S.kind = 'all'; await load(); var row = $('fb-' + dupId); if (row) row.scrollIntoView({ block: 'center' }); return; }
      err.textContent = r.error || 'Could not add the idea.'; err.classList.remove('hidden');
      return;
    }
    Vane.toast('ok', 'Thank you! Your idea is on the board and has your vote.');
    $('feedbackName').value = ''; $('feedbackBody').value = ''; $('feedbackCount').textContent = '0 / ' + S.limits.body;
    S.kind = 'all'; S.sort = 'new';
    await load();
  }

  function onClick(e) {
    var t = e.target.closest('[data-fb-tab],[data-fb-kind],[data-fb-sort],[data-fb-vote]');
    if (!t) return;
    if (t.hasAttribute('data-fb-tab')) { $('feedbackName').focus(); $('feedbackSuggest').scrollIntoView({ block: 'nearest' }); }   // "Suggest the first one"
    else if (t.hasAttribute('data-fb-kind')) { S.kind = t.getAttribute('data-fb-kind'); render(); }
    else if (t.hasAttribute('data-fb-sort')) { S.sort = t.getAttribute('data-fb-sort'); render(); }
    else if (t.hasAttribute('data-fb-vote')) vote(t.getAttribute('data-fb-vote'), t);
  }

  build();
})();
