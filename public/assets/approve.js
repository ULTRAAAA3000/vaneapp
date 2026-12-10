(function () {
  'use strict';
  // The client's approval page (Cowork). The secret is the part of the address after the #: it is never sent in the page request,
  // only in the body of the calls below. No account. Approve, return with a comment, or just comment.
  var list = document.getElementById('apList'), intro = document.getElementById('apIntro');
  if (!list) return;
  var token = (location.hash || '').replace(/^#/, ''), posts = [], label = '', openRet = '';
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var STATE = { review: ['Waiting for your approval', 'text-white/55'], approved: ['Approved. Thank you!', 'text-emerald-300'], returned: ['Returned with your comment.', 'text-amber-300'], scheduled: ['Approved and scheduled.', 'text-emerald-300'], draft: ['Being reworked by the team.', 'text-white/55'] };

  function call(body) {
    body.token = token;
    return fetch('/api/cowork/client', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Something went wrong.' }; }).then(function (j) { j.status = r.status; return j; }); })
      .catch(function () { return { ok: false, error: 'Network error. Check your connection and try again.' }; });
  }
  function when(sec) { return sec ? new Date(sec * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'no time set'; }

  function draw() {
    if (!posts.length) { list.innerHTML = '<p class="text-sm text-white/45">There is nothing to review in this link.</p>'; return; }
    list.innerHTML = posts.map(function (p) {
      var st = STATE[p.status] || STATE.draft, waiting = p.status === 'review';
      if (p.status === 'draft') return '<article class="glass-d rounded-2xl p-5" data-id="' + esc(p.id) + '"><p class="text-sm text-white/55">This post is being reworked by the team. It will appear here again when it is ready for your approval.</p></article>';
      return '<article class="glass-d rounded-2xl p-5" data-id="' + esc(p.id) + '"><p class="whitespace-pre-wrap text-sm leading-relaxed text-white/85">' + esc(p.content) + '</p>' +
        (p.mediaUrl ? '<p class="mt-2 text-xs"><a class="text-white/60 underline" href="' + esc(p.mediaUrl) + '" target="_blank" rel="noopener noreferrer">Attached file</a></p>' + (/\.(jpg|png|webp)$/i.test(p.mediaUrl) ? '<img class="mt-2 max-h-56 rounded-xl border border-white/10" src="' + esc(p.mediaUrl) + '" alt="Attached picture" loading="lazy" />' : '') : '') +
        '<p class="mt-2 text-xs text-white/40">' + esc(when(p.scheduledAt)) + ' · ' + esc(p.channels || 'no channel') + '</p>' +
        '<p class="mt-3 text-sm ' + st[1] + '">' + st[0] + '</p>' +
        (p.comments.length ? '<ul class="mt-3 space-y-1.5">' + p.comments.map(function (c) { return '<li class="rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/70"><span class="font-semibold text-white/85">' + esc(c.from) + ':</span> ' + esc(c.body) + '</li>'; }).join('') + '</ul>' : '') +
        (waiting ? '<div class="mt-4 flex flex-wrap gap-2"><button type="button" class="btn btn-white btn-sm" data-ok="' + esc(p.id) + '">Approve</button><button type="button" class="btn btn-ghost btn-sm" data-ret="' + esc(p.id) + '">Return with comment</button></div>' +
          '<form class="mt-3' + (openRet === p.id ? '' : ' hidden') + '" data-form="' + esc(p.id) + '" autocomplete="off"><textarea class="field w-full" rows="3" maxlength="1000" placeholder="What should change?" aria-label="Comment"></textarea><p class="mt-1 hidden text-xs text-amber-300" data-err>Write what should change.</p><button type="submit" class="btn btn-white btn-sm mt-2">Send</button></form>' : '') +
        '</article>';
    }).join('');
  }

  function bad(msg) { intro.textContent = ''; list.innerHTML = '<div class="glass-d rounded-2xl p-5 text-sm text-white/65">' + esc(msg) + '</div>'; }
  function load() {
    return call({ action: 'view' }).then(function (j) {
      if (!j.ok) return bad(j.status === 404 ? 'This link does not work or has expired. Ask the person who sent it for a new one.' : (j.error || 'Could not load.'));
      posts = j.posts; label = j.label;
      intro.textContent = label ? 'Prepared for ' + label + '. No account needed: approve a post, or return it with a comment.' : 'No account needed: approve a post, or return it with a comment.';
      draw();
    });
  }
  function act(body) { return call(body).then(function (j) { if (!j.ok) { window.alert(j.error || 'Could not do that.'); } openRet = ''; return load(); }); }

  list.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-ok],[data-ret]') : null;
    if (!t) return;
    if (t.hasAttribute('data-ok')) return act({ action: 'approve', itemId: t.getAttribute('data-ok') });
    openRet = t.getAttribute('data-ret'); draw();
    var f = list.querySelector('[data-form="' + openRet + '"]'); if (f) f.querySelector('textarea').focus();
  });
  list.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, text = f.querySelector('textarea').value.trim();
    if (!text) { f.querySelector('[data-err]').classList.remove('hidden'); return; }   // a return needs a reason
    act({ action: 'return', itemId: f.getAttribute('data-form'), comment: text });
  });

  if (!/^[0-9a-f]{64}$/.test(token)) bad('This link is not complete. Open the whole link you were sent.'); else load();
})();
