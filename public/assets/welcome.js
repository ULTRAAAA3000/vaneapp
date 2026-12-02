/* The question after sign-up: "What are you interested in?". Up to 3 topics from a fixed list (GET / PUT /api/interests,
   functions/api/lib/interests.ts). The dashboard sends a person here once (until they answer or skip); then they go back to
   where they were. "Skip" is deliberately pale: a skipped answer is still an answer, it just means no topics. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var picked = [], max = 3, busy = false;

  /** Where to go afterwards: the page the dashboard sent the person from (a same-site path only), else the dashboard. */
  function back() {
    var next = new URLSearchParams(location.search).get('next') || '';
    Vane.go(/^\/(?!\/)[A-Za-z0-9\/_\-?=&%.]*$/.test(next) ? next : Vane.home());
  }
  function showError(msg) { var e = $('err'); e.textContent = msg; e.classList.remove('hidden'); }

  function sync() {
    var chips = $('topics').querySelectorAll('button');
    for (var i = 0; i < chips.length; i++) {
      var on = picked.indexOf(chips[i].dataset.id) !== -1;
      chips[i].setAttribute('aria-pressed', String(on));
      chips[i].disabled = !on && picked.length >= max;
      chips[i].classList.toggle('opacity-40', chips[i].disabled);
    }
    $('go').disabled = busy || !picked.length;
    $('count').textContent = picked.length ? picked.length + ' of ' + max + ' chosen.' : 'Choose up to ' + max + ' topics.';
  }

  function send(body) {
    busy = true; sync(); $('err').classList.add('hidden');
    Vane.api('PUT', '/api/interests', body).then(function (r) {
      if (r.ok) { back(); return; }
      busy = false; sync();
      showError(r.error || 'Could not save. Try again.');
    });
  }

  $('topics').addEventListener('click', function (e) {
    var chip = e.target.closest('button');
    if (!chip) return;
    var at = picked.indexOf(chip.dataset.id);
    if (at !== -1) picked.splice(at, 1);
    else if (picked.length < max) picked.push(chip.dataset.id);
    sync();
  });
  $('go').addEventListener('click', function () { if (picked.length) send({ topics: picked }); });
  $('skip').addEventListener('click', function () { send({ skip: true }); });

  Vane.api('GET', '/api/interests').then(function (r) {   // a 401 sends the visitor to the sign-in page
    if (!r.ok) { $('topics').innerHTML = ''; showError(r.error || 'Could not load the topics. Reload the page.'); return; }
    if (r.data.asked) { back(); return; }
    max = r.data.max || max;
    $('topics').innerHTML = r.data.options.map(function (t) {
      return '<button type="button" class="chip" aria-pressed="false" data-id="' + t.id + '">' + t.label.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</button>';
    }).join('');
    sync();
  });
})();
