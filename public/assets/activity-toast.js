/**
 * A live toast when someone likes, comments on or reposts one of your feed posts: slides in from the top-right, styled like a feed
 * post card, and takes you straight to that post on click. Loaded on the Post dashboard and on /profile, next to messages-fab.js.
 *
 * Data: GET /api/activity?filter=all every 25s while the page is in front (the same endpoint the Activity tab in /messages uses).
 * The first time this runs on a browser there is nothing to compare against, so it remembers "now" and waits for what happens next
 * instead of dumping the whole backlog as toasts. After that, anything newer than the last poll that is a like, a comment or a
 * repost becomes a toast (follows and visits have their own place: the Activity tab).
 */
(function () {
  'use strict';
  if (!window.Vane) return;
  var KEY = 'vane_act_toast_seen';
  var KINDS = { like: 1, comment: 1, repost: 1 };
  var LABEL = { like: ' liked your post', comment: ' commented on your post', repost: ' reposted your post' };
  var COLOR = { like: '#f91880', comment: '#1d9bf0', repost: '#00ba7c' };
  var esc = Vane.esc;
  var profileUrl = function (handle) { return Vane.profileUrl ? Vane.profileUrl(handle) : Vane.siteHome().replace(/\/$/, '') + '/@' + encodeURIComponent(handle); };
  var media = function (key) { return key ? '/api/media/' + encodeURIComponent(key) : ''; };
  var hue = function (s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var CSS = '#actToasts{position:fixed;top:max(14px,env(safe-area-inset-top,0px));right:max(14px,env(safe-area-inset-right,0px));z-index:90;display:flex;flex-direction:column;gap:10px;width:340px;max-width:calc(100vw - 28px);pointer-events:none;font-family:Geist,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}'
    + '.act-toast{pointer-events:auto;cursor:pointer;display:flex;gap:.7rem;align-items:flex-start;padding:.8rem .9rem;border:1px solid rgba(255,255,255,.08);border-radius:20px;'
    + 'background:linear-gradient(180deg,rgba(26,30,41,.92),rgba(14,16,23,.9));-webkit-backdrop-filter:blur(18px) saturate(1.4);backdrop-filter:blur(18px) saturate(1.4);'
    + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 18px 40px -16px rgba(0,0,0,.8);color:#e7e9ea;opacity:0;transform:translateX(24px) scale(.97);transition:transform .35s cubic-bezier(.22,1,.36,1),opacity .3s}'
    + '.act-toast.in{opacity:1;transform:translateX(0) scale(1)}'
    + '.act-toast.out{opacity:0;transform:translateX(24px) scale(.97);transition:transform .25s ease,opacity .25s}'
    + '.act-toast:hover{border-color:rgba(255,255,255,.18)}'
    + '.act-av{flex:none;width:40px;height:40px;border-radius:50%;background-size:cover;background-position:center;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.9rem;color:#fff;box-shadow:0 0 0 2px var(--c)}'
    + '.act-body{min-width:0;flex:1}'
    + '.act-head{font-size:.86rem;line-height:1.35;color:#e7e9ea}'
    + '.act-head b{font-weight:700}'
    + '.act-txt{margin-top:.2rem;font-size:.8rem;line-height:1.35;color:#8b98a5;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}'
    + '.act-x{flex:none;width:22px;height:22px;margin:-.2rem -.3rem 0 0;border:0;border-radius:50%;background:transparent;color:#5b6670;cursor:pointer;display:flex;align-items:center;justify-content:center}'
    + '.act-x:hover{color:#e7e9ea;background:rgba(255,255,255,.08)}'
    + '@media(prefers-reduced-motion:reduce){.act-toast{transition:opacity .2s}.act-toast.in,.act-toast.out{transform:none}}';

  function box() {
    var el = document.getElementById('actToasts');
    if (!el) {
      var style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
      el = document.createElement('div'); el.id = 'actToasts'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    return el;
  }

  function avatar(it) {
    if (it.avatarKey) return '<span class="act-av" style="--c:' + COLOR[it.kind] + ';background-image:url(' + esc(media(it.avatarKey)) + ')"></span>';
    var h = hue(it.handle || '');
    return '<span class="act-av" style="--c:' + COLOR[it.kind] + ';background:hsl(' + h + ',55%,42%)">' + esc((it.name || it.handle || '·').charAt(0).toUpperCase()) + '</span>';
  }

  function show(it) {
    var el = document.createElement('div');
    el.className = 'act-toast';
    var quote = it.text ? '<div class="act-txt">“' + esc(it.text) + '”</div>' : '';
    el.innerHTML = avatar(it)
      + '<div class="act-body"><div class="act-head"><b>' + esc(it.name || it.handle) + '</b>' + LABEL[it.kind] + '</div>' + quote + '</div>'
      + '<button type="button" class="act-x" aria-label="Dismiss">&times;</button>';
    var close = function () { el.classList.remove('in'); el.classList.add('out'); setTimeout(function () { el.remove(); }, reduced ? 1 : 260); };
    el.addEventListener('click', function (e) {
      if (e.target.closest('.act-x')) { close(); return; }
      Vane.go(profileUrl(it.handle) + '#p-' + encodeURIComponent(it.postId));
    });
    box().insertBefore(el, box().firstChild);
    requestAnimationFrame(function () { el.classList.add('in'); });
    setTimeout(close, 7000);
  }

  var timer = null;
  async function check() {
    if (document.hidden) return;
    var r = await Vane.api('GET', '/api/activity?filter=all', undefined, { noRedirect: true });
    if (!r.ok) { if (r.status === 401 || r.status === 404 || r.status === 503) { if (timer) clearInterval(timer); } return; }
    var items = r.data && r.data.items || [];
    var stored = localStorage.getItem(KEY);
    if (stored === null) { localStorage.setItem(KEY, String(Math.floor(Date.now() / 1000))); return; }   // first run on this browser: no backlog flood
    var last = Number(stored) || 0;
    var fresh = items.filter(function (it) { return KINDS[it.kind] && it.postId && it.at > last; });
    fresh.sort(function (a, b) { return a.at - b.at; }).forEach(show);
    if (items.length) localStorage.setItem(KEY, String(Math.max(last, items[0].at)));
  }

  check();
  timer = setInterval(check, 25000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
})();
