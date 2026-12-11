(function () {
  'use strict';
  // Weekly Coach: how the last 7 days went against the 7 before, what the best hours are, and a plan for the week written from your own results.
  // The plan costs one AI credit of your own account (the same tool and credits as the editor). Every idea can be copied, saved as a draft or scheduled.
  var esc = CR.esc;
  var DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var tz = (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; } })();
  var offset = 0, data = null, host = null;

  function monday(off) {
    var d = new Date(); d.setHours(12, 0, 0, 0); var wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd + off * 7);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return { key: d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()), date: d };
  }
  function dayDate(week, i) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(week); return new Date(+m[1], +m[2] - 1, +m[3] + i, 12); }
  var delta = function (a, b) { if (!b) return a ? '<span class="cr-up">new</span>' : ''; var p = Math.round((a - b) / b * 100); return p === 0 ? '<span class="cr-flat">same</span>' : '<span class="' + (p > 0 ? 'cr-up' : 'cr-down') + '">' + (p > 0 ? '+' : '') + p + '%</span>'; };
  var hourText = function (h) { return (h < 10 ? '0' : '') + h + ':00'; };

  function load(view) {
    var w = monday(offset).key;
    view.innerHTML = '<div class="ws-skel" style="height:300px"></div>';
    CR.api('GET', '/api/creator/coach?week=' + w + '&tz=' + encodeURIComponent(tz)).then(function (r) {
      if (!r.ok) { view.innerHTML = CR.emptyState('coach', 'Could not load', r.error || 'Please try again.'); return; }
      data = r.data; paint(view);
    });
  }
  function stat(label, now, before) { return '<div class="ws-card ws-stat"><b data-count="' + now + '" data-fmt="num">0</b><span>' + label + ' · ' + delta(now, before) + '</span></div>'; }

  function paint(view) {
    var D = data, w = monday(offset), plan = D.plan, ch = CR.S.channels;
    var best = D.best.length ? D.best.map(function (b) { return '<span class="ws-chip acc">' + DAYS[b.weekday].slice(0, 3) + ' ' + hourText(b.hour) + '</span>'; }).join(' ') : '<span class="text-sm text-white/45">Not enough results yet. Post a few more times and your best hours show up here.</span>';
    view.innerHTML = '<div class="ws-head"><div><h1 class="ws-h1">Weekly Coach</h1><p class="ws-sub">A plan for the week built on what worked for you. Check the numbers, set a focus and get seven post ideas.</p></div>' +
      '<div class="ws-seg" role="group" aria-label="Week"><button type="button" data-w="0" aria-pressed="' + (offset === 0) + '">This week</button><button type="button" data-w="1" aria-pressed="' + (offset === 1) + '">Next week</button></div></div>' +
      '<div class="ws-grid c4">' + stat('Posts', D.now.posts, D.before.posts) + stat('Views', D.now.views, D.before.views) + stat('Reactions', D.now.reactions, D.before.reactions) +
      '<div class="ws-card ws-stat"><b>' + (D.now.views ? Math.round(D.now.reactions / D.now.views * 1000) / 10 + '%' : '–') + '</b><span>Engagement · 7 days</span></div></div>' +
      '<div class="ws-grid c2 mt-4"><section class="ws-card"><h2 class="ws-h2">Best times to post</h2><div class="flex flex-wrap gap-2">' + best + '</div>' +
      (D.hints.length ? '<h2 class="ws-h2 mt-5">What worked</h2>' + D.hints.map(function (h) { return '<div class="ws-check"><span class="ws-tick done">' + CR.icon('check') + '</span><span class="min-w-0 flex-1">' + esc(h) + '</span></div>'; }).join('') : '') + '</section>' +
      '<section class="ws-card"><h2 class="ws-h2">Keep an eye on</h2>' +
      (D.gaps.length ? D.gaps.map(function (g) { return '<div class="ws-check"><span class="ws-chip warn">' + esc(g.name) + '</span><span class="min-w-0 flex-1 text-white/70">' + (g.days === null ? 'No posts yet' : 'Quiet for ' + g.days + ' days') + '</span></div>'; }).join('') : '') +
      (D.deals.length ? D.deals.map(function (x) { return '<div class="ws-check"><span class="ws-chip acc">' + esc(x.brand) + '</span><span class="min-w-0 flex-1 truncate">' + esc(x.text) + '</span><span class="shrink-0 text-xs text-white/40">' + (x.dueAt ? CR.date(x.dueAt) : '') + '</span></div>'; }).join('') : '') +
      (!D.gaps.length && !D.deals.length ? '<div class="ws-check"><span class="ws-tick done">' + CR.icon('check') + '</span><span>All channels are active and no deliverables are due.</span></div>' : '') + '</section></div>' +
      '<section class="ws-card mt-4"><div class="cr-plan-head"><div><h2 class="ws-h2" style="margin:0">Plan for ' + w.date.toLocaleDateString([], { day: 'numeric', month: 'long' }) + '</h2>' + (plan ? '<p class="mt-1 text-xs text-white/45">Made ' + new Date(plan.createdAt * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' }) + (plan.focus ? ' · focus: ' + esc(plan.focus) : '') + '</p>' : '') + '</div></div>' +
      '<form id="cForm" class="cr-focus"><input class="field flex-1" id="cFocus" maxlength="240" placeholder="Focus of the week (optional): a launch, a collab, a topic…" value="' + esc(plan ? plan.focus : '') + '" /><button class="btn btn-white" id="cGo" type="submit">' + CR.icon('spark', 'mr-1 inline h-4 w-4') + (plan ? ' Make a new plan' : ' Plan my week') + '</button></form>' +
      '<p class="mt-2 text-xs text-white/40">Uses one AI credit from your own account. <span id="cLeft"></span></p><p id="cErr" class="mt-2 text-sm text-rose-300"></p>' +
      (plan ? '<div class="cr-week" id="cWeek">' + plan.items.map(function (it) {
        var d = dayDate(plan.week, it.day), past = d.getTime() + 86400000 < Date.now();
        return '<article class="cr-day" data-d="' + it.day + '"><header><b>' + DAYS[it.day] + '</b><span>' + d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + '</span><span class="ws-chip">' + CR.icon('clock', 'h-3 w-3') + ' ' + hourText(it.hour) + '</span></header>' +
          '<textarea class="field" rows="5" data-txt="' + it.day + '" maxlength="1500" aria-label="Post for ' + DAYS[it.day] + '">' + esc(it.text) + '</textarea>' +
          '<footer><button type="button" class="btn btn-ghost btn-sm" data-copy="' + it.day + '">' + CR.icon('copy', 'mr-1 inline h-3.5 w-3.5') + ' Copy</button><button type="button" class="btn btn-ghost btn-sm" data-draft="' + it.day + '">Save draft</button><button type="button" class="btn btn-white btn-sm" data-sched="' + it.day + '"' + (past || !ch.length ? ' disabled' : '') + '>Schedule</button></footer></article>'; }).join('') + '</div>'
        : CR.emptyState('coach', 'No plan for this week yet', 'Set a focus if you like and press Plan my week. You get one idea for every day, written in your voice and set at your best hours.')) + '</section>';
    CR.countUp(view);
    bind(view);
  }
  function textOf(day) { var t = document.querySelector('[data-txt="' + day + '"]'); return t ? t.value : ''; }
  function when(it) { var d = dayDate(data.plan.week, it.day); d.setHours(it.hour, 0, 0, 0); return Math.floor(d.getTime() / 1000); }
  function bind(view) {
    view.querySelector('.ws-seg').addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('[data-w]') : null; if (b) { offset = +b.getAttribute('data-w'); load(view); } });
    document.getElementById('cForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var go = document.getElementById('cGo'), err = document.getElementById('cErr'); err.textContent = ''; go.disabled = true; go.textContent = 'Writing your week…';
      CR.api('POST', '/api/creator/coach', { week: monday(offset).key, tz: tz, focus: document.getElementById('cFocus').value }).then(function (r) {
        if (!r.ok) { go.disabled = false; go.textContent = 'Plan my week'; err.textContent = r.error || 'The AI did not answer. Try again.'; return; }
        data.plan = r.data.plan; paint(view);
        var left = r.data.ai && r.data.ai.remaining !== undefined && r.data.ai.remaining !== null ? r.data.ai.remaining : null;
        CR.toast(left === null ? 'Your plan is ready.' : 'Your plan is ready. ' + left + ' AI credits left.');
      });
    });
    var wk = document.getElementById('cWeek'); if (!wk) return;
    var item = function (el) { var d = +el.closest('.cr-day').getAttribute('data-d'); return data.plan.items.filter(function (x) { return x.day === d; })[0]; };
    wk.addEventListener('input', function (e) { if (e.target.hasAttribute('data-txt')) item(e.target).text = e.target.value; });
    wk.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
      if (b.hasAttribute('data-copy')) return CR.copy(textOf(b.getAttribute('data-copy')));
      if (b.hasAttribute('data-draft')) {
        var t = textOf(b.getAttribute('data-draft')).trim(); if (!t) return;
        b.disabled = true;
        // Vane Post keeps a few drafts and drops the oldest when a new one comes: never do that behind the person's back
        CR.api('GET', '/api/drafts').then(function (l) {
          if (l.ok && l.data.items.length >= l.data.max) { b.disabled = false; return CR.toast('Your drafts in Vane Post are full (' + l.data.max + '). Schedule or delete one first, or copy this idea.', true); }
          return CR.api('POST', '/api/drafts', { content: t, channelIds: CR.S.channels.map(function (c) { return c.id; }).slice(0, 3) }).then(function (r) { b.disabled = false; CR.toast(r.ok ? 'Saved to your drafts in Vane Post.' : (r.error || 'Could not save the draft.'), !r.ok); });
        });
      }
      if (b.hasAttribute('data-sched')) schedule(item(b), b);
    });
  }
  function schedule(it, btn) {
    var chs = CR.S.channels, at = when(it), text = textOf(it.day).trim();
    if (!text) return;
    var pane = CR.modal('<h3 class="text-lg font-semibold">Schedule for ' + DAYS[it.day] + ', ' + hourText(it.hour) + '</h3><p class="mt-1 text-sm text-white/55">' + new Date(at * 1000).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' }) + '</p>' +
      '<form id="sForm" class="ws-form"><label>Post to</label><div class="cr-chans">' + chs.map(function (c, i) { return '<label class="cr-chk"><input type="checkbox" name="c" value="' + esc(c.id) + '"' + (i === 0 ? ' checked' : '') + ' /> ' + esc(c.name) + ' <small>' + esc(c.type) + '</small></label>'; }).join('') + '</div>' +
      '<p id="sErr" class="mt-3 text-sm text-rose-300"></p><div class="mt-4 flex justify-end gap-2"><button type="button" class="btn btn-ghost btn-sm" data-close="1">Cancel</button><button class="btn btn-white btn-sm" type="submit">Schedule</button></div></form>');
    pane.querySelector('#sForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var ids = [].map.call(pane.querySelectorAll('input[name=c]:checked'), function (x) { return x.value; });
      if (!ids.length) { pane.querySelector('#sErr').textContent = 'Choose a channel.'; return; }
      var go = pane.querySelector('button[type=submit]'); go.disabled = true;
      CR.api('POST', '/api/posts', { content: text, channelIds: ids, scheduledAt: at }).then(function (r) {
        go.disabled = false;
        if (!r.ok) { pane.querySelector('#sErr').textContent = r.error || 'Could not schedule.'; return; }
        CR.close(); CR.toast('Scheduled.'); btn.textContent = 'Scheduled'; btn.disabled = true;
      });
    });
  }
  function render(view) { host = view; load(view); }
  CR.register({ id: 'coach', label: 'Weekly Coach', icon: 'coach', order: 4, render: render });
})();
