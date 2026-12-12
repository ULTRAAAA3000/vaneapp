(function () {
  'use strict';
  // Rates: what to charge a brand, worked out from your real followers and engagement (no AI, nothing is sent anywhere). Every number can be changed; "Add to my media kit" puts the prices on your public page.
  var esc = CR.esc;
  var NICHE = [['General', 1], ['Tech, business, finance', 1.4], ['Lifestyle, food, travel', 1], ['Gaming, entertainment', 0.8]];
  var CUR = { USD: ['$', 1], EUR: ['€', 0.95], GBP: ['£', 0.79], UAH: ['₴', 42], PLN: ['zł', 4.1], CZK: ['Kč', 23.5] };
  var ITEMS = [['Single post', 1, 'One post on one channel.'], ['Short post or story', 0.5, 'A quick mention.'], ['Thread or long post', 1.6, 'More work, more reach.'],
    ['Video post', 2.5, 'Scripted and edited.'], ['Pack of 4 posts', 3.4, 'About 15% off the single price.'], ['Monthly partnership', 6.4, 'Eight posts in a month, about 20% off.']];
  var S = null;

  // about 1.2% of followers for one post, moved by how many followers react (a fair price for small and mid-size accounts); never below 15
  function perPost(followers, eng, niche) {
    var k = eng === null || eng === undefined || isNaN(eng) ? 1 : eng >= 5 ? 1.4 : eng >= 3 ? 1.25 : eng >= 1.5 ? 1.1 : eng >= 0.7 ? 1 : 0.85;
    return Math.max(15, followers * 0.012) * k * niche;
  }
  function round(v) { var step = v >= 1000 ? 50 : v >= 100 ? 10 : v >= 20 ? 5 : 1; return Math.max(step, Math.round(v / step) * step); }
  function rows() {
    var c = CUR[S.cur], base = perPost(S.followers, S.eng, S.niche) * c[1];   // dollars → the chosen currency
    return ITEMS.map(function (x) { return { label: x[0], price: c[0] + round(base * x[1]).toLocaleString('en-US'), note: x[2], value: round(base * x[1]) }; });
  }
  function table() {
    return '<div class="ws-card"><table class="cr-table w-full text-sm"><tbody>' + rows().map(function (r) {
      return '<tr><td class="py-2"><b>' + esc(r.label) + '</b><small class="block text-white/45">' + esc(r.note) + '</small></td><td class="py-2 text-right text-base font-semibold">' + esc(r.price) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function paint(view) {
    var st = CR.S.stats || {};
    view.innerHTML = '<div class="ws-head"><div><h1 class="ws-h1">Rates</h1><p class="ws-sub">What to ask a brand for, from your own numbers. It is a starting point: change anything and negotiate from there.</p></div></div>' +
      '<div class="ws-grid c2"><section class="ws-card"><h2 class="ws-h2">Your numbers</h2>' +
      '<label class="cr-field"><span>Followers (all channels)</span><input id="rFol" class="field" type="number" min="0" step="100" value="' + S.followers + '" /></label>' +
      '<label class="cr-field"><span>Engagement, % of views that react' + (st.engagement === null || st.engagement === undefined ? ' (no views reported yet, so this is a guess)' : '') + '</span><input id="rEng" class="field" type="number" min="0" max="100" step="0.1" value="' + (S.eng === null ? '' : S.eng) + '" placeholder="2" /></label>' +
      '<label class="cr-field"><span>Topic</span><select id="rNiche" class="field">' + NICHE.map(function (n) { return '<option value="' + n[1] + '"' + (n[1] === S.niche && n[0] === S.nicheName ? ' selected' : '') + '>' + esc(n[0]) + '</option>'; }).join('') + '</select></label>' +
      '<label class="cr-field"><span>Currency</span><select id="rCur" class="field">' + Object.keys(CUR).map(function (k) { return '<option' + (k === S.cur ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select></label>' +
      '<p class="mt-2 text-xs text-white/40">Prices are worked out in dollars and converted at a rough rate; check today\'s rate before you send a quote.</p></section>' +
      '<section id="rOut">' + table() + '</section></div>' +
      '<div class="mt-4 flex flex-wrap gap-2"><button id="rKit" class="btn btn-white" type="button">Add to my media kit</button><button id="rCopy" class="btn btn-ghost" type="button">Copy as text</button></div>';
    var redo = function () {
      S.followers = Math.max(0, +document.getElementById('rFol').value || 0);
      var e = document.getElementById('rEng').value; S.eng = e === '' ? null : Math.max(0, Math.min(100, +e));
      var sel = document.getElementById('rNiche'); S.niche = +sel.value; S.nicheName = sel.options[sel.selectedIndex].text;
      S.cur = document.getElementById('rCur').value;
      document.getElementById('rOut').innerHTML = table();
    };
    ['rFol', 'rEng', 'rNiche', 'rCur'].forEach(function (id) { document.getElementById(id).addEventListener('input', redo); });
    document.getElementById('rCopy').addEventListener('click', function () { CR.copy(rows().map(function (r) { return r.label + ': ' + r.price; }).join('\n')); });
    document.getElementById('rKit').addEventListener('click', function () {
      var btn = this; btn.disabled = true;
      CR.api('GET', '/api/creator/kit').then(function (r) {
        var kit = r.ok && r.data ? r.data.kit : null;
        if (!kit) { btn.disabled = false; return CR.toast('Set up your media kit first, then add the prices.', true); }
        kit.rates = rows().map(function (x) { return { label: x.label, price: x.price, note: x.note }; }).slice(0, 8);
        CR.api('PUT', '/api/creator/kit', kit).then(function (w) {
          btn.disabled = false;
          CR.toast(w.ok ? 'The prices are in your media kit.' : (w.error || 'Could not save.'), !w.ok);
        });
      });
    });
  }
  function render(view) {
    var st = CR.S.stats || {};
    if (!S) S = { followers: st.followers || 0, eng: st.engagement === undefined ? null : st.engagement, niche: 1, nicheName: 'General', cur: 'USD' };
    paint(view);
  }
  CR.register({ id: 'rates', label: 'Rates', icon: 'kit', order: 5, render: render });
})();
