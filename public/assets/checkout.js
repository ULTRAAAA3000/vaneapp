/* /checkout — the plan, billing details and payment method (backend: functions/api/billing). ?plan=<id>&interval=month|year, or ?order=<id> on the way back from the bank. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var q = new URLSearchParams(location.search);
  var S = { plan: null, interval: 'month', method: null, asset: 'usdt', cfg: null, order: null, busy: false, poll: null, tick: null };
  var COUNTRIES = 'AL AD AM AT AZ BY BE BA BG HR CY CZ DK EE FI FR GE DE GR HU IS IE IT KZ XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RS SK SI ES SE CH TR UA GB US CA MX BR AR CL CO PE AU NZ JP KR SG HK TW IN ID MY TH VN PH IL AE SA QA EG ZA NG KE MA TN'.split(' ');

  function fmt(c, cur) {
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur || 'USD', minimumFractionDigits: c % 100 === 0 ? 0 : 2 }).format(c / 100); }
    catch (e) { return '$' + (c / 100).toFixed(2); }
  }
  function show(step) {
    ['stepForm', 'stepCrypto', 'stepWait', 'stepDone', 'stepClosed'].forEach(function (id) { $(id).classList.toggle('hidden', id !== step); });
  }
  function fatal(msg) { $('loading').classList.add('hidden'); $('main').classList.add('hidden'); $('fatalText').textContent = msg; $('fatal').classList.remove('hidden'); }
  function err(msg) { var e = $('err'); e.textContent = msg || ''; e.classList.toggle('hidden', !msg); }
  function stop() { if (S.poll) clearInterval(S.poll); if (S.tick) clearInterval(S.tick); S.poll = S.tick = null; }

  // ── the plan side
  function price() {
    var p = S.plan;
    if (S.interval === 'year') return p.interval === 'year' ? p.priceCents : p.yearlyPriceCents;
    return p.priceCents;
  }
  function renderPlan() {
    var p = S.plan;
    $('planName').textContent = p.name;
    $('planTagline').textContent = (p.tagline || '').replace('{price}', fmt(p.priceCents, p.currency));
    var badge = p.earlyBirdPercent ? 'Early Bird −' + p.earlyBirdPercent + '%' : p.badge || '';   // a Beta tester's lifetime price
    $('planBadge').textContent = badge; $('planBadge').classList.toggle('hidden', !badge);
    $('planFeatures').innerHTML = (p.features || []).map(function (f) { return '<li class="flex gap-3"><span class="text-emerald-400">✓</span><span></span></li>'; }).join('');
    Array.prototype.forEach.call($('planFeatures').children, function (li, i) { li.lastChild.textContent = p.features[i]; });
    var yearly = p.interval !== 'year' && p.yearlyPriceCents;
    $('intervalBox').classList.toggle('hidden', !yearly);
    if (yearly) {
      var save = p.priceCents * 12 - p.yearlyPriceCents;
      $('saveNote').textContent = save > 0 ? 'Save ' + fmt(save, p.currency) + ' a year' : '';
    }
    $('iMonth').setAttribute('aria-pressed', String(S.interval === 'month'));
    $('iYear').setAttribute('aria-pressed', String(S.interval === 'year'));
    $('total').textContent = fmt(price(), p.currency);
    paintMethod();
  }
  // The terms of this purchase, in plain words, before anything is paid: what is bought, for how long, that it does not renew, how to stop, refunds.
  function renderTerms(yr) {
    if (S.plan.id === 'balance') {
      var top = [
        'One payment of ' + fmt(price(), S.plan.currency) + ' that adds the same amount to your Vane balance.',
        'The balance pays only for extra use beyond your plan\u2019s quota (extra posts, extra AI credits, extra Studio AI), and only when you switch paying for extra use on. Nothing else is charged to it.',
        'No automatic charges: this is a one-off payment. There is no card on file and no subscription to cancel.',
        'Money added to your balance is not refunded once it has been used. Where the law gives you a right to a refund, it applies. Details: Terms, \u201cCancelling and refunds\u201d.'
      ];
      $('purchaseTerms').innerHTML = top.map(function () { return '<li class="flex gap-2.5"><span class="mt-[0.4rem] h-1 w-1 shrink-0 rounded-full bg-white/40" aria-hidden="true"></span><span></span></li>'; }).join('');
      Array.prototype.forEach.call($('purchaseTerms').children, function (li, i) { li.lastChild.textContent = top[i]; });
      return;
    }
    var end = new Date(); if (yr) end.setFullYear(end.getFullYear() + 1); else end.setMonth(end.getMonth() + 1);
    var until = end.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
    var renews = S.method === 'paypal';
    var items = renews ? [
      'A subscription to ' + S.plan.name + ': ' + fmt(price(), S.plan.currency) + ' today and again every ' + (yr ? 'year' : 'month') + ', charged by PayPal, until you cancel. The first period runs about until ' + until + '.',
      'You can cancel at any time in your PayPal account (Settings, Payments, Manage automatic payments). Cancelling stops the next charge; you keep access until the end of the period you paid for.',
      'If a renewal payment fails, PayPal tries again; if it cannot be collected, your account returns to the Free plan when the paid period ends. Your data stays.',
      'Paid periods are not refunded for the part you have used, except where the law gives you a right to a refund. Details: Terms, “Cancelling and refunds”.'
    ] : [
      'One payment of ' + fmt(price(), S.plan.currency) + ' for one ' + (yr ? 'year' : 'month') + ' of ' + S.plan.name + '. Access runs for the full period, about until ' + until + ' if you pay today (a period you still have left is added to).',
      'No automatic renewal: we never charge you again by ourselves. To continue, pay again before the period ends; after it ends your account returns to the Free plan.',
      'Nothing to cancel: there is no subscription to stop. Your data stays; features and limits above the Free plan switch off when the period ends.',
      'Paid periods are not refunded for the part you have used, except where the law gives you a right to a refund. Details: Terms, “Cancelling and refunds”.'
    ];
    $('purchaseTerms').innerHTML = items.map(function () { return '<li class="flex gap-2.5"><span class="mt-[0.4rem] h-1 w-1 shrink-0 rounded-full bg-white/40" aria-hidden="true"></span><span></span></li>'; }).join('');
    Array.prototype.forEach.call($('purchaseTerms').children, function (li, i) { li.lastChild.textContent = items[i]; });
  }
  // EU, EEA, UK and Switzerland: the 14-day withdrawal right applies, so the buyer must ask for an immediate start
  var WITHDRAWAL = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH'.split(' ');
  function needsWaiver() { return WITHDRAWAL.indexOf($('fCountry').value) !== -1; }
  function syncConsent() {
    var w = needsWaiver();
    $('waiverRow').classList.toggle('hidden', !w); $('waiverRow').classList.toggle('flex', w);
    updatePay();
  }
  function consented() { return $('fAccept').checked && (!needsWaiver() || $('fWaiver').checked); }
  function updatePay() {
    var label = !S.method ? 'Choose a payment method' : S.method === 'crypto' ? 'Continue to crypto payment · ' + fmt(price(), S.plan.currency) : S.method === 'paypal' ? 'Subscribe with PayPal · ' + fmt(price(), S.plan.currency) : 'Pay ' + fmt(price(), S.plan.currency) + ' by card';
    $('payLabel').textContent = S.busy ? 'Please wait…' : label;
    $('pay').disabled = S.busy || !S.method || !consented();
  }

  // ── methods
  function renderMethods() {
    var m = S.cfg.methods;
    S.card = m.csas ? 'csas' : m.csob ? 'csob' : 'monobank';
    [['mCard', !!(m.csas || m.csob || m.monobank)], ['mCrypto', !!m.crypto], ['mPaypal', !!m.paypal]].forEach(function (x) {
      $(x[0]).classList.toggle('hidden', !x[1]);
    });
    if (!S.method || !(S.method === 'crypto' ? m.crypto : S.method === 'paypal' ? m.paypal : m[S.method])) S.method = m.csas ? 'csas' : m.csob ? 'csob' : m.monobank ? 'monobank' : m.crypto ? 'crypto' : m.paypal && !(S.plan && S.plan.id === 'balance') ? 'paypal' : null;
    paintMethod();
  }
  function paintMethod() {
    var topUp = !!S.plan && S.plan.id === 'balance';
    // PayPal here is a subscription that renews by itself; a top-up is a single payment, so it is never offered for one.
    if (topUp && S.method === 'paypal') S.method = S.card || (S.cfg && S.cfg.methods && S.cfg.methods.crypto ? 'crypto' : null);
    if (S.cfg && S.cfg.methods) $('mPaypal').classList.toggle('hidden', !S.cfg.methods.paypal || topUp);
    $('mPaypal').setAttribute('aria-checked', String(S.method === 'paypal'));
    $('mCard').setAttribute('aria-checked', String(S.method === 'monobank' || S.method === 'csob' || S.method === 'csas'));
    $('mCrypto').setAttribute('aria-checked', String(S.method === 'crypto'));
    $('assetBox').classList.toggle('hidden', S.method !== 'crypto');
    var renews = S.method === 'paypal';
    $('acceptTerms').textContent = topUp ? 'one payment that is added to my balance, no automatic charges.' : renews ? 'a subscription that renews automatically every ' + (S.interval === 'year' || (S.plan && S.plan.interval === 'year') ? 'year' : 'month') + ' until I cancel it.' : 'one payment for one period, no automatic renewal.';
    $('payNote').textContent = topUp ? 'We never see or store your card details. A top-up is a one-off payment: nothing renews and no card is kept.' : renews ? 'You pay on PayPal\'s own page; we never see your card or PayPal login. You can cancel any time in your PayPal account.' : 'We never see or store your card details. Plans are paid one period at a time and are not renewed automatically: pay again when the period ends.';
    if (S.plan) { renderTerms(S.interval === 'year' || S.plan.interval === 'year'); $('totalNote').textContent = topUp ? 'One-off payment, added to your balance. Nothing renews.' : (S.interval === 'year' || S.plan.interval === 'year' ? 'Every year' : 'Every month') + (renews ? ' for ' : ', one period of ') + S.plan.name + (renews ? ', until you cancel.' : '. No automatic renewal.'); }
    Array.prototype.forEach.call(document.querySelectorAll('[data-asset]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-asset') === S.asset)); });
    updatePay();
  }

  ['fAccept', 'fWaiver', 'fCountry'].forEach(function (id) { $(id).addEventListener('change', syncConsent); });

  // ── submit
  $('form').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (S.busy || !S.method) return;
    err('');
    var name = $('fName').value.trim(), email = $('fEmail').value.trim(), country = $('fCountry').value;
    if (name.length < 2) return err('Enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err('Enter a valid email for the receipt.');
    if (!country) return err('Choose your country.');
    if (!$('fAccept').checked) return err('Please agree to the Terms and the purchase terms to continue.');
    if (needsWaiver() && !$('fWaiver').checked) return err('Please confirm that you want the plan to start immediately.');
    S.busy = true; updatePay(); $('paySpin').classList.remove('hidden');
    var r = await Vane.api('POST', '/api/billing/checkout', {
      planId: S.plan.id, amountUsd: S.plan.id === 'balance' ? S.plan.priceCents / 100 : undefined, interval: S.interval, method: S.method, asset: S.asset, accept: true, waiver: needsWaiver() ? true : undefined,
      billing: { name: name, email: email, country: country, company: $('fCompany').value.trim(), vatId: $('fVat').value.trim() },
    }, { noRedirect: true });
    S.busy = false; $('paySpin').classList.add('hidden'); updatePay();
    if (r.status === 401) return Vane.go('/login?next=' + encodeURIComponent('/checkout' + location.search));
    if (!r.ok) return err(r.error);
    S.order = r.data.order;
    if ((S.order.method === 'csob' || S.order.method === 'csas' || S.order.method === 'monobank' || S.order.method === 'paypal') && S.order.payUrl) { Vane.go(S.order.payUrl); return; }
    showCrypto();
  });

  // ── crypto panel
  function showCrypto() {
    var c = S.order.crypto;
    if (!c) return err('The crypto details are not available. Please try again.');
    $('cAssetTitle').textContent = c.assetLabel;
    $('cAmount').textContent = c.amount + ' ' + c.assetLabel;
    $('cAddress').textContent = c.address;
    $('cOpen').setAttribute('href', c.solanaPayUrl);
    var box = $('qr'); box.innerHTML = '';
    if (window.QRCode) { try { new QRCode(box, { text: c.solanaPayUrl, width: 144, height: 144, correctLevel: QRCode.CorrectLevel.M }); } catch (x) { box.textContent = 'QR'; } }
    show('stepCrypto');
    startWatching();
    history.replaceState(null, '', '/checkout?order=' + S.order.id);
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]');
    if (!b) return;
    var text = $(b.getAttribute('data-copy')).textContent.replace(/\s[A-Z]+$/, '');
    var done = function () { var t = b.textContent; b.textContent = 'Copied'; setTimeout(function () { b.textContent = t; }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {});
  });

  // ── watching an order
  function startWatching() {
    stop();
    var left = function () { return Math.max(0, S.order.expiresAt - Math.floor(Date.now() / 1000)); };
    var paintTimer = function () { var s = left(); $('cTimer').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
    paintTimer(); S.tick = setInterval(paintTimer, 1000);
    S.poll = setInterval(refresh, 5000);
    refresh();
  }
  async function refresh() {
    if (!S.order) return;
    var r = await Vane.api('GET', '/api/billing/order?id=' + encodeURIComponent(S.order.id), undefined, { noRedirect: true });
    if (!r.ok) return;
    S.order = r.data.order;
    var st = S.order.status;
    if (st === 'paid') return done();
    if (st === 'failed') { stop(); return closed('The payment did not go through', 'Nothing was charged. You can try again, or choose another way to pay.'); }
    if (st === 'canceled') { stop(); return closed('This order was canceled', 'You can start a new one.'); }
    if (st === 'expired' && (S.order.method === 'monobank' || S.order.method === 'csob' || S.order.method === 'csas')) { stop(); return closed('The payment window closed', 'No money was taken. Start again to get a new payment page.'); }
    if (st === 'expired' && S.order.method === 'paypal' && S.order.expiresAt + 3600 < Math.floor(Date.now() / 1000)) { stop(); return closed('This subscription was not completed', 'Nothing was charged. Start again to subscribe.'); }
    if (st === 'expired') $('cStatus').textContent = 'Time is up, still watching';
  }
  function done() {
    stop();
    var id = S.order.planId;
    var topUp = id === 'balance';
    $('doneText').textContent = topUp ? fmt(S.order.amountCents, S.order.currency) + ' was added to your balance.' : S.order.planName + ' is now active on your account.' + (S.order.method === 'paypal' ? ' It renews automatically until you cancel it in your PayPal account.' : '');
    var studio = id === 'video', stats = id === 'analytics';
    $('doneLink').setAttribute('href', Vane.productUrl(stats ? 'analytics' : studio ? 'studio' : 'post'));
    $('doneLink').textContent = topUp ? 'Back to Vane Post' : stats ? 'Open Vane Analytics' : studio ? 'Open Vane Studio' : 'Open Vane Post';
    show('stepDone');
    history.replaceState(null, '', '/checkout?order=' + S.order.id);
  }
  function closed(title, text) { $('closedTitle').textContent = title; $('closedText').textContent = text; show('stepClosed'); }
  $('again').addEventListener('click', function () { S.order = null; history.replaceState(null, '', '/checkout?plan=' + encodeURIComponent(S.plan.id) + (S.plan.id === 'balance' ? '&amount=' + S.plan.priceCents / 100 : '')); show('stepForm'); });

  // ── events
  $('iMonth').addEventListener('click', function () { S.interval = 'month'; renderPlan(); });
  $('iYear').addEventListener('click', function () { S.interval = 'year'; renderPlan(); });
  $('mPaypal').addEventListener('click', function () { S.method = 'paypal'; paintMethod(); });
  $('mCard').addEventListener('click', function () { if (!this.disabled) { S.method = S.card; paintMethod(); } });
  $('mCrypto').addEventListener('click', function () { if (!this.disabled) { S.method = 'crypto'; paintMethod(); } });
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-asset]'); if (b) { S.asset = b.getAttribute('data-asset'); paintMethod(); } });

  // ── start
  (async function init() {
    var me = await Vane.api('GET', '/api/auth/me', undefined, { noRedirect: true });
    if (!me.ok) return Vane.go('/login?next=' + encodeURIComponent('/checkout' + location.search));
    var names = typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
    $('fCountry').innerHTML = '<option value="">Choose…</option>' + COUNTRIES.map(function (c) { var n = names ? names.of(c) : c; return [c, n]; })
      .sort(function (a, b) { return a[1].localeCompare(b[1]); }).map(function (x) { return '<option value="' + x[0] + '">' + x[1].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</option>'; }).join('');
    if (me.data && me.data.user && me.data.user.email) $('fEmail').value = me.data.user.email;
    if (me.data && me.data.user && me.data.user.name) $('fName').value = me.data.user.name;

    var cfg = await Vane.api('GET', '/api/billing/config');
    S.cfg = cfg.ok ? cfg.data : { methods: { csob: false, csas: false, paypal: false, monobank: false, crypto: false } };
    if (S.cfg.preview) {
      var bar = document.createElement('div');
      bar.className = 'mb-5 rounded-xl border border-amber-300/25 bg-amber-400/10 px-4 py-3 text-sm text-amber-200';
      bar.textContent = 'Preview mode: only you can see this page. Pay shows an error because payment is not connected yet.';
      $('main').insertBefore(bar, $('main').firstChild);
    }

    var orderId = q.get('order');
    if (orderId) {
      var o = await Vane.api('GET', '/api/billing/order?id=' + encodeURIComponent(orderId), undefined, { noRedirect: true });
      if (!o.ok) return fatal('We could not find this order.');
      S.order = o.data.order;
      var pr = await Vane.api('GET', '/api/billing/plan?id=' + encodeURIComponent(S.order.planId) + (S.order.planId === 'balance' ? '&amount=' + S.order.amountCents / 100 : ''));
      if (pr.ok) { S.plan = pr.data.plan; S.interval = S.order.interval; }
      $('loading').classList.add('hidden'); $('main').classList.remove('hidden');
      if (S.plan) { renderPlan(); renderMethods(); }
      if (S.order.status === 'paid') return done();
      if (S.order.method === 'crypto' && S.order.crypto) return showCrypto();
      if (S.order.status === 'pending' || S.order.status === 'expired' && (S.order.method === 'paypal' || S.order.method === 'csob' || S.order.method === 'csas')) { $('waitTitle').textContent = S.order.method === 'paypal' ? 'Waiting for PayPal' : 'Waiting for the bank'; show('stepWait'); if (S.order.payUrl) { $('wRetry').setAttribute('href', S.order.payUrl); $('wRetry').classList.remove('hidden'); } startWatching(); return; }
      return closed('This order is closed', 'Start a new one to buy the plan.');
    }

    var id = q.get('plan');
    if (!id && S.cfg.preview) {
      var list = await Vane.api('GET', '/api/plans');
      var first = list.ok && list.data.plans.filter(function (p) { return p.kind === 'plan' && p.priceCents > 0; })[0];
      id = first ? first.id : 'pro';
      history.replaceState(null, '', '/checkout?plan=' + encodeURIComponent(id));
    }
    if (!id) return Vane.go('/pricing');
    var r = await Vane.api('GET', '/api/billing/plan?id=' + encodeURIComponent(id) + (id === 'balance' ? '&amount=' + encodeURIComponent(q.get('amount') || '') : ''));
    if (!r.ok) return fatal(r.error || 'This plan does not exist.');
    S.plan = r.data.plan;
    if (r.data.beta) return fatal('Public in Beta. Payments are not open yet.');   // admin → Beta
    var anyMethod = S.cfg.methods.csob || S.cfg.methods.csas || S.cfg.methods.paypal || S.cfg.methods.monobank || S.cfg.methods.crypto;
    if (!anyMethod) return fatal('Online payment is not open yet. Please check back soon.');
    if (!S.plan.buyable) return fatal('This plan is not on sale yet.');
    if (q.get('interval') === 'year' && (S.plan.yearlyPriceCents || S.plan.interval === 'year')) S.interval = 'year';
    $('loading').classList.add('hidden'); $('main').classList.remove('hidden');
    renderPlan(); renderMethods(); show('stepForm');
  })();
})();
