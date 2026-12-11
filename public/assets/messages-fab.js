/**
 * The chat button: a round black button with a speech bubble in the bottom-left corner of the Post dashboard and of /profile
 * (it took the place the Feedback button had; Feedback is now a block at the bottom of the page, see feedback.js).
 * A red number on it counts requests waiting for your answer plus unread messages. It opens /messages.
 *
 * Data: GET /api/messages/unread every minute while the page is in front. If the chat is switched off (503) or you are signed out (401)
 * the button removes itself, so nobody gets a button that leads nowhere.
 */
(function () {
  'use strict';
  var link = document.createElement('a');
  link.id = 'messagesOpen';
  link.href = window.Vane && Vane.productUrl ? Vane.productUrl('chat') : '/messages';
  link.className = 'fixed bottom-4 left-4 z-40 inline-flex h-12 w-12 items-center justify-center rounded-full bg-black text-white shadow-xl shadow-black/60 ring-1 ring-white/25 transition hover:scale-[1.06] hover:ring-white/50 active:scale-[.96]';
  link.style.bottom = 'max(1rem, env(safe-area-inset-bottom, 0px))';
  link.setAttribute('aria-label', 'Messages');
  link.title = 'Messages';
  link.innerHTML =
    '<svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M21 11.5a8.4 8.4 0 0 1-8.9 8.4 9 9 0 0 1-3.2-.6L3.5 21l1.6-4.7A8.3 8.3 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5z"/></svg>' +
    '<span id="messagesBadge" hidden class="absolute -right-1 -top-1 flex h-[20px] min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-bold leading-none text-white ring-2 ring-black"></span>';
  var badge = link.querySelector('#messagesBadge');
  var timer = null, shown = false, last = 0;

  function paint(total) {
    if (total > last) { badge.classList.remove('badge-pop'); void badge.offsetWidth; badge.classList.add('badge-pop'); }   // the number pops when there is more
    last = total;
    badge.hidden = !total;
    badge.textContent = total > 9 ? '9+' : String(total || '');
    link.setAttribute('aria-label', total ? 'Messages, ' + total + ' new' : 'Messages');
  }
  function gone() { if (timer) clearInterval(timer); link.remove(); }

  async function check() {
    if (document.hidden) return;
    var r = await Vane.api('GET', '/api/messages/unread', undefined, { noRedirect: true });
    if (!r.ok) { if (r.status === 401 || r.status === 404 || r.status === 503) gone(); return; }
    if (!shown) { link.classList.add('fab-in'); document.body.appendChild(link); shown = true; }   // it floats in the first time
    paint(r.data.total || 0);
  }

  check();
  timer = setInterval(check, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
})();
