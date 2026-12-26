/** /send-video#t=<token>: one upload with a one-time link that the assistant gave (functions/api/lib/uploadticket.ts). The token stays after the #, so it is not in any log of page addresses. */
(function () {
  'use strict';
  var token = (/[#&]t=([A-Za-z0-9_.-]+)/.exec(location.hash) || [])[1] || '';
  var pick = document.getElementById('svPick'), file = document.getElementById('svFile'), state = document.getElementById('svState');
  function say(t) { state.textContent = t; }
  if (!token) { pick.disabled = true; say('This link is not complete. Open the whole link from the chat.'); return; }
  pick.addEventListener('click', function () { file.click(); });
  file.addEventListener('change', async function () {
    var f = file.files && file.files[0];
    file.value = '';
    if (!f) return;
    pick.disabled = true; say('Preparing…');
    var r = await Vane.uploadFile(f, function (x) { say(x >= 1 ? 'Checking the file…' : 'Uploading… ' + Math.round(x * 100) + '%'); }, { once: true, url: '/api/media/once?t=' + encodeURIComponent(token) }).promise;
    if (r.ok) { pick.classList.add('hidden'); say('Done: ' + f.name + ' is uploaded. Go back to the chat and say that the file is there.'); return; }
    pick.disabled = false; say(r.error);
  });
})();
