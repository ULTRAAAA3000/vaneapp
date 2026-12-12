(function () {
  'use strict';
  // Earnings: what your brand deals brought in, what is waiting for a payment and which brands pay best. Read from your Deals; mixed currencies are never added together (the most used one is shown).
  var esc = CR.esc;
  var MONTHS = 6;

  function monthKey(t) { var d = new Date(t * 1000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
  function monthLabel(k) { var p = k.split('-'); return new Date(+p[0], +p[1] - 1, 1).toLocaleString(undefined, { month: 'short' }); }
  function compute(deals) {
    var count = {}; deals.forEach(function (d) { count[d.currency] = (count[d.currency] || 0) + 1; });
    var cur = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; })[0] || 'USD';
    var mine = deals.filter(function (d) { return d.currency === cur; });
    var paid = mine.filter(function (d) { return d.stage === 'paid'; }), lost = mine.filter(function (d) { return d.stage === 'lost'; });
    var sum = function (l) { return l.reduce(function (a, d) { return a + (d.valueCents || 0); }, 0); };
    var keys = [], now = new Date();
    for (var i = MONTHS - 1; i >= 0; i--) keys.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1).getTime() / 1000));
    var byMonth = keys.map(function (k) { return { k: k, cents: sum(paid.filter(function (d) { return monthKey(d.updatedAt) === k; })) }; });
    var brands = {}; paid.forEach(function (d) { brands[d.brand] = (brands[d.brand] || 0) + (d.valueCents || 0); });
    var top = Object.keys(brands).map(function (b) { return { brand: b, cents: brands[b] }; }).sort(function (a, b) { return b.cents - a.cents; }).slice(0, 5);
    var late = deals.filter(function (d) { return d.dueAt && d.dueAt * 1000 < Date.now() && ['agreed', 'producing'].indexOf(d.stage) >= 0; }).length;
    return {
      cur: cur, mixed: Object.keys(count).length > 1, paidCents: sum(paid), waitingCents: sum(mine.filter(function (d) { return d.stage === 'published'; })),
      comingCents: sum(mine.filter(function (d) { return ['agreed', 'producing'].indexOf(d.stage) >= 0; })), avgCents: paid.length ? Math.round(sum(paid) / paid.length) : 0,
      won: paid.length, winRate: paid.length + lost.length ? Math.round(paid.length / (paid.length + lost.length) * 100) : null, byMonth: byMonth, top: top, late: late
    };
  }
  function stat(label, text) { return '<div class="ws-card ws-stat"><b>' + esc(text) + '</b><span>' + esc(label) + '</span></div>'; }
  function paint(view, deals) {
    var e = compute(deals), m = function (c) { return CR.money(c, e.cur); };
    if (!deals.length) { view.innerHTML = '<div class="ws-head"><div><h1 class="ws-h1">Earnings</h1></div></div>' + CR.emptyState('deals', 'No deals yet', 'Add your brand deals and mark them Paid: this page then shows what you earned, month by month.', '<a class="btn btn-white btn-sm" href="#/deals">Open Deals</a>'); return; }
    var max = Math.max.apply(null, e.byMonth.map(function (x) { return x.cents; }).concat([1]));
    view.innerHTML = '<div class="ws-head"><div><h1 class="ws-h1">Earnings</h1><p class="ws-sub">From your deals. A deal counts as earned when you move it to Paid.</p></div><a class="btn btn-ghost" href="#/deals">Open Deals</a></div>' +
      '<div class="ws-grid c4 mb-4">' + stat('Paid so far', m(e.paidCents)) + stat('Delivered, waiting for payment', m(e.waitingCents)) + stat('Agreed, to deliver', m(e.comingCents)) + stat('Average paid deal', e.won ? m(e.avgCents) : '–') + '</div>' +
      (e.mixed ? '<p class="mb-3 text-xs text-white/40">Money is added up for deals in ' + esc(e.cur) + ' only; the other currencies are not mixed in.</p>' : '') +
      '<div class="ws-grid c2"><section class="ws-card"><h2 class="ws-h2">Paid, last ' + MONTHS + ' months</h2><div class="cr-bars">' + e.byMonth.map(function (x) {
        return '<div class="cr-barcol" title="' + esc(m(x.cents)) + '"><span class="cr-bar" style="height:' + Math.max(3, Math.round(x.cents / max * 100)) + '%"></span><small>' + esc(monthLabel(x.k)) + '</small></div>';
      }).join('') + '</div></section>' +
      '<section class="ws-card"><h2 class="ws-h2">Brands that paid most</h2>' + (e.top.length ? e.top.map(function (b) { return '<p class="cr-line"><span>' + esc(b.brand) + '</span><b>' + esc(m(b.cents)) + '</b></p>'; }).join('') : '<p class="text-sm text-white/45">No paid deals yet.</p>') +
      (e.winRate === null ? '' : '<p class="mt-3 text-xs text-white/45">' + e.winRate + '% of the deals that were closed ended in a payment.</p>') +
      (e.late ? '<p class="mt-2 text-xs text-amber-300">' + e.late + (e.late === 1 ? ' deal is' : ' deals are') + ' past the due date.</p>' : '') + '</section></div>';
  }
  function render(view) {
    view.innerHTML = '<div class="ws-skel" style="height:300px"></div>';
    CR.api('GET', '/api/creator/deals').then(function (r) {
      if (!r.ok) { view.innerHTML = CR.emptyState('deals', 'Could not load', r.error || 'Please try again.'); return; }
      paint(view, r.data.deals || []);
    });
  }
  CR.register({ id: 'earnings', label: 'Earnings', icon: 'analytics', order: 6, render: render });
})();
