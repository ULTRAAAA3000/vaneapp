/* /login — sign in + create account */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  var form = $('form'), email = $('email'), password = $('password'), nameInput = $('name');
  var birth = $('birth');
  var errBox = $('err'), submit = $('submit'), spin = $('spin'), label = $('submitLabel');
  // The address as the page was opened. Read FIRST: setMode() below rewrites the URL (syncUrl) and would wipe ?error=... before it is read.
  var PARAMS = new URLSearchParams(location.search);
  var mode = 'login';
  var product = 'post';   // 'post' | 'studio': where the visitor is signing in to
  var isGuest = false;    // the visitor is already a guest (they are here to make a real account)

  // Already signed in? Skip the form.
  Vane.api('GET', '/api/auth/me', undefined, { noRedirect: true }).then(function (r) {
    // a guest who asks for the sign-up form stays on it: they are making the account that keeps what they made
    if (r.ok && r.data.guest) { isGuest = true; $('guestBtn').classList.add('hidden'); }
    if (r.ok && !(r.data.guest && new URLSearchParams(location.search).get('mode') === 'register')) Vane.go(Vane.home());
  });

  // ── which product: Vane Post or Vane Studio (one account, two dashboards)
  // On post. / studio. the host already decides, and the switch takes you to the other host's sign-in page.
  // On the main site (and in local dev) the choice rides in ?product=, which Vane.home() reads after signing in.
  var OWN_HOST = /^(post|studio)\.vaneapp\.dev$/i;
  function readProduct() {
    var h = /^(post|studio)\./i.exec(location.hostname);
    if (h && OWN_HOST.test(location.hostname)) return h[1].toLowerCase();
    return new URLSearchParams(location.search).get('product') === 'studio' ? 'studio' : 'post';
  }
  function syncUrl() {
    var q = [];
    if (mode === 'register') q.push('mode=register');
    if (!OWN_HOST.test(location.hostname) && product === 'studio') q.push('product=studio');
    var next = q.length ? '?' + q.join('&') : '';
    var keep = new URLSearchParams(location.search).get('next');       // dev only: where to return after signing in
    if (keep && !OWN_HOST.test(location.hostname)) next += (next ? '&' : '?') + 'next=' + encodeURIComponent(keep);
    history.replaceState(null, '', location.pathname + next);
  }
  function paintProduct() {
    [['post', 'prodPost'], ['studio', 'prodStudio']].forEach(function (p) {
      var on = product === p[0];
      $(p[1]).setAttribute('aria-pressed', String(on));
      $(p[1]).style.background = on ? '#fff' : 'transparent';
      $(p[1]).style.color = on ? '#010101' : 'rgba(255,255,255,.75)';
      $(p[1]).lastElementChild.style.color = on ? 'rgba(1,1,1,.55)' : '';
    });
  }
  function setProduct(next) {
    if (next === product) return;
    if (OWN_HOST.test(location.hostname)) {
      location.assign('https://' + next + '.vaneapp.dev/login' + (mode === 'register' ? '?mode=register' : ''));
      return;
    }
    product = next;
    paintProduct();
    setMode(mode);
  }
  product = readProduct();
  $('prodPost').addEventListener('click', function () { setProduct('post'); });
  $('prodStudio').addEventListener('click', function () { setProduct('studio'); });

  // ── mode switching
  // "Forgot password?" is shown on the Sign in tab, and only when the server can send email (otherwise /reset could not work).
  var emailOn = false;
  function syncForgot() {
    var link = $('forgotLink');
    if (link) link.classList.toggle('hidden', !(emailOn && mode === 'login'));
  }
  $('forgotLink').addEventListener('click', function (e) {
    var typed = ($('email').value || '').trim();
    if (typed) { e.preventDefault(); location.assign('/reset?email=' + encodeURIComponent(typed)); }   // carry the address over
  });
  // Beta mode (admin → Beta): the sign-up form says what a new account gets. Nothing is shown unless the server reports an offer.
  var betaOffer = null;
  function paintBetaOffer(o) {
    betaOffer = o && (o.days || o.percent) ? o : null;
    if (!betaOffer) { $('betaPromo').hidden = true; return; }
    $('betaPromoTitle').textContent = betaOffer.days && betaOffer.percent ? 'Join the Beta: ' + betaOffer.days + ' days free and a lifetime Early Bird discount.'
      : betaOffer.days ? 'Join the Beta: ' + betaOffer.days + ' days of everything, free.' : 'Join the Beta and lock in a lifetime Early Bird discount.';
    $('betaPromoText').textContent = (betaOffer.days ? 'Create your account now and get the full Pro experience free for ' + betaOffer.days + ' days. ' : '') +
      (betaOffer.percent ? 'Beta testers keep ' + betaOffer.percent + '% off every plan for as long as they stay, once payments open. This offer is only for accounts created during the Beta.' : '');
    $('betaPromo').hidden = mode !== 'register';
  }
  function setMode(next) {
    mode = next;
    var reg = mode === 'register';
    $('seg').style.transform = reg ? 'translateX(100%)' : 'translateX(0)';
    $('tabLogin').setAttribute('aria-selected', String(!reg));
    $('tabRegister').setAttribute('aria-selected', String(reg));
    $('tabLogin').style.color = reg ? 'rgba(255,255,255,.65)' : '#010101';
    $('tabRegister').style.color = reg ? '#010101' : 'rgba(255,255,255,.65)';
    var studio = product === 'studio';
    $('title').textContent = reg ? 'Create your account' : 'Welcome back';
    $('sub').textContent = reg
      ? (studio ? 'One account for Vane Post and Vane Studio. You will land in Studio.' : 'Connect a channel and schedule your first post in a minute.')
      : (studio ? 'Sign in to your video library.' : 'Sign in to schedule your next post.');
    $('betaPromo').hidden = !(reg && betaOffer);   // Beta mode is on: only the sign-up form carries the offer
    $('nameRow').classList.toggle('hidden', !reg);
    $('meter').classList.toggle('hidden', !reg);
    $('birthRow').classList.toggle('hidden', !reg);
    $('guestBtn').classList.toggle('hidden', studio || isGuest);   // guest mode is for trying Vane Post, not signing in to Studio; a guest is already one
    password.setAttribute('autocomplete', reg ? 'new-password' : 'current-password');
    label.textContent = reg ? 'Create account' : 'Sign in';
    syncForgot();
    hideError();
    syncUrl();
  }
  $('tabLogin').addEventListener('click', function () { setMode('login'); });
  $('tabRegister').addEventListener('click', function () { setMode('register'); });
  fetch('/api/plans').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { if (d && d.ok) paintBetaOffer(d.betaOffer); }).catch(function () {});
  paintProduct();
  setMode(new URLSearchParams(location.search).get('mode') === 'register' ? 'register' : 'login');

  // ── show / hide password
  $('togglePw').addEventListener('click', function () {
    var show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });

  // ── strength meter (register only)
  var COLORS = ['#f87171', '#fb923c', '#fbbf24', '#34d399'];
  var WORDS = ['Too short', 'Weak', 'Okay', 'Good', 'Strong'];
  function strength(pw) {
    if (pw.length < 8) return pw.length ? 0 : -1;
    var s = 1;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
    return Math.min(s, 4);
  }
  password.addEventListener('input', function () {
    if (mode !== 'register') return;
    var s = strength(password.value);
    var bars = $('meter').querySelectorAll('span');
    for (var i = 0; i < bars.length; i++) bars[i].style.background = i < s ? COLORS[Math.max(0, s - 1)] : '';
    $('meterText').textContent = s < 0 ? 'At least 8 characters.' : WORDS[s];
  });

  // ── Sign in with GitHub / Google: the buttons are links to the main site (the providers know one fixed return address)
  var OAUTH_ERRORS = {
    cancelled: 'Sign-in was cancelled.', expired: 'The sign-in took too long or was opened in another browser. Please try again.',
    failed: 'Could not sign in with that account. Make sure it has a verified email address and try again.',
    closed: 'Sign-ups are closed right now.', disabled: 'This account has been disabled.', busy: 'Too many attempts. Try again in a few minutes.',
    age: 'This account is new, so we need your date of birth first. Enter it below, then choose GitHub or Google again.',
    minor: 'Vane is for people 16 and older, so we can\u2019t create an account for you.'
  };
  function oauthHref(p) {
    var base = /^(www\.)?vaneapp\.dev$|^(post|studio)\.vaneapp\.dev$/i.test(location.hostname) ? 'https://vaneapp.dev' : '';
    // intent: the tab the person is on. On "Sign in" an address without an account must not silently start a sign-up.
    var q = ['product=' + product, 'intent=' + (mode === 'register' ? 'register' : 'login')], next = new URLSearchParams(location.search).get('next');
    if (/^\/checkout(\?[A-Za-z0-9=&%._-]*)?$/.test(next || '')) q.push('next=' + encodeURIComponent(next));
    return base + '/api/auth/oauth/' + p + '/start?' + q.join('&');
  }
  var oauthOn = null;
  function showOauth(o) {
    oauthOn = o || oauthOn;
    if (!oauthOn) return;
    var any = false;
    ['github', 'google'].forEach(function (p) {
      var a = $('oauth' + p.charAt(0).toUpperCase() + p.slice(1));
      if (!oauthOn[p]) return;
      any = true; a.classList.remove('hidden'); a.href = oauthHref(p);
    });
    $('oauthBox').classList.toggle('hidden', !any);
  }
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('#oauthBox a')) showOauth(); }, true);
  // A new account made with GitHub / Google needs the date of birth first: the server checks it and lets this browser through for 30 minutes.
  $('oauthBox').addEventListener('click', async function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a || mode !== 'register') return;
    e.preventDefault();
    hideError();
    if (!birth.value) return showError('Enter your date of birth.', birth);
    var r = await Vane.api('POST', '/api/auth/age', { birthDate: birth.value }, { noRedirect: true });
    if (!r.ok) return showError(r.error, r.status === 400 ? birth : null);
    location.assign(a.href);
  });   // the product switch may have changed since the buttons were drawn
  var oauthError = PARAMS.get('error');
  var oauthVia = PARAMS.get('via') === 'github' ? 'GitHub' : 'Google';
  if (oauthError === 'age' || oauthError === 'noaccount') setMode('register');
  if (oauthError === 'noaccount') {
    // Said plainly, and the Create account tab is already open with the date of birth waiting.
    errBox.textContent = 'There is no Vane account for that ' + oauthVia + ' address yet. Create one here: enter your date of birth, then choose ' + oauthVia + ' again.';
    errBox.classList.remove('hidden');
    birth.focus();
  } else if (oauthError && OAUTH_ERRORS[oauthError]) { errBox.textContent = OAUTH_ERRORS[oauthError]; errBox.classList.remove('hidden'); }

  // ── Turnstile (bot protection): active only when the server reports a site key
  var ts = { key: null, id: null, token: '' };
  function tsReset() {                       // a token works once, so fetch a fresh one after every attempt
    ts.token = '';
    if (ts.id !== null && window.turnstile) window.turnstile.reset(ts.id);
  }
  Vane.api('GET', '/api/auth/config', undefined, { noRedirect: true }).then(function (r) {
    if (!r.ok) { console.warn('[vane] could not read /api/auth/config:', r.error); return; }
    showOauth(r.data.oauth);
    emailOn = !!(r.data.email && r.data.email.enabled);
    syncForgot();
    if (!r.data.turnstileSiteKey) {
      // The check is OFF. Say why in the console (the page itself stays clean for real visitors).
      var st = r.data.turnstile || {};
      if (st.siteKeySet !== st.secretKeySet) {
        console.warn('[vane] Turnstile is half-configured: ' + (st.siteKeySet ? 'TURNSTILE_SECRET_KEY' : 'TURNSTILE_SITE_KEY') + ' is not visible to the server, so the human check is OFF. See README → Bot protection.');
      } else {
        console.info('[vane] Turnstile is not configured on the server (no TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY), so there is no human check.');
      }
      return;
    }
    ts.key = r.data.turnstileSiteKey;
    $('tsBox').classList.remove('hidden');
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = function () {
      try {
        ts.id = window.turnstile.render('#tsBox', {
          sitekey: ts.key, theme: 'dark', size: 'flexible',
          callback: function (t) { ts.token = t; hideError(); },
          'expired-callback': function () { ts.token = ''; },
          'error-callback': function (code) {
            ts.token = '';
            console.warn('[vane] Turnstile error', code);
            // 110xxx = the widget itself is misconfigured (bad site key / hostname not allowed): tell the user.
            if (/^110/.test(String(code))) showError('The human check is misconfigured (error ' + code + '). Please contact support.');
          }
        });
      } catch (e) {
        console.error('[vane] Turnstile render failed:', e);
        showError('Could not start the human check. Reload the page and try again.');
      }
    };
    s.onerror = function () { showError('Could not load the human check. Turn off ad-blockers for this page and reload.'); };
    document.head.appendChild(s);
  });

  // ── a banned account: a window in the middle of the screen with the term and the reason (functions/api/lib/bans.ts)
  function showBan(ban) {
    var forever = ban.until === null;
    var left = forever ? 0 : Math.max(1, Math.ceil((ban.until - Date.now() / 1000) / 86400));
    var until = forever ? '' : new Date(ban.until * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    var dlg = document.createElement('dialog');
    dlg.setAttribute('role', 'alertdialog');
    dlg.setAttribute('aria-labelledby', 'banTitle');
    dlg.style.cssText = 'width:min(26rem,calc(100vw - 2rem));padding:1.75rem;border:1px solid rgba(248,113,113,.35);border-radius:24px;background:#101216;color:#fff';
    dlg.innerHTML = '<h2 id="banTitle" class="text-xl font-semibold tracking-tight">' + (forever ? 'Your account is permanently banned' : 'Your account is temporarily blocked') + '</h2>' +
      '<p class="mt-3 text-sm leading-relaxed text-white/70">We\u2019re sorry, but we had to ' + (forever ? 'ban your account permanently.' : 'block your account for a while.') + '</p>' +
      (forever ? '' : '<p class="mt-3 text-sm text-white/85">Blocked until <b>' + Vane.esc(until) + '</b> (' + left + (left === 1 ? ' day' : ' days') + ' left).</p>') +
      '<p class="mt-3 whitespace-pre-wrap break-words rounded-xl border border-red-400/25 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300">Reason: ' + Vane.esc(ban.reason) + '</p>' +
      '<button type="button" class="btn btn-white mt-5 w-full">OK</button>';
    document.body.appendChild(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.querySelector('button').addEventListener('click', function () { dlg.close(); });
    dlg.showModal();
  }
  if (PARAMS.get('error') === 'banned') Vane.api('GET', '/api/auth/ban', undefined, { noRedirect: true }).then(function (r) { if (r.ok && r.data && r.data.ban) showBan(r.data.ban); });

  // ── errors
  function showError(msg, field) {
    errBox.textContent = msg;
    errBox.classList.remove('hidden');
    form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
    [email, password].forEach(function (f) { f.removeAttribute('aria-invalid'); });
    if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
  }
  function hideError() { errBox.classList.add('hidden'); errBox.textContent = ''; [email, password].forEach(function (f) { f.removeAttribute('aria-invalid'); }); }
  [email, password].forEach(function (f) { f.addEventListener('input', hideError); });

  function setLoading(on) {
    submit.disabled = on;
    spin.classList.toggle('hidden', !on);
    label.textContent = on ? (mode === 'register' ? 'Creating account…' : 'Signing in…') : (mode === 'register' ? 'Create account' : 'Sign in');
  }

  // ── submit
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    hideError();
    var em = email.value.trim(), pw = password.value;
    if (!EMAIL_RE.test(em)) return showError('Enter a valid email address.', email);
    if (!pw) return showError('Enter your password.', password);
    if (mode === 'register' && pw.length < 8) return showError('Password must be at least 8 characters.', password);
    if (mode === 'register' && !birth.value) return showError('Enter your date of birth.', birth);
    if (ts.key && !ts.token) return showError('Please complete the human check.');

    setLoading(true);
    var body = { email: em, password: pw };
    if (ts.key) body.turnstileToken = ts.token;
    if (mode === 'register' && window.VaneTrack) body.visitorId = window.VaneTrack.vid;
    if (mode === 'register') {
      body.name = nameInput.value.trim();
      body.birthDate = birth.value;
      try { body.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (err) { /* server falls back to UTC */ }
    }
    var r = await Vane.api('POST', mode === 'register' ? '/api/auth/register' : '/api/auth/login', body, { noRedirect: true });
    // 202 + verify = no session yet: a 6-digit code was emailed (new account, or back after more than 3 days away)
    if (r.ok && r.data && r.data.verify) { setLoading(false); tsReset(); showVerify(r.data.verify); return; }
    if (r.ok) { label.textContent = 'Redirecting…'; Vane.go(Vane.home()); return; }
    setLoading(false);
    tsReset();
    if (r.data && r.data.ban) { hideError(); showBan(r.data.ban); return; }
    showError(r.error, r.status === 409 ? email : (r.status === 401 ? password : (r.status === 400 && /birth/i.test(r.error) ? birth : null)));
  });

  // ── "Continue as a guest": no email, no password, straight into a tiny time-limited account
  var guestBtn = $('guestBtn'), guestBusy = false;
  if (PARAMS.get('guest') === '1') setTimeout(function () { if (!isGuest && !guestBtn.classList.contains('hidden')) guestBtn.click(); }, 400);   // the home page's “Try it as a guest”: one click and you are in
  guestBtn.addEventListener('click', async function () {
    if (guestBusy) return;
    if (ts.key && !ts.token) return showError('Please complete the human check.');
    hideError();
    guestBusy = true;
    var was = guestBtn.textContent;
    guestBtn.textContent = 'Starting…';
    var body = ts.key ? { turnstileToken: ts.token } : {};
    var r = await Vane.api('POST', '/api/auth/guest', body, { noRedirect: true });
    if (r.ok) { guestBtn.textContent = 'Redirecting…'; Vane.go(Vane.home()); return; }
    guestBusy = false;
    guestBtn.textContent = was;
    tsReset();
    showError(r.error);
  });

  // ───────────────────────── step 2: the 6-digit code ─────────────────────────
  var pending = null;        // { email, purpose, resendAt }  (resendAt is on THIS device's clock, built from the server's relative seconds)
  var resendTimer = null;
  var checking = false;
  var vErr = $('vErr'), codeInput = $('code');

  function showVError(msg) {
    vErr.textContent = msg; vErr.classList.remove('hidden');
    var f = $('vForm'); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
  }
  function hideVError() { vErr.classList.add('hidden'); vErr.textContent = ''; }

  function tickResend() {
    var btn = $('vResend');
    var left = Math.max(0, Math.ceil((pending.resendAt - Date.now()) / 1000));
    btn.disabled = left > 0;
    btn.textContent = left > 0 ? 'Resend code in ' + (left > 120 ? Math.ceil(left / 60) + ' min' : left + 's') : 'Resend code';
    if (left <= 0) { clearInterval(resendTimer); resendTimer = null; }
  }
  function startResendTimer(seconds) {
    pending.resendAt = Date.now() + seconds * 1000;
    clearInterval(resendTimer);
    resendTimer = setInterval(tickResend, 1000);
    tickResend();
  }

  function showVerify(ch) {
    pending = { email: ch.email, purpose: ch.purpose, resendAt: 0 };
    $('viewAuth').classList.add('hidden');
    $('viewVerify').classList.remove('hidden');
    $('vSub').textContent = ch.purpose === 'login'
      ? 'You haven’t signed in for a few days, so we need to confirm it’s you. Enter the 6-digit code we sent to'
      : 'Enter the 6-digit code we sent to';
    $('vEmail').textContent = ch.email;
    codeInput.value = '';
    hideVError();
    startResendTimer(ch.resendIn);
    codeInput.focus();
  }

  // Back to the form (the typed email and password are still there). `msg` explains why, when it is not the user's own choice.
  function backToForm(msg) {
    clearInterval(resendTimer); resendTimer = null;
    pending = null; checking = false;
    $('viewVerify').classList.add('hidden');
    $('viewAuth').classList.remove('hidden');
    if (msg) showError(msg); else hideError();
    email.focus();
  }
  $('vBack').addEventListener('click', function () { backToForm(); });

  function setChecking(on) {
    checking = on;
    $('vSubmit').disabled = on;
    $('vSpin').classList.toggle('hidden', !on);
    $('vLabel').textContent = on ? 'Checking…' : 'Verify';
  }

  async function submitCode() {
    if (checking || !pending) return;
    var code = codeInput.value;
    if (code.length !== 6) return showVError('Enter the 6-digit code.');
    setChecking(true);
    var r = await Vane.api('POST', '/api/auth/verify', { email: pending.email, code: code, purpose: pending.purpose }, { noRedirect: true });
    if (r.ok) { $('vLabel').textContent = 'Redirecting…'; Vane.go(Vane.home()); return; }
    setChecking(false);
    if (r.data && r.data.ban) { backToForm(); showBan(r.data.ban); return; }
    if (r.status === 404 || r.status === 409) return backToForm(r.error);   // nothing is waiting any more, or the account already exists
    showVError(r.error);
    if (r.status === 400) { codeInput.value = ''; codeInput.focus(); }
  }

  // digits only (a pasted "123 456" works); the sixth digit sends it
  codeInput.addEventListener('input', function () {
    var digits = codeInput.value.replace(/\D/g, '').slice(0, 6);
    if (digits !== codeInput.value) codeInput.value = digits;
    hideVError();
    if (digits.length === 6) submitCode();
  });
  $('vForm').addEventListener('submit', function (e) { e.preventDefault(); submitCode(); });

  $('vResend').addEventListener('click', async function () {
    if (!pending) return;
    hideVError();
    this.disabled = true;
    var r = await Vane.api('POST', '/api/auth/resend', { email: pending.email, purpose: pending.purpose }, { noRedirect: true });
    if (r.ok && r.data && r.data.verify) {
      startResendTimer(r.data.verify.resendIn);
      codeInput.value = ''; codeInput.focus();
      Vane.toast('ok', 'A new code is on its way.');
      return;
    }
    if (r.status === 404) return backToForm(r.error);
    if (r.status === 429 && r.data && r.data.retryAfter) startResendTimer(r.data.retryAfter); else this.disabled = false;
    showVError(r.error);
  });
})();
