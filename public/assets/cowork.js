(function () {
  'use strict';
  // Cowork, closed preview: the Team tab on SAMPLE data. Nothing is read from or written to the server (documentation/COWORK_IMPLEMENTATION.md).
  var pipeline = document.getElementById('teamPipeline');
  if (!pipeline) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  var STAGES = [['draft', 'Draft'], ['review', 'In review'], ['approved', 'Approved'], ['scheduled', 'Scheduled']];
  var members = [
    { name: 'You', role: 'owner' }, { name: 'Anna K.', role: 'editor' }, { name: 'Mark S.', role: 'editor' }, { name: 'Olena P.', role: 'viewer' }
  ];
  var MAX_SEATS = 5;
  var posts = [
    { id: 1, text: 'Autumn menu is live. Three new dishes, all made with local produce.', stage: 'draft', by: 'Anna K.', comments: [] },
    { id: 2, text: 'Meet the team behind the bar: a short story about how we pick our coffee.', stage: 'review', by: 'Mark S.', comments: [{ who: 'Client', text: 'Please use the new logo.' }] },
    { id: 3, text: 'Friday night: live music from 8 pm. Book a table in the link.', stage: 'approved', by: 'Anna K.', comments: [] },
    { id: 4, text: 'Thank you for a great month. See you in November!', stage: 'scheduled', by: 'Mark S.', comments: [] }
  ];
  var log = ['Anna K. sent “Meet the team…” to review', 'Client left a comment on “Meet the team…”', 'You approved “Friday night…”', 'Mark S. was added as an editor'];
  var openId = 2;

  function draw() {
    pipeline.innerHTML = STAGES.map(function (s) {
      var items = posts.filter(function (p) { return p.stage === s[0]; });
      return '<div class="rounded-2xl border border-white/10 p-3"><div class="flex items-center justify-between text-xs text-white/55"><span class="font-semibold text-white/80">' + s[1] + '</span><span>' + items.length + '</span></div>' +
        items.map(function (p) { return '<button type="button" data-post="' + p.id + '" class="mt-2 block w-full rounded-xl bg-white/[0.05] p-2.5 text-left text-xs leading-snug text-white/75 hover:bg-white/10"' + (p.id === openId ? ' aria-current="true"' : '') + '>' + esc(p.text.slice(0, 60)) + (p.text.length > 60 ? '…' : '') + '</button>'; }).join('') + '</div>';
    }).join('');

    var p = posts.filter(function (x) { return x.id === openId; })[0];
    var next = { draft: ['review', 'Send to review'], review: ['approved', 'Approve'], approved: ['scheduled', 'Schedule'] }[p.stage];
    $('teamPost').innerHTML = '<p class="text-sm leading-relaxed text-white/85">' + esc(p.text) + '</p><p class="mt-1 text-xs text-white/40">By ' + esc(p.by) + '</p>' +
      (p.comments.length ? '<ul class="mt-3 space-y-1.5">' + p.comments.map(function (c) { return '<li class="rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/70"><span class="font-semibold text-white/85">' + esc(c.who) + ':</span> ' + esc(c.text) + '</li>'; }).join('') + '</ul>' : '<p class="mt-3 text-xs text-white/40">No comments yet.</p>') +
      '<div class="mt-3 flex flex-wrap gap-2">' + (next ? '<button type="button" class="btn btn-white btn-sm" data-move="' + next[0] + '">' + next[1] + '</button>' : '') +
      '<button type="button" class="btn btn-ghost btn-sm" data-comment="1">Add a comment</button></div>' +
      '<p class="mt-3 text-[11px] text-white/35">An editor can only send a post to review: approving and scheduling are for the owner or the client by link.</p>';

    $('teamSeats').textContent = '· ' + members.length + ' of ' + MAX_SEATS + ' seats';
    $('teamMembers').innerHTML = members.map(function (m) {
      return '<div class="flex items-center justify-between rounded-xl border border-white/10 px-3 py-2 text-sm"><span>' + esc(m.name) + '</span><span class="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/55">' + m.role + '</span></div>';
    }).join('');
    $('teamLog').innerHTML = log.slice(0, 6).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('');
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-post],[data-move],[data-comment]') : null;
    if (!t || !pipeline) return;
    var p = posts.filter(function (x) { return x.id === openId; })[0];
    if (t.hasAttribute('data-post')) openId = Number(t.getAttribute('data-post'));
    else if (t.hasAttribute('data-move')) { p.stage = t.getAttribute('data-move'); log.unshift('You moved “' + p.text.slice(0, 24) + '…” to ' + p.stage); }
    else if (t.hasAttribute('data-comment')) { p.comments.push({ who: 'You', text: 'Sample comment' }); log.unshift('You commented on “' + p.text.slice(0, 24) + '…”'); }
    else return;
    draw();
  });
  draw();
})();
