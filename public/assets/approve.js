(function () {
  'use strict';
  // The client's approval page, closed preview: SAMPLE data, nothing is sent anywhere (documentation/COWORK_IMPLEMENTATION.md).
  var list = document.getElementById('apList');
  if (!list) return;
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var posts = [
    { id: 1, text: 'Meet the team behind the bar: a short story about how we pick our coffee.', when: 'Fri 14 Dec, 10:00', channels: 'Instagram, Facebook', state: 'wait' },
    { id: 2, text: 'Friday night: live music from 8 pm. Book a table in the link.', when: 'Sat 15 Dec, 18:00', channels: 'Instagram', state: 'wait' }
  ];

  function draw() {
    list.innerHTML = posts.map(function (p) {
      var body = '<p class="text-sm leading-relaxed text-white/85">' + esc(p.text) + '</p><p class="mt-2 text-xs text-white/40">' + esc(p.when) + ' · ' + esc(p.channels) + '</p>';
      if (p.state === 'ok') return '<article class="glass-d rounded-2xl p-5">' + body + '<p class="mt-3 text-sm text-emerald-300">Approved. Thank you!</p></article>';
      if (p.state === 'back') return '<article class="glass-d rounded-2xl p-5">' + body + '<p class="mt-3 text-sm text-amber-300">Returned with your comment.</p></article>';
      return '<article class="glass-d rounded-2xl p-5" data-id="' + p.id + '">' + body +
        '<div class="mt-4 flex flex-wrap gap-2"><button type="button" class="btn btn-white btn-sm" data-ok="' + p.id + '">Approve</button><button type="button" class="btn btn-ghost btn-sm" data-ret="' + p.id + '">Return with comment</button></div>' +
        '<form class="mt-3 hidden" data-form="' + p.id + '" autocomplete="off"><textarea class="field w-full" rows="3" maxlength="1000" placeholder="What should change?" aria-label="Comment"></textarea><p class="mt-1 hidden text-xs text-amber-300" data-err>Write what should change.</p><button type="submit" class="btn btn-white btn-sm mt-2">Send</button></form></article>';
    }).join('');
  }
  function byId(id) { return posts.filter(function (p) { return p.id === Number(id); })[0]; }

  list.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-ok],[data-ret]') : null;
    if (!t) return;
    if (t.hasAttribute('data-ok')) { byId(t.getAttribute('data-ok')).state = 'ok'; draw(); }
    else { var f = list.querySelector('[data-form="' + t.getAttribute('data-ret') + '"]'); f.classList.remove('hidden'); f.querySelector('textarea').focus(); }
  });
  list.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, text = f.querySelector('textarea').value.trim();
    if (!text) { f.querySelector('[data-err]').classList.remove('hidden'); return; }   // a return needs a reason
    byId(f.getAttribute('data-form')).state = 'back';
    draw();
  });
  draw();
})();
