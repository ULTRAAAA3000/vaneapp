/* Agents tab: your own Telegram bot for messages from your assistant (Claude, a scheduled task).
   GET/PUT/POST/DELETE /api/notifier (functions/api/lib/notifier.ts). The token is sent once and never shown again. */
(function () {
  'use strict';
  var box = document.getElementById('notifierCard');
  if (!box) return;

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function msg(kind, text) { var m = document.getElementById('ntMsg'); if (m) { m.textContent = text; m.className = 'mt-3 text-xs ' + (kind === 'err' ? 'text-red-300' : 'text-emerald-300'); } }

  function paint(n) {
    if (n) {
      box.innerHTML = '<div class="flex flex-wrap items-start justify-between gap-3"><div class="min-w-0"><h3 class="text-sm font-semibold">Messages from your assistant</h3>' +
        '<p class="mt-1 text-xs text-white/55">Connected' + (n.botName ? ' to <b class="text-white/80">@' + esc(n.botName) + '</b>' : '') + '. Today ' + Number(n.sentToday) + ' of ' + Number(n.cap) + ' messages. Your assistant can now write to you in Telegram with the “vane_notify_me” tool. Send /run to the bot to ask for a search right now (/run <focus> to steer it); the assistant picks it up on its next hourly check.</p></div>' +
        '<div class="flex shrink-0 gap-2"><button id="ntTest" type="button" class="btn btn-ghost btn-sm">Send a test</button><button id="ntOff" type="button" class="btn btn-ghost btn-sm">Disconnect</button></div></div><form id="ntHours" class="mt-4 flex flex-wrap items-center gap-2" autocomplete="off"><label for="ntHoursIn" class="text-xs text-white/65">Run by itself at (hours, ' + esc(n.tz || 'Europe/Kyiv') + ')</label><input id="ntHoursIn" class="field w-44" value="' + esc((n.hours || [8, 13, 19]).join(' ')) + '" spellcheck="false" aria-label="Hours of the automatic runs" /><button class="btn btn-ghost btn-sm" type="submit">Save</button><span class="text-xs text-white/40">e.g. 9 14 20 · hours 7 to 23 · up to 8 a day · the check happens at :41. Same in the bot: /times 9 14 20</span></form><p id="ntMsg" class="mt-3 text-xs"></p>';
      document.getElementById('ntHours').addEventListener('submit', function (e) {
        e.preventDefault();
        var b = e.target.querySelector('button'); b.disabled = true;
        Vane.api('PATCH', '/api/notifier', { hours: document.getElementById('ntHoursIn').value }).then(function (r) {
          b.disabled = false;
          if (!r.ok) return msg('err', (r.data && r.data.error) || r.error || 'Could not save.');
          document.getElementById('ntHoursIn').value = r.data.hours.join(' ');
          msg('ok', 'Saved. The assistant will run at ' + r.data.hours.map(function (h) { return (h < 10 ? '0' : '') + h + ':41'; }).join(', ') + '.');
        });
      });
      document.getElementById('ntTest').addEventListener('click', function () {
        var b = this; b.disabled = true;
        Vane.api('POST', '/api/notifier').then(function (r) { b.disabled = false; r.ok ? msg('ok', 'Sent. Check Telegram.') : msg('err', (r.data && r.data.error) || r.error || 'Could not send.'); });
      });
      document.getElementById('ntOff').addEventListener('click', function () {
        if (!confirm('Disconnect your bot? Your assistant will no longer be able to message you.')) return;
        Vane.api('DELETE', '/api/notifier').then(function () { paint(null); });
      });
      return;
    }
    box.innerHTML = '<h3 class="text-sm font-semibold">Messages from your assistant</h3>' +
      '<p class="mt-1 max-w-2xl text-xs text-white/55">Let Claude, or a scheduled task, report to you in Telegram: results, things to check, replies ready to copy. It uses a bot of your own, so nothing mixes with anything else. Only you receive the messages.</p>' +
      '<ol class="mt-3 list-decimal space-y-1 pl-5 text-xs text-white/65"><li>In Telegram open <b>@BotFather</b>, send <code class="rounded bg-white/10 px-1">/newbot</code> and follow the steps. Copy the token it gives you.</li><li>Open your new bot and press <b>Start</b>.</li><li>Paste the token here.</li></ol>' +
      '<form id="ntForm" class="mt-3 flex flex-wrap gap-2" autocomplete="off"><input id="ntToken" class="field min-w-0 flex-1" type="password" placeholder="123456789:AA…" spellcheck="false" autocapitalize="none" aria-label="Bot token" /><button class="btn btn-white btn-sm" type="submit">Connect</button></form><p id="ntMsg" class="mt-3 text-xs"></p>';
    document.getElementById('ntForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var t = document.getElementById('ntToken'), b = e.target.querySelector('button');
      if (!t.value.trim()) return;
      b.disabled = true;
      Vane.api('PUT', '/api/notifier', { token: t.value.trim() }).then(function (r) {
        b.disabled = false;
        if (!r.ok) return msg('err', (r.data && r.data.error) || r.error || 'Could not connect.');
        t.value = ''; paint(r.data.notifier);
      });
    });
  }

  Vane.api('GET', '/api/notifier').then(function (r) { paint(r.ok ? r.data.notifier : null); });
})();
