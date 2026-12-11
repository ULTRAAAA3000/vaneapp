(function () {
  'use strict';
  // The dashboard's AI inside the post editor (backend: functions/api/cowork/ai.ts). The same tools and the same credits as in Vane Post:
  // a person spends their own, the workspace has none. Make it clean and Hashtags are free; the rest take one AI credit each.
  // The brand rules of the team are passed to the tools that write new text; the brand check under the text still warns, as always.
  var esc = WS.esc;
  var TONES = [['professional', 'Professional'], ['friendly', 'Friendly'], ['viral', 'Punchy'], ['tech', 'Technical'], ['mine', 'In my voice']];
  var LANGS = [['en', 'English'], ['uk', 'Українська'], ['ru', 'Русский'], ['de', 'Deutsch'], ['es', 'Español'], ['fr', 'Français'], ['pl', 'Polski'], ['it', 'Italiano'], ['pt', 'Português'], ['tr', 'Türkçe']];
  var state = { available: null, left: null };

  function bar() {
    return '<div class="ws-ai" id="aiBox"><div class="ws-ai-head"><b>AI</b><span id="aiLeft" class="text-white/40"></span></div><div class="ws-ai-bar">' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ai="clean" title="Fix typos and grammar (free)">Make it clean</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ai="hashtags" title="Suggest hashtags (free)"># Hashtags</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ai="generate" title="Write the post from the idea in the box (1 credit)">Write it</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ai="hook" title="Three opening lines (1 credit)">Hooks</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ai="cta" title="Three calls to action (1 credit)">Call to action</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ai="review" title="Check the post before it goes to review (1 credit)">Review</button>' +
      '<select class="field !w-auto !py-1 text-xs" data-ai-tone aria-label="Rewrite in a tone"><option value="">Rewrite…</option>' + TONES.map(function (t) { return '<option value="' + t[0] + '">' + esc(t[1]) + '</option>'; }).join('') + '</select>' +
      '<select class="field !w-auto !py-1 text-xs" data-ai-lang aria-label="Translate"><option value="">Translate…</option>' + LANGS.map(function (t) { return '<option value="' + t[0] + '">' + esc(t[1]) + '</option>'; }).join('') + '</select>' +
      '</div><div id="aiOut" aria-live="polite"></div></div>';
  }

  /** Put the AI row under the text box. `ta` is the textarea, `networks()` the types of the channels ticked right now, `changed()` redraws what depends on the text. */
  function attach(anchor, ta, networks, changed) {
    if (state.available === false) return;
    var host = document.createElement('div'); host.innerHTML = bar(); var box = host.firstChild;
    anchor.parentNode.insertBefore(box, anchor.nextSibling);
    var out = box.querySelector('#aiOut'), left = box.querySelector('#aiLeft'), undo = null, busy = false;
    var credits = function () { left.textContent = state.left === null ? '' : state.left + ' AI credit' + (state.left === 1 ? '' : 's') + ' left'; };
    credits();
    if (state.available === null) WS.api('GET', '/api/cowork/ai').then(function (r) {
      state.available = !!(r.ok && r.data.available);
      if (r.ok && r.data.ai) state.left = r.data.ai.remaining;
      if (!state.available) box.hidden = true; else credits();
    });
    var set = function (v) { undo = ta.value; ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); if (changed) changed(); out.innerHTML = '<p class="ws-ai-note">Done. <button type="button" class="underline" data-ai-undo="1">Undo</button></p>'; };
    var run = function (tool, extra) {
      if (busy) return; var text = ta.value.trim();
      if (!text) return WS.toast(tool === 'generate' ? 'Write a short idea in the box first.' : 'Write some text first.', true);
      busy = true; box.classList.add('busy'); out.innerHTML = '<p class="ws-ai-note">Working…</p>';
      var body = Object.assign({ tool: tool, text: text }, extra || {}), nets = networks();
      if (nets.length) body.networks = nets;
      WS.api('POST', '/api/cowork/ai', body).then(function (r) {
        if (!r.ok && r.data && r.data.code === 'invalid_networks' && body.networks) { delete body.networks; return WS.api('POST', '/api/cowork/ai', body); }
        return r;
      }).then(function (r) {
        busy = false; box.classList.remove('busy');
        if (!r.ok) { out.innerHTML = '<p class="ws-ai-note warn">' + esc(r.error || 'The AI could not do that.') + '</p>'; return; }
        var d = r.data; if (d.ai && d.ai.remaining !== undefined) { state.left = d.ai.remaining; credits(); }
        if (typeof d.text === 'string') return set(d.text);
        if (Array.isArray(d.hashtags)) { if (!d.hashtags.length) { out.innerHTML = '<p class="ws-ai-note">No hashtags came back. Try again.</p>'; return; } return set(ta.value.replace(/\s+$/, '') + '\n\n' + d.hashtags.join(' ')); }
        if (Array.isArray(d.options)) {
          out.innerHTML = '<p class="ws-ai-note">Tap one to ' + (tool === 'hook' ? 'put it first' : 'add it at the end') + ':</p>' + d.options.map(function (o, k) { return '<button type="button" class="ws-ai-opt" data-ai-opt="' + k + '">' + esc(o) + '</button>'; }).join('');
          out.onclick = function (e) { var b = e.target.closest && e.target.closest('[data-ai-opt]'); if (!b) return; var o = d.options[Number(b.getAttribute('data-ai-opt'))]; set(tool === 'hook' ? o + '\n\n' + ta.value : ta.value.replace(/\s+$/, '') + '\n\n' + o); out.onclick = null; };
          return;
        }
        if (typeof d.score === 'number') {
          out.innerHTML = '<p class="ws-ai-note"><b>' + d.score + ' / 10</b></p><ul class="ws-ai-tips">' + (d.tips || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' + (d.better ? '<button type="button" class="btn btn-ghost btn-sm" data-ai-better="1">Use the improved version</button>' : '');
          out.onclick = function (e) { if (e.target.closest && e.target.closest('[data-ai-better]')) { set(d.better); out.onclick = null; } };
          return;
        }
        out.innerHTML = '';
      });
    };
    box.addEventListener('click', function (e) {
      var u = e.target.closest && e.target.closest('[data-ai-undo]');
      if (u && undo !== null) { ta.value = undo; undo = null; ta.dispatchEvent(new Event('input', { bubbles: true })); if (changed) changed(); out.innerHTML = ''; return; }
      var b = e.target.closest && e.target.closest('[data-ai]'); if (b) run(b.getAttribute('data-ai'));
    });
    box.addEventListener('change', function (e) {
      var t = e.target; if (t.hasAttribute('data-ai-tone') && t.value) { var v = t.value; t.value = ''; run('tone', { tone: v }); }
      if (t.hasAttribute('data-ai-lang') && t.value) { var l = t.value; t.value = ''; run('translate', { lang: l }); }
    });
  }
  WS.ai = { attach: attach };
})();
