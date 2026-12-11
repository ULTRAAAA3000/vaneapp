(function () {
  'use strict';
  // Home: the numbers of the last 30 days, what is due, the state of the media kit, and the way into the week plan.
  var esc = CR.esc;
  var hello = function () { var h = new Date().getHours(); return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

  function render(view) {
    var S = CR.S, st = S.stats || {}, dl = S.deals || { open: 0, openCents: 0, paidCents: 0, monthCents: 0, currency: 'USD', total: 0 };
    var kit = S.kit, steps = [
      ['Set up your media kit', !!kit, '#/kit', 'Set up'],
      ['Publish it and share the link', !!(kit && kit.published), '#/kit', 'Publish'],
      ['Add your first brand deal', dl.total > 0, '#/deals', 'Add deal'],
      ['Plan your week', !!S.planned, '#/coach', 'Plan']
    ];
    var done = steps.filter(function (x) { return x[1]; }).length;
    var url = kit && kit.published ? CR.origin + '/kit/' + kit.slug : '';
    var html = '<div class="ws-head"><div><h1 class="ws-h1">' + hello() + '</h1><p class="ws-sub">Your audience, your brands and your week in one place. The numbers come from your own posts.</p></div>' +
      '<a class="btn btn-white" href="#/coach">' + CR.icon('spark', 'mr-1 inline h-4 w-4') + ' Plan my week</a></div>' +
      '<div class="ws-grid c4">' + [
        ['Followers', st.followers || 0, 'num'], ['Views · 30 days', st.reach || 0, 'num'],
        ['Engagement', null, st.engagement === null || st.engagement === undefined ? '–' : st.engagement + '%'], ['Open deals', dl.open || 0, '']
      ].map(function (x) {
        return '<div class="ws-card ws-stat hover"><b' + (x[1] === null ? '' : ' data-count="' + x[1] + '"' + (x[2] ? ' data-fmt="' + x[2] + '"' : '')) + '>' + (x[1] === null ? esc(x[2]) : '0') + '</b><span>' + esc(x[0]) + '</span></div>'; }).join('') + '</div>' +
      '<div class="ws-grid c2 mt-4">' +
      '<section class="ws-card"><h2 class="ws-h2">Deals</h2>' + (dl.total ?
        '<div class="cr-money"><div><b>' + esc(CR.money(dl.openCents, dl.currency)) + '</b><span>in the pipeline</span></div><div><b>' + esc(CR.money(dl.monthCents, dl.currency)) + '</b><span>due this month</span></div><div><b>' + esc(CR.money(dl.paidCents, dl.currency)) + '</b><span>paid</span></div></div>' + (dl.byCurrency ? '<p class="mt-2 text-xs text-white/40">Only deals in ' + esc(dl.currency) + ' are added up.</p>' : '') +
        '<a class="btn btn-ghost btn-sm mt-3" href="#/deals">Open pipeline</a>'
        : '<div class="ws-check"><span class="ws-tick"></span><span class="min-w-0 flex-1">No deals yet. Track every brand from the first message to the payment.</span><a class="btn btn-ghost btn-sm" href="#/deals">Add</a></div>') + '</section>' +
      '<section class="ws-card"><h2 class="ws-h2">Due soon</h2>' + (S.due.length ? S.due.map(function (x) {
        return '<div class="ws-check"><span class="ws-chip acc">' + esc(x.brand) + '</span><span class="min-w-0 flex-1 truncate">' + esc(x.text) + '</span><span class="shrink-0 text-xs text-white/40">' + (x.dueAt ? CR.date(x.dueAt) : '') + '</span></div>'; }).join('') :
        '<div class="ws-check"><span class="ws-tick done">' + CR.icon('check') + '</span><span>Nothing is due in the next two weeks.</span></div>') + '</section>' +
      '<section class="ws-card"><h2 class="ws-h2">Media kit</h2>' + (url ?
        '<p class="text-sm text-white/70">Your page is live.</p><p class="cr-url mt-2">' + esc(url.replace(/^https?:\/\//, '')) + '</p><div class="mt-3 flex flex-wrap gap-2"><button class="btn btn-ghost btn-sm" data-copy="' + esc(url) + '">' + CR.icon('copy', 'mr-1 inline h-4 w-4') + ' Copy link</button><a class="btn btn-ghost btn-sm" href="' + esc(url) + '" target="_blank" rel="noopener">Open ' + CR.icon('ext', 'ml-1 inline h-3.5 w-3.5') + '</a><a class="btn btn-ghost btn-sm" href="#/kit">Edit</a></div>'
        : '<p class="text-sm text-white/60">A page with your live numbers, rates and best posts, ready to send to a brand.</p><a class="btn btn-white btn-sm mt-3" href="#/kit">' + (kit ? 'Finish and publish' : 'Create my media kit') + '</a>') + '</section>' +
      (!(S.channels && S.channels.length) ? '<section class="ws-card cr-hint" style="grid-column:1/-1"><h2 class="ws-h2">Connect a channel to fill these numbers</h2><p class="text-sm text-white/60">Followers, views and engagement come from your own connected channels and sent posts. Connect one in Vane Post, publish, and this page and your media kit start showing real numbers.</p><a class="btn btn-white btn-sm mt-3" href="' + (CR.origin || '') + '/app">Connect a channel</a></section>' : (!st.posts ? '<section class="ws-card cr-hint" style="grid-column:1/-1"><h2 class="ws-h2">Your numbers start with your first post</h2><p class="text-sm text-white/60">Your channels are connected. Once a post has gone out, views and reactions appear here within a day.</p></section>' : '')) +
      '<section class="ws-card cr-hint"><h2 class="ws-h2">Know when a brand looks</h2><p class="text-sm text-white/60">Link the Analytics bot in Telegram and you get one message a day when someone opens your media kit or a deal report. Nothing is sent without the bot.</p><a class="btn btn-ghost btn-sm mt-3" href="' + (CR.origin ? CR.origin.replace('vaneapp.dev', 'analytics.vaneapp.dev') : '') + '/">Open Analytics settings</a></section>' +
      (done < steps.length ? '<section class="ws-card"><h2 class="ws-h2">First steps · ' + done + ' of ' + steps.length + '</h2><div class="ws-progress"><i style="width:0"></i></div>' + steps.map(function (x) {
        return '<div class="ws-check"><span class="ws-tick' + (x[1] ? ' done' : '') + '">' + (x[1] ? CR.icon('check') : '') + '</span><span class="min-w-0 flex-1' + (x[1] ? ' text-white/40 line-through' : '') + '">' + esc(x[0]) + '</span>' + (x[1] ? '' : '<a class="btn btn-ghost btn-sm" href="' + x[2] + '">' + esc(x[3]) + '</a>') + '</div>'; }).join('') + '</section>' : '') +
      '</div>';
    view.innerHTML = html;
    CR.countUp(view);
    var bar = view.querySelector('.ws-progress i'); if (bar) requestAnimationFrame(function () { bar.style.width = Math.round(done / steps.length * 100) + '%'; });
    view.addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('[data-copy]') : null; if (b) CR.copy(b.getAttribute('data-copy')); });
  }
  CR.register({ id: 'home', label: 'Home', icon: 'home', order: 1, render: render });
})();
