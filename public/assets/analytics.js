(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  var fmt = function (n) { return n === null || n === undefined ? '–' : n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n); };
  var NS = 'http://www.w3.org/2000/svg';
  var COLORS = ['#7dd3fc', '#86efac', '#fcd34d', '#f9a8d4', '#c4b5fd', '#fdba74'];
  var VANE_COLOR = '#6366f1', VANE_RGB = '99,102,241';   // indigo: nothing else on these pages is this colour, so what happens inside Vane stands out wherever it is drawn
  var LABEL = { instagram: 'Instagram', vane: 'Vane profile', bluesky: 'Bluesky', mastodon: 'Mastodon', telegram: 'Telegram', devto: 'Dev.to', slack: 'Slack', hashnode: 'Hashnode', x: 'X', linkedin: 'LinkedIn', threads: 'Threads', discord: 'Discord', reddit: 'Reddit', pinterest: 'Pinterest', facebook: 'Facebook', webhook: 'Webhook' };
  // Opened from a workspace (?from=workspace) there is a way back; for a team member (&team=1) it also shows the owner's channels they may see, read-only.
  var FROM_WS = /[?&]from=workspace(&|$)/.test(location.search), TEAM = FROM_WS && /[?&]team=1(&|$)/.test(location.search);
  var WSQ = TEAM ? '&workspace=1' : '';
  var TABS = [['overview', 'Overview'], ['activity', 'Activity'], ['posts', 'Posts'], ['followers', 'Followers'], ['insights', 'Insights', true], ['compare', 'Compare', true], ['times', 'Best times', true], ['formats', 'Formats', true], ['deep', 'Deep dive'], ['bot', 'Telegram bot'], ['plans', 'Free and Pro']];
  if (TEAM) TABS = TABS.filter(function (t) { return ['activity', 'bot', 'plans'].indexOf(t[0]) === -1; });
  var STAGES = { 1: '1 hour', 2: '24 hours', 3: '7 days', 4: '30 days' };
  var MILESTONES = [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
  var SORTS = [['new', 'Newest first'], ['old', 'Oldest first'], ['reactions', 'Most reactions'], ['likes', 'Most likes'], ['replies', 'Most replies'], ['reposts', 'Most reposts'], ['views', 'Most views']];
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var S = { deep: null, deepKey: '', tab: 'overview', days: 30, sel: null, sort: 'new', q: '', page: 1, d: null, ins: null, insKey: '', act: null, actKey: '', actSel: null };

  function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem('vane.analytics.' + k)); localStorage.setItem('vane.analytics.' + k, JSON.stringify(v)); } catch (e) { return null; } }
  var checkoutUrl = function () { return (/^analytics\.vaneapp\.dev$/i.test(location.hostname) ? 'https://vaneapp.dev' : '') + '/checkout?plan=analytics'; };
  var svg = function (tag, attrs) { var n = document.createElementNS(NS, tag); Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); }); return n; };
  var reactions = function (p) { return (p.likes || 0) + (p.replies || 0) + (p.reposts || 0); };

  // ── Free vs Pro table (also shown to visitors who are not signed in)
  var ROWS = [
    ['Results of every post you publish through Vane', true, true],
    ['Your Vane profile, Bluesky, Mastodon, Dev.to results · followers of your Vane profile, Bluesky, Mastodon, Telegram', true, true],
    ['Filter by network, period and sort', true, true],
    ['Reactions per day chart and best posts', true, true],
    ['Comparison with the previous period', true, true],
    ['Activity of every network: sent, failed, queue, streak', true, true],
    ['Followers now and change', true, true],
    ['History', '30 days', '12 months'],
    ['Posts list', '10 latest', 'All, with search and pages'],
    ['Followers growth charts by network', false, true],
    ['Compare your networks', false, true],
    ['Best day and time to publish', false, true],
    ['Formats: what works better (media, length, link, hashtags, question)', false, true],
    ['Growth of one post from 1 hour to 30 days', false, true],
    ['Followers forecast to the next milestone', false, true],
    ['Activity: when you publish, why posts fail, how punctual Vane is', false, true],
    ['CSV export: posts, followers, activity', false, true],
    ['Weekly report by email', false, true],
    ['Telegram bot: commands, post results, follower milestones', true, true],
    ['Telegram bot: daily follower changes, hot post alerts, digests', false, true]
  ];
  function cellVal(v) { var c = el('td', 'px-3 py-2.5 text-center text-sm'); if (v === true) { c.textContent = '✓'; c.className += ' text-emerald-300'; } else if (v === false) { c.textContent = '–'; c.className += ' text-white/25'; } else c.textContent = v; return c; }
  function plansTable(pro) {
    var box = el('div', 'space-y-4');
    var wrap = el('div', 'glass-d overflow-hidden rounded-2xl');
    var t = el('table', 'w-full text-left');
    var head = el('tr', 'border-b border-white/10');
    head.appendChild(el('th', 'px-3 py-3 text-xs font-medium text-white/45', ''));
    var free = el('th', 'px-3 py-3 text-center'); free.appendChild(el('div', 'text-sm font-semibold', 'Free')); free.appendChild(el('div', 'text-xs font-normal text-white/45', '$0'));
    var pr = el('th', 'px-3 py-3 text-center'); pr.appendChild(el('div', 'text-sm font-semibold', 'Analytics Pro')); pr.appendChild(el('div', 'text-xs font-normal text-white/45', '$4.99 / month'));
    head.appendChild(free); head.appendChild(pr); t.appendChild(head);
    ROWS.forEach(function (r) { var tr = el('tr', 'border-b border-white/[0.06] last:border-0'); tr.appendChild(el('td', 'px-3 py-2.5 text-sm text-white/75', r[0])); tr.appendChild(cellVal(r[1])); tr.appendChild(cellVal(r[2])); t.appendChild(tr); });
    wrap.appendChild(t); box.appendChild(wrap);
    box.appendChild(el('p', 'text-sm text-white/55', 'Analytics Pro is included in Vane Suite. Payment is a one-off purchase for a month or a year, no automatic renewal.'));
    if (pro) box.appendChild(el('p', 'text-sm font-medium text-emerald-300', 'You have Analytics Pro.'));
    else { var up = el('a', 'btn btn-white inline-flex', 'Get Analytics Pro · $4.99'); up.href = checkoutUrl(); box.appendChild(up); }
    return box;
  }

  function lock(title, text) {
    var c = el('div', 'an-lock glass-d rounded-2xl p-6 text-center');
    var ic = svg('svg', { viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'an-lock-ic', 'aria-hidden': 'true' });
    ic.appendChild(svg('rect', { x: 5, y: 11, width: 14, height: 9, rx: 2.5 })); ic.appendChild(svg('path', { d: 'M8 11V8a4 4 0 018 0v3' }));
    c.appendChild(ic);
    c.appendChild(el('p', 'mt-3 text-base font-semibold', title));
    c.appendChild(el('p', 'mx-auto mt-2 max-w-md text-sm leading-relaxed text-white/55', text));
    var up = el('a', 'btn btn-white btn-sm mt-4 inline-flex', 'Get Analytics Pro · $4.99'); up.href = checkoutUrl(); c.appendChild(up);
    var more = el('a', 'ml-2 text-sm text-white/55 underline underline-offset-4', 'See Free vs Pro'); more.href = '#plans'; c.appendChild(more);
    return c;
  }

  // ── charts
  function bucket(daily, days) {
    var byDay = {}; daily.forEach(function (r) { byDay[r.day] = r; });
    var today = Math.floor(Date.now() / 86400000), out = [], step = days > 90 ? 7 : 1;
    for (var i = days - 1; i >= 0; i -= step) {
      var agg = { label: '', likes: 0, replies: 0, reposts: 0, posts: 0, views: 0, vLikes: 0, vReplies: 0, vReposts: 0, vPosts: 0 };
      for (var k = 0; k < step && i - k >= 0; k++) { var day = new Date((today - (i - k)) * 86400000).toISOString().slice(0, 10); if (k === 0) agg.label = day; var r = byDay[day]; if (r) { agg.likes += r.likes; agg.replies += r.replies; agg.reposts += r.reposts; agg.posts += r.posts; agg.views += r.views || 0; agg.vLikes += r.vane_likes || 0; agg.vReplies += r.vane_replies || 0; agg.vReposts += r.vane_reposts || 0; agg.vPosts += r.vane_posts || 0; } }
      agg.vane = agg.vLikes + agg.vReplies + agg.vReposts;   // everything that happened on the Vane profile
      agg.oLikes = agg.likes - agg.vLikes; agg.oReplies = agg.replies - agg.vReplies; agg.oReposts = agg.reposts - agg.vReposts;   // the same, on the other networks
      out.push(agg);
    }
    return out;
  }
  // Round the top of the scale up to 1, 2, 5 × 10^n so the grid lines read as whole numbers.
  function niceMax(m) { if (m <= 10) return m <= 1 ? 1 : Math.ceil(m / 2) * 2; var p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p, k = [1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(function (x) { return x >= f; }); return k * p; }
  function shortDay(iso) { return new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function longDay(iso) { return new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  var uid = 0;

  // The little card that follows the pointer over a chart: a heading, one coloured row per series, and a total.
  function tipBox(wrap) {
    var t = el('div', 'an-tip'); t.setAttribute('aria-hidden', 'true'); wrap.appendChild(t);
    return {
      show: function (x, y, head, rows, total) {
        t.textContent = ''; t.appendChild(el('p', 'an-tip-h', head));
        rows.forEach(function (r) { var li = el('p', 'an-tip-r'), d = el('i'); d.style.background = r[1]; li.appendChild(d); li.appendChild(el('span', '', r[0])); li.appendChild(el('b', '', r[2])); t.appendChild(li); });
        if (total !== undefined) { var tl = el('p', 'an-tip-r an-tip-t'); tl.appendChild(el('span', '', 'Total')); tl.appendChild(el('b', '', total)); t.appendChild(tl); }
        t.classList.add('on');
        var w = t.offsetWidth, W = wrap.clientWidth;
        t.style.left = Math.max(4, Math.min(W - w - 4, x - w / 2)) + 'px'; t.style.top = Math.max(0, y - t.offsetHeight - 12) + 'px';
      },
      hide: function () { t.classList.remove('on'); }
    };
  }
  // A smooth curve through the points (Catmull-Rom turned into cubic Béziers), so a line chart does not look like a saw.
  function smooth(xy) {
    if (xy.length < 3) return 'M' + xy.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join(' L');
    var d = 'M' + xy[0][0].toFixed(1) + ' ' + xy[0][1].toFixed(1);
    for (var i = 0; i < xy.length - 1; i++) {
      var p0 = xy[i - 1] || xy[i], p1 = xy[i], p2 = xy[i + 1], p3 = xy[i + 2] || p2, t = 0.18;
      d += ' C' + (p1[0] + (p2[0] - p0[0]) * t).toFixed(1) + ' ' + (p1[1] + (p2[1] - p0[1]) * t).toFixed(1) + ',' + (p2[0] - (p3[0] - p1[0]) * t).toFixed(1) + ' ' + (p2[1] - (p3[1] - p1[1]) * t).toFixed(1) + ',' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
    }
    return d;
  }
  function gradient(id, color, a0, a1) {
    var g = svg('linearGradient', { id: id, x1: 0, y1: 0, x2: 0, y2: 1 });
    g.appendChild(svg('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': a0 })); g.appendChild(svg('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': a1 })); return g;
  }
  // One drawer for every "per day" chart: a scale with grid lines, stacked bars that grow in, four dates and a tooltip (series = [key, colour, name]).
  // On a phone the drawing is 340 wide instead of 640, so its text stays readable instead of shrinking with the screen.
  function stackedBars(rows, series, aria, weekly) {
    var narrow = window.innerWidth < 640, W = narrow ? 340 : 720, H = narrow ? 170 : 210, FS = narrow ? 11 : 11, max = 1, id = 'bars' + (++uid);
    rows.forEach(function (r) { var t = 0; series.forEach(function (c) { t += r[c[0]]; }); max = Math.max(max, t); });
    var top = niceMax(max), padL = 10 + String(top).length * FS * 0.6, padR = 4, padT = 10, plotH = H - padT;
    var wrap = el('div', 'an-plot'), tip = tipBox(wrap), s = svg('svg', { viewBox: '0 0 ' + W + ' ' + (H + 24), class: 'an-chart w-full', role: 'img', 'aria-label': aria });
    var defs = svg('defs'); series.forEach(function (c, k) { defs.appendChild(gradient(id + k, c[1], 1, 0.82)); }); s.appendChild(defs);
    [0, 0.5, 1].forEach(function (f) {
      var y = H - f * plotH;
      s.appendChild(svg('line', { x1: padL, x2: W - padR, y1: y, y2: y, stroke: f ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.16)', 'stroke-dasharray': f ? '3 5' : '0' }));
      var v = top * f; if (v % 1) return;
      var t = svg('text', { x: padL - 8, y: y + 3.5, fill: 'rgba(255,255,255,.42)', 'font-size': FS, 'text-anchor': 'end' }); t.textContent = fmt(v); s.appendChild(t);
    });
    var bw = (W - padL - padR) / rows.length;
    rows.forEach(function (r, i) {
      var g = svg('g', { class: 'an-col', style: '--i:' + i }), x = padL + i * bw, y = H, total = 0;
      g.appendChild(svg('rect', { x: x, y: padT, width: bw, height: plotH, class: 'an-hit' }));
      series.forEach(function (c, k) {
        var h = (r[c[0]] / top) * plotH; total += r[c[0]]; if (h <= 0) return; y -= h;
        g.appendChild(svg('rect', { x: x + bw * 0.16, y: y, width: Math.max(bw * 0.68, 1), height: Math.max(h - 0.5, 0.5), fill: 'url(#' + id + k + ')', rx: Math.min(bw * 0.22, 3), class: 'an-seg' }));
      });
      var sy = y;
      function show() {
        var k = s.clientWidth / W;
        tip.show((x + bw / 2) * k, sy * k, (weekly ? 'Week of ' : '') + longDay(r.label), series.map(function (c) { return [c[2], c[1], fmt(r[c[0]])]; }), series.length > 2 ? fmt(total) : undefined);
      }
      g.addEventListener('pointerenter', show); g.addEventListener('pointerdown', show); g.addEventListener('pointerleave', tip.hide);
      s.appendChild(g);
    });
    var seen = {};
    [0, 1 / 3, 2 / 3, 1].forEach(function (f) {
      var i = Math.round(f * (rows.length - 1)); if (seen[i] || !rows[i].label) return; seen[i] = 1;
      var first = i === 0, last = i === rows.length - 1;
      var t = svg('text', { x: first ? padL : last ? W - padR : padL + (i + 0.5) * bw, y: H + 18, fill: 'rgba(255,255,255,.42)', 'font-size': FS, 'text-anchor': first ? 'start' : last ? 'end' : 'middle' }); t.textContent = shortDay(rows[i].label); s.appendChild(t);
    });
    wrap.insertBefore(s, wrap.firstChild); return wrap;
  }
  // With the Vane profile among the chosen channels, what it gathered is its own segment at the bottom of each bar; likes, replies and reposts above it are the other networks.
  function barSeries(rows, split) {
    if (!split) return [['likes', COLORS[0], 'Likes'], ['replies', COLORS[1], 'Replies'], ['reposts', COLORS[2], 'Reposts']];
    return [['vane', VANE_COLOR, 'On Vane'], ['oLikes', COLORS[0], 'Likes'], ['oReplies', COLORS[1], 'Replies'], ['oReposts', COLORS[2], 'Reposts']]
      .filter(function (x) { return x[0] === 'vane' || rows.some(function (r) { return r[x[0]] > 0; }); });
  }
  function barChart(daily, days, split) {
    var rows = bucket(daily, days);
    return stackedBars(rows, barSeries(rows, split), 'Reactions per day', days > 90);
  }
  // A tiny smooth area under a KPI number (values = one number per day or week).
  function spark(values, color) {
    var W = 120, H = 34, P = 3, lo = Math.min.apply(null, values), hi = Math.max.apply(null, values), span = Math.max(hi - lo, 1), id = 'spk' + (++uid);
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none', class: 'an-spark', 'aria-hidden': 'true' });
    var xy = values.map(function (v, i) { return [P + (values.length > 1 ? i / (values.length - 1) : 0.5) * (W - 2 * P), hi === lo ? H / 2 : H - P - ((v - lo) / span) * (H - 2 * P)]; });
    var defs = svg('defs'); defs.appendChild(gradient(id, color, 0.35, 0)); s.appendChild(defs);
    var d = smooth(xy);
    s.appendChild(svg('path', { d: d + ' L' + xy[xy.length - 1][0].toFixed(1) + ' ' + H + ' L' + xy[0][0].toFixed(1) + ' ' + H + ' Z', fill: 'url(#' + id + ')' }));
    s.appendChild(svg('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' }));
    return s;
  }
  // A ring split into shares. Hover a slice and the middle shows its name and number.
  function donut(items, unit) {
    var R = 46, C = 2 * Math.PI * R, total = items.reduce(function (t, x) { return t + x.value; }, 0), wrap = el('div', 'an-donut');
    var s = svg('svg', { viewBox: '0 0 120 120', role: 'img', 'aria-label': unit }), mid = el('div', 'an-donut-mid'), big = el('b', '', fmt(total)), cap = el('span', '', unit);
    mid.appendChild(big); mid.appendChild(cap);
    s.appendChild(svg('circle', { cx: 60, cy: 60, r: R, fill: 'none', stroke: 'rgba(255,255,255,.06)', 'stroke-width': 13 }));
    var off = 0, gap = items.length > 1 ? 2.4 : 0;
    items.forEach(function (x) {
      if (!x.value) return;
      var len = x.value / total * C, c = svg('circle', { cx: 60, cy: 60, r: R, fill: 'none', stroke: x.color, 'stroke-width': 13, 'stroke-linecap': 'butt', 'stroke-dasharray': Math.max(len - gap, 0.5).toFixed(2) + ' ' + C.toFixed(2), 'stroke-dashoffset': (-off).toFixed(2), transform: 'rotate(-90 60 60)', class: 'an-slice' });
      off += len;
      c.addEventListener('pointerenter', function () { big.textContent = fmt(x.value); cap.textContent = x.label + ' · ' + Math.round(x.value / total * 100) + '%'; });
      c.addEventListener('pointerleave', function () { big.textContent = fmt(total); cap.textContent = unit; });
      s.appendChild(c);
    });
    wrap.appendChild(s); wrap.appendChild(mid); return wrap;
  }
  // An interactive area for one number over time (followers): grid, smooth line, and a marker with a tooltip under the pointer.
  function line(points, color) {
    var W = 560, H = 150, PL = 38, PR = 8, PT = 10, PB = 8, narrow = window.innerWidth < 640; if (narrow) { W = 340; H = 130; PL = 30; }
    var vals = points.map(function (p) { return p.followers; }), lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = Math.max((hi - lo) * 0.12, 1); lo -= pad; hi += pad; var span = hi - lo, id = 'ln' + (++uid);
    var wrap = el('div', 'an-plot'), tip = tipBox(wrap), s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'an-chart w-full', role: 'img', 'aria-label': 'Followers by day' });
    var defs = svg('defs'); defs.appendChild(gradient(id, color, 0.34, 0)); s.appendChild(defs);
    [0, 0.5, 1].forEach(function (f) {
      var y = H - PB - f * (H - PT - PB), v = Math.round(lo + span * f);
      s.appendChild(svg('line', { x1: PL, x2: W - PR, y1: y, y2: y, stroke: 'rgba(255,255,255,' + (f ? '.07' : '.14') + ')', 'stroke-dasharray': f ? '3 5' : '0' }));
      var t = svg('text', { x: PL - 7, y: y + 3.5, fill: 'rgba(255,255,255,.42)', 'font-size': 10.5, 'text-anchor': 'end' }); t.textContent = fmt(v); s.appendChild(t);
    });
    var t0 = Date.parse(points[0].day), t1 = Date.parse(points[points.length - 1].day);
    var xy = points.map(function (p) { return [PL + ((Date.parse(p.day) - t0) / Math.max(t1 - t0, 1)) * (W - PL - PR), H - PB - ((p.followers - lo) / span) * (H - PT - PB)]; });
    var d = smooth(xy);
    s.appendChild(svg('path', { d: d + ' L' + xy[xy.length - 1][0].toFixed(1) + ' ' + (H - PB) + ' L' + xy[0][0].toFixed(1) + ' ' + (H - PB) + ' Z', fill: 'url(#' + id + ')' }));
    s.appendChild(svg('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'an-draw', pathLength: 1 }));
    var end = xy[xy.length - 1], endDot = svg('circle', { cx: end[0].toFixed(1), cy: end[1].toFixed(1), r: 3.6, fill: color, stroke: '#0b0b0d', 'stroke-width': 2 }); s.appendChild(endDot);
    var cross = svg('line', { y1: PT, y2: H - PB, stroke: 'rgba(255,255,255,.22)', 'stroke-dasharray': '3 3', class: 'an-cross' }), mark = svg('circle', { r: 4.6, fill: color, stroke: '#0b0b0d', 'stroke-width': 2, class: 'an-cross' }); s.appendChild(cross); s.appendChild(mark);
    function at(ev) {
      var r = s.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * W, k = 0, best = 1e9;
      xy.forEach(function (q, i) { var dx = Math.abs(q[0] - x); if (dx < best) { best = dx; k = i; } });
      var q = xy[k], f = r.width / W; cross.setAttribute('x1', q[0]); cross.setAttribute('x2', q[0]); mark.setAttribute('cx', q[0]); mark.setAttribute('cy', q[1]); s.classList.add('is-hover');
      tip.show(q[0] * f, q[1] * f, longDay(points[k].day), [['Followers', color, fmt(points[k].followers)]]);
    }
    s.addEventListener('pointermove', at); s.addEventListener('pointerdown', at); s.addEventListener('pointerleave', function () { s.classList.remove('is-hover'); tip.hide(); });
    wrap.insertBefore(s, wrap.firstChild); return wrap;
  }
  function legend(series) {
    var l = el('div', 'flex flex-wrap gap-4 text-xs text-white/55');
    series.forEach(function (c) { var i = el('span', 'inline-flex items-center gap-1.5' + (c[0] === 'vane' ? ' font-semibold text-white' : '')); var d = el('span', 'h-2.5 w-2.5 rounded-sm'); d.style.background = c[1]; i.appendChild(d); i.appendChild(document.createTextNode(c[2])); l.appendChild(i); });
    return l;
  }
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function countUp(node, to) {
    if (still || typeof to !== 'number' || to % 1 || to < 2 || to > 1e7) return;
    var t0 = performance.now(), dur = 650; node.textContent = '0';
    (function tick(now) { var k = Math.min((now - t0) / dur, 1), e = 1 - Math.pow(1 - k, 3); node.textContent = fmt(Math.round(to * e)); if (k < 1) requestAnimationFrame(tick); })(t0);
  }
  function stat(label, value, sub, dl, sp) {
    var c = el('div', 'an-kpi glass-d rounded-2xl p-4'), lab = el('p', 'an-kpi-l');
    if (sp) { var dot = el('i', 'an-kpi-dot'); dot.style.background = sp.color; lab.appendChild(dot); }
    lab.appendChild(document.createTextNode(label)); c.appendChild(lab);
    var v = el('p', 'an-kpi-v', fmt(value)); c.appendChild(v); countUp(v, value);
    if (sub) c.appendChild(el('p', 'an-kpi-s', sub));
    if (dl) {
      var kind = /emerald/.test(dl.cls) ? 'up' : /rose/.test(dl.cls) ? 'down' : 'flat', row = el('p', 'an-kpi-d'); row.title = 'Compared with the previous period of the same length';
      var pill = el('span', 'an-delta ' + kind, (dl.text.charAt(0) === '+' ? '▲ ' : dl.text.charAt(0) === '-' ? '▼ ' : '') + dl.text.replace(/^[+-]/, '')); row.appendChild(pill); row.appendChild(el('span', 'an-kpi-vs', 'vs prev.'));
      c.appendChild(row);
    }
    if (sp && sp.values.length > 1) c.appendChild(spark(sp.values, sp.color));
    return c;
  }
  // Change against the period just before: a percentage, "new" when there was nothing before, nothing at all when both are empty. `invert`: down is good (failed posts).
  function delta(now, prev, invert) {
    if (prev === undefined || prev === null) return null;
    if (!prev) return now ? { text: 'new', cls: 'text-white/55' } : null;
    var pct = Math.round(((now - prev) / prev) * 100);
    if (!pct) return { text: '0%', cls: 'text-white/45' };
    return { text: (pct > 0 ? '+' : '') + pct + '%', cls: (invert ? pct < 0 : pct > 0) ? 'text-emerald-300' : 'text-rose-300' };
  }
  var avgOf = function (t) { return t && t.posts ? Math.round(((t.likes + t.replies + t.reposts) / t.posts) * 10) / 10 : 0; };
  function colorOfType(type) { if (type === 'vane') return VANE_COLOR; var c = S.d.channels.find(function (x) { return x.type === type; }); return c ? colorOf(c.id) : COLORS[Object.keys(LABEL).indexOf(type) % COLORS.length]; }
  function colorOf(id) { var ch = S.d.channels.find(function (c) { return c.id === id; }); if (ch && ch.type === 'vane') return VANE_COLOR; var i = S.d.channels.findIndex(function (c) { return c.id === id; }); return COLORS[(i < 0 ? 0 : i) % COLORS.length]; }
  function netTag(p) { var t = el('span', 'inline-flex items-center gap-1.5 text-xs text-white/55'); var d = el('span', 'h-2 w-2 rounded-full'); d.style.background = colorOf(p.channel_id); t.appendChild(d); t.appendChild(document.createTextNode((LABEL[p.type] || p.type) + ' · ' + p.channel)); return t; }
  function postRow(p) {
    var r = el('div', 'an-post glass-d flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl p-3 sm:p-4'); r.style.setProperty('--c', colorOf(p.channel_id));
    var left = el('div', 'min-w-0 flex-1 basis-60');
    left.appendChild(el('p', 'line-clamp-2 break-words text-sm', p.content.replace(/\s+/g, ' ')));
    var meta = el('div', 'mt-1 flex flex-wrap items-center gap-x-3 text-xs text-white/45'); meta.appendChild(netTag(p)); meta.appendChild(el('span', '', new Date(p.sent_at * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })));
    if (p.media === 'video') meta.appendChild(el('span', '', 'Video'));
    if (p.outside) { var out = el('span', 'text-white/35', 'posted outside Vane'); out.title = 'Published in the network\u2019s own app. Vane reads its public numbers.'; meta.appendChild(out); }
    if (p.stage === null) meta.appendChild(el('span', 'text-white/35', 'numbers appear 1 hour after publishing'));
    left.appendChild(meta); r.appendChild(left);
    var nums = el('div', 'flex gap-4 text-sm tabular-nums text-white/75');
    [['views', p.views], ['likes', p.likes], ['replies', p.replies], ['reposts', p.reposts]].forEach(function (x) { var c = el('div', 'text-center'); c.appendChild(el('p', 'font-medium', fmt(x[1]))); c.appendChild(el('p', 'text-[10px] uppercase tracking-wide text-white/40', x[0])); nums.appendChild(c); });
    r.appendChild(nums);
    if (S.d && S.d.pro && p.stage !== null) {
      var g = el('button', 'btn btn-ghost btn-sm', 'Growth'); g.type = 'button'; var panel = null;
      g.addEventListener('click', function () {
        if (panel) { panel.remove(); panel = null; g.textContent = 'Growth'; return; }
        panel = el('div', 'basis-full w-full border-t border-white/10 pt-3 text-sm text-white/50', 'Loading…'); r.appendChild(panel); g.textContent = 'Hide';
        fetch('/api/analytics/post?id=' + encodeURIComponent(p.id) + WSQ, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (x) { return x.json(); }).then(function (j) { if (panel) growthPanel(panel, j); }).catch(function () { if (panel) panel.textContent = 'Could not load the growth of this post.'; });
      });
      r.appendChild(g);
    }
    return r;
  }
  function growthPanel(panel, j) {
    panel.textContent = '';
    if (!j || !j.ok || !j.stages.length) { panel.textContent = 'Not enough snapshots yet. They are taken 1 hour, 24 hours, 7 days and 30 days after publishing.'; return; }
    var max = 1; j.stages.forEach(function (x) { max = Math.max(max, (x.likes || 0) + (x.replies || 0) + (x.reposts || 0)); });
    panel.appendChild(el('p', 'mb-2 text-xs uppercase tracking-wide text-white/40', 'Reactions after…'));
    j.stages.forEach(function (x) {
      var total = (x.likes || 0) + (x.replies || 0) + (x.reposts || 0), row = el('div', 'mb-1.5 flex items-center gap-3 text-xs tabular-nums');
      row.appendChild(el('span', 'w-16 shrink-0 text-white/55', STAGES[x.stage] || ('stage ' + x.stage)));
      var bar = el('div', 'h-2 flex-1 overflow-hidden rounded-full bg-white/10'), fill = el('div', 'h-full rounded-full bg-sky-300/80'); fill.style.width = Math.max(total / max * 100, total ? 3 : 0) + '%'; bar.appendChild(fill); row.appendChild(bar);
      row.appendChild(el('span', 'w-44 shrink-0 text-right text-white/65', fmt(x.likes) + ' likes · ' + fmt(x.replies) + ' replies · ' + fmt(x.reposts) + ' reposts' + (x.views ? ' · ' + fmt(x.views) + ' views' : '')));
      panel.appendChild(row);
    });
  }
  function empty(text) { return el('div', 'glass-d rounded-2xl p-6 text-center text-sm text-white/55', text); }
  function section(title, hint) { var h = el('div', 'flex items-baseline justify-between gap-3'); h.appendChild(el('h2', 'text-sm font-semibold uppercase tracking-wide text-white/50', title)); if (hint) h.appendChild(el('span', 'text-xs text-white/35', hint)); return h; }

  // ── tabs
  // The card that is about Vane itself: what the profile gathered in the period, against the one before, and how it went day by day.
  function vaneCard(d, rows) {
    var t = d.totals, pv = d.prev || null;
    var vr = function (x) { return (x.vane_likes || 0) + (x.vane_replies || 0) + (x.vane_reposts || 0); };
    var all = t.likes + t.replies + t.reposts, now = vr(t), dl = pv ? delta(now, vr(pv)) : null;
    var c = el('div', 'an-vane rounded-2xl p-4 sm:p-5'), row = el('div', 'flex flex-wrap items-center justify-between gap-4');
    var left = el('div', 'min-w-0 flex-1 basis-60'), lab = el('p', 'an-kpi-l an-vane-l'); var dot = el('i', 'an-kpi-dot'); dot.style.background = VANE_COLOR; lab.appendChild(dot); lab.appendChild(document.createTextNode('On Vane · your profile')); left.appendChild(lab);
    var big = el('div', 'mt-2 flex flex-wrap items-baseline gap-3'); big.appendChild(el('p', 'an-big', fmt(now))); big.appendChild(el('span', 'text-sm text-white/55', 'reactions'));
    if (dl) { var kind = /emerald/.test(dl.cls) ? 'up' : /rose/.test(dl.cls) ? 'down' : 'flat'; var pill = el('span', 'an-delta ' + kind, (dl.text.charAt(0) === '+' ? '▲ ' : dl.text.charAt(0) === '-' ? '▼ ' : '') + dl.text.replace(/^[+-]/, '')); pill.title = 'Compared with the previous period of the same length'; big.appendChild(pill); big.appendChild(el('span', 'an-kpi-vs', 'vs prev.')); }
    left.appendChild(big);
    left.appendChild(el('p', 'mt-2 text-sm text-white/70', t.vane_posts ? (t.vane_likes || 0) + ' likes · ' + (t.vane_replies || 0) + ' replies · ' + (t.vane_reposts || 0) + ' reposts, from ' + t.vane_posts + (t.vane_posts === 1 ? ' post' : ' posts') + ' on Vane' : 'No posts on your Vane profile in this period yet.'));
    if (all && now) left.appendChild(el('p', 'mt-1 text-xs text-white/45', Math.round(now / all * 100) + '% of all the reactions you got in this period came from Vane.'));
    var pr = d.vane;
    if (pr) {
      var ps = el('div', 'mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm');
      var pstat = function (label, value, sub) { var x = el('span', 'inline-flex items-baseline gap-1.5'); x.appendChild(el('span', 'text-white/55', label)); x.appendChild(el('span', 'font-semibold tabular-nums text-white', fmt(value))); if (sub) x.appendChild(el('span', 'text-xs text-emerald-300', sub)); return x; };
      ps.appendChild(pstat('Followers', pr.followers, pr.newFollowers ? '+' + pr.newFollowers + ' in ' + d.days + ' days' : ''));
      ps.appendChild(pstat('Profile visitors', pr.visitors, pr.newVisitors ? pr.newVisitors + ' new' : ''));
      left.appendChild(ps);
    }
    row.appendChild(left);
    var values = rows.map(function (r) { return r.vane; });
    if (values.length > 1 && values.some(function (v) { return v > 0; })) {
      var right = el('div', 'an-vane-spark'); right.appendChild(spark(values, VANE_COLOR)); right.appendChild(el('p', 'mt-1 text-right text-[11px] text-white/40', 'Vane reactions ' + (d.days > 90 ? 'per week' : 'per day'))); row.appendChild(right);
    }
    c.appendChild(row); return c;
  }
  // A KPI tile says how much of its number is Vane's, in Vane's colour, right under the number.
  function markVane(tile, n) {
    var v = tile.querySelector('.an-kpi-v'); if (!v) return;
    var p = el('p', 'an-kpi-s an-vane-n'), dot = el('i', 'an-kpi-dot'); dot.style.background = VANE_COLOR; p.appendChild(dot); p.appendChild(document.createTextNode(fmt(n) + ' on Vane')); v.parentNode.insertBefore(p, v.nextSibling);
  }

  function renderOverview() {
    var d = S.d, root = $('tab-overview'); root.textContent = '';
    if (!d.selected.length) {
      var none = empty(d.channels.length ? 'None of your networks gives numbers back yet (results: Vane profile, Bluesky, Mastodon, Dev.to). ' : 'Pick at least one network above to see its numbers.');
      if (d.channels.length) { var go = el('a', 'text-white underline underline-offset-4', 'See what Vane did for them in Activity →'); go.href = '#activity'; none.appendChild(go); }
      root.appendChild(none); return;
    }
    var t = d.totals, pv = d.prev, avg = t.posts ? avgOf(t) : null;
    var rows = bucket(d.daily, d.days), sr = function (f) { return rows.map(f); };
    var SP = { Posts: { color: '#c4b5fd', values: sr(function (r) { return r.posts; }) }, Views: { color: '#f9a8d4', values: sr(function (r) { return r.views; }) }, Likes: { color: COLORS[0], values: sr(function (r) { return r.likes; }) }, Replies: { color: COLORS[1], values: sr(function (r) { return r.replies; }) }, Reposts: { color: COLORS[2], values: sr(function (r) { return r.reposts; }) }, 'Per post': { color: '#fdba74', values: sr(function (r) { return r.posts ? Math.round((r.likes + r.replies + r.reposts) / r.posts * 10) / 10 : 0; }) } };
    var split = d.channels.some(function (c) { return c.type === 'vane' && d.selected.indexOf(c.id) >= 0; });
    var VANE_OF = { Posts: t.vane_posts, Likes: t.vane_likes, Replies: t.vane_replies, Reposts: t.vane_reposts };
    var g = el('div', 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6'); [['Posts', t.posts, pv && pv.posts], ['Views', t.views, pv && pv.views], ['Likes', t.likes, pv && pv.likes], ['Replies', t.replies, pv && pv.replies], ['Reposts', t.reposts, pv && pv.reposts], ['Per post', avg, pv && pv.posts ? avgOf(pv) : 0]].forEach(function (x, i) { var k = stat(x[0], x[1], x[0] === 'Per post' ? 'average reactions' : null, pv ? delta(x[1] || 0, x[2]) : null, SP[x[0]]); k.style.setProperty('--d', i * 50 + 'ms'); if (split && VANE_OF[x[0]] !== undefined) markVane(k, VANE_OF[x[0]] || 0); g.appendChild(k); });
    root.appendChild(g);
    if (split) root.appendChild(vaneCard(d, rows));
    var c = el('div', 'glass-d rounded-2xl p-4 sm:p-5'); var h = el('div', 'mb-3 flex flex-wrap items-center justify-between gap-2'); h.appendChild(el('p', 'text-sm font-medium', 'Reactions' + (d.days > 90 ? ' per week' : ' per day'))); h.appendChild(legend(barSeries(rows, split))); c.appendChild(h);
    if (t.posts) c.appendChild(barChart(d.daily, d.days, split)); else c.appendChild(el('p', 'py-8 text-center text-sm text-white/50', 'No published posts here in the last ' + d.days + ' days yet. Results show up an hour after a post goes out.'));
    root.appendChild(c);
    if (d.top.length) { var top = el('div', 'space-y-2'); top.appendChild(section('Best posts', 'by reactions')); d.top.forEach(function (p, i) { var row = postRow(p), rk = el('span', 'an-rank an-rank-' + (i + 1), String(i + 1)); row.insertBefore(rk, row.firstChild); top.appendChild(row); }); root.appendChild(top); }
    var more = el('div', 'text-center'); var all = el('a', 'text-sm text-white/55 underline underline-offset-4', 'All posts →'); all.href = '#posts'; more.appendChild(all); root.appendChild(more);
  }

  function toolbar() {
    var bar = el('div', 'flex flex-wrap items-center gap-2');
    var sel = el('select', 'field !w-auto !py-2 text-sm'); sel.setAttribute('aria-label', 'Sort'); SORTS.forEach(function (s) { var o = el('option', '', s[1]); o.value = s[0]; if (s[0] === S.sort) o.selected = true; sel.appendChild(o); });
    sel.addEventListener('change', function () { S.sort = sel.value; S.page = 1; store('sort', S.sort); load(); }); bar.appendChild(sel);
    var q = el('input', 'field !w-auto min-w-0 flex-1 !py-2 text-sm'); q.type = 'search'; q.placeholder = S.d.pro ? 'Search in your posts' : 'Search is part of Pro'; q.value = S.q; q.disabled = !S.d.pro; q.setAttribute('aria-label', 'Search posts');
    var timer; q.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { S.q = q.value.trim(); S.page = 1; load(true); }, 350); }); bar.appendChild(q);
    if (S.d.pro && !TEAM) { var ex = el('a', 'btn btn-ghost btn-sm', 'Export CSV'); ex.href = '/api/analytics/export?days=' + S.d.days + '&channels=' + encodeURIComponent(S.d.selected.join(',')) + '&q=' + encodeURIComponent(S.q); ex.setAttribute('download', 'vane-analytics.csv'); bar.appendChild(ex); }
    return bar;
  }
  function renderPosts() {
    var d = S.d, root = $('tab-posts'); root.textContent = '';
    root.appendChild(toolbar());
    if (!d.selected.length) { root.appendChild(empty('Pick at least one network above.')); return; }
    if (!d.posts.length) { root.appendChild(empty(S.q ? 'Nothing matches this search.' : 'No published posts in this period yet.')); return; }
    d.posts.forEach(function (p) { root.appendChild(postRow(p)); });
    if (d.pro) {
      var pages = Math.max(1, Math.ceil(d.postsTotal / d.pageSize)), nav = el('div', 'flex items-center justify-between pt-1');
      var prev = el('button', 'btn btn-ghost btn-sm', 'Previous'); prev.disabled = d.page <= 1; prev.addEventListener('click', function () { S.page = d.page - 1; load(true); });
      var next = el('button', 'btn btn-ghost btn-sm', 'Next'); next.disabled = d.page >= pages; next.addEventListener('click', function () { S.page = d.page + 1; load(true); });
      nav.appendChild(prev); nav.appendChild(el('span', 'text-sm text-white/55', 'Page ' + d.page + ' of ' + pages + ' · ' + d.postsTotal + ' posts')); nav.appendChild(next); root.appendChild(nav);
    } else if (d.postsTotal > d.posts.length) {
      var n = el('p', 'text-center text-sm text-white/55', 'Free shows the ' + d.pageSize + ' posts of this selection. ' + (d.postsTotal - d.posts.length) + ' more are kept in Analytics Pro. '); var a = el('a', 'text-white underline underline-offset-4', 'Get Pro'); a.href = checkoutUrl(); n.appendChild(a); root.appendChild(n);
    }
  }

  // Pace over the period on screen and the next round number; a straight line, said as such ("~"), never a promise.
  function forecast(pts) {
    var p = el('p', 'mt-2 text-xs text-white/55'), a = pts[0], b = pts[pts.length - 1], span = (Date.parse(b.day) - Date.parse(a.day)) / 86400000, next = null;
    if (span < 3) { p.textContent = 'A forecast appears after a few more days of numbers.'; return p; }
    for (var i = 0; i < MILESTONES.length; i++) if (MILESTONES[i] > b.followers) { next = MILESTONES[i]; break; }
    if (!next) return p;
    var pace = (b.followers - a.followers) / span;
    if (pace <= 0) { p.textContent = 'No growth in this period, so no forecast for ' + next.toLocaleString() + '.'; return p; }
    var eta = Math.ceil((next - b.followers) / pace);
    p.textContent = '+' + (Math.round(pace * 10) / 10) + ' per day · ' + (eta > 730 ? 'more than 2 years to ' + next.toLocaleString() : '~' + eta + ' days to ' + next.toLocaleString() + ' (' + new Date(Date.now() + eta * 86400000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ')');
    return p;
  }
  function renderFollowers() {
    var d = S.d, root = $('tab-followers'); root.textContent = '';
    var chans = d.channels.filter(function (c) { return d.selected.indexOf(c.id) >= 0 && c.followers; });
    if (!chans.length) { root.appendChild(empty(d.selected.length ? 'Followers are tracked for your Vane profile, Bluesky, Mastodon and Telegram. Pick one of them above.' : 'Pick at least one network above.')); return; }
    var grid = el('div', 'grid gap-3 sm:grid-cols-2');
    chans.sort(function (a, b) { return (b.type === 'vane') - (a.type === 'vane'); });   // Vane first
    chans.forEach(function (n) {
      var c = el('div', n.type === 'vane' ? 'an-vane rounded-2xl p-4' : 'glass-d rounded-2xl p-4'), top = el('div', 'flex items-center gap-2'); var dot = el('span', 'h-2.5 w-2.5 rounded-full'); dot.style.background = colorOf(n.id); top.appendChild(dot); top.appendChild(el('p', 'min-w-0 flex-1 truncate text-sm font-medium', n.name)); top.appendChild(el('span', 'text-xs text-white/45', LABEL[n.type] || n.type)); c.appendChild(top);
      if (n.now === null) { c.appendChild(el('p', 'mt-3 text-sm text-white/50', 'The first number appears after the next daily check.')); grid.appendChild(c); return; }
      var delta = n.first === null ? 0 : n.now - n.first, row = el('div', 'mt-3 flex items-baseline gap-2'); row.appendChild(el('p', 'text-3xl font-semibold tabular-nums', fmt(n.now))); row.appendChild(el('p', 'text-sm tabular-nums ' + (delta > 0 ? 'text-emerald-300' : delta < 0 ? 'text-rose-300' : 'text-white/45'), (delta > 0 ? '+' : '') + delta + ' in ' + d.days + ' days')); c.appendChild(row);
      if (d.pro) { var pts = d.series.filter(function (p) { return p.channel_id === n.id; }); if (pts.length > 1) { var w = el('div', 'mt-3'); w.appendChild(line(pts, colorOf(n.id))); var ax = el('div', 'flex justify-between text-[11px] text-white/35'); ax.appendChild(el('span', '', shortDay(pts[0].day))); ax.appendChild(el('span', '', shortDay(pts[pts.length - 1].day))); w.appendChild(ax); c.appendChild(w); c.appendChild(forecast(pts)); } else c.appendChild(el('p', 'mt-3 text-xs text-white/45', 'The chart appears after two daily checks.')); }
      if (n.type === 'vane') c.appendChild(el('p', 'mt-2 text-xs text-white/40', 'The people who follow your Vane profile now. Earlier days are rebuilt from the dates they followed.'));
      grid.appendChild(c);
    });
    root.appendChild(grid);
    if (d.pro && !TEAM) { var fx = el('a', 'btn btn-ghost btn-sm inline-flex', 'Export CSV'); fx.href = '/api/analytics/export?kind=followers&days=' + d.days + '&channels=' + encodeURIComponent(d.selected.join(',')); fx.setAttribute('download', 'vane-followers.csv'); root.appendChild(fx); }
    if (!d.pro) root.appendChild(lock('Followers growth charts are part of Analytics Pro', 'See how each network grows day by day, with up to 12 months of history.'));
  }

  function needInsights(cb) {
    var key = S.d.days + '|' + S.d.selected.join(',');
    if (S.insKey === key && S.ins) return cb(S.ins);
    fetch('/api/analytics/insights?days=' + S.d.days + '&channels=' + encodeURIComponent(S.d.selected.join(',')) + WSQ, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok) { S.ins = j; S.insKey = key; cb(j); } else cb(null); }).catch(function () { cb(null); });
  }
  // ── Insights: the few clear findings about your own posts, each with the number of posts it rests on and how far to trust it
  var TRUST = { low: ['Low trust', 'bg-amber-400/15 text-amber-300'], medium: ['Moderate trust', 'bg-sky-400/15 text-sky-300'], high: ['High trust', 'bg-emerald-400/15 text-emerald-300'] };
  function pct(x) { var p = Math.round(x * 100); return p === 0 ? 'as usual' : (p > 0 ? '+' : '') + p + '%'; }
  // ── Ideas under the insights: reuse what worked (saved as DRAFTS only) and a plan for next week
  function slotText(at, tz) { try { return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at * 1000)); } catch (e) { return new Date(at * 1000).toUTCString(); } }
  function renderIdeas(root) {
    if (TEAM) return;   // 'worth using again' is built from the signed-in person's OWN account, never the team owner's, and it saves drafts: not for a member's view
    var wrap = el('div', 'space-y-3'); root.appendChild(wrap);
    fetch('/api/analytics/suggestions', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok || S.tab !== 'insights') return;
      if (j.ideas.length) {
        wrap.appendChild(el('p', 'pt-2 text-sm font-semibold', 'Worth using again'));
        j.ideas.forEach(function (d) {
          var c = el('div', 'glass-d space-y-3 rounded-2xl p-4 sm:p-5');
          var where = d.channels.map(function (x) { return (LABEL[x.type] || x.type) + ' · ' + x.name; }).join(', ');
          c.appendChild(el('p', 'text-sm font-medium', d.kind === 'repackage'
            ? 'Your ' + (LABEL[d.network] || d.network) + ' post got ' + pct(d.lift) + ' against your usual and never went to ' + where
            : 'A post from ' + Math.floor((Date.now() / 1000 - d.sentAt) / 86400) + ' days ago got ' + pct(d.lift) + ' against your usual and was not repeated. Bring it back on ' + where));
          c.appendChild(el('p', 'whitespace-pre-line rounded-xl bg-white/[0.04] p-3 text-sm text-white/70', d.text));
          if (d.trimmed) c.appendChild(el('p', 'text-xs text-amber-300', 'Shortened to fit the shortest of these networks. Check it before you post.'));
          var row = el('div', 'flex flex-wrap items-center gap-3'), btn = el('button', 'btn btn-white btn-sm', 'Save as draft'), msg = el('span', 'text-sm text-white/55');
          btn.type = 'button';
          btn.addEventListener('click', function () {
            btn.disabled = true; msg.textContent = '';
            fetch('/api/analytics/suggestions', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: d.kind, postId: d.postId }) })
              .then(function (r) { return r.json(); }).then(function (x) {
                if (x && x.ok) { msg.className = 'text-sm text-emerald-300'; msg.textContent = x.already ? 'This draft already exists.' : 'Saved as a draft. Nothing is scheduled: open it in Vane to review and pick a time.'; }
                else { btn.disabled = false; msg.className = 'text-sm text-rose-300'; msg.textContent = (x && x.error) || 'Could not save the draft.'; }
              }).catch(function () { btn.disabled = false; msg.className = 'text-sm text-rose-300'; msg.textContent = 'Could not save the draft.'; });
          });
          row.appendChild(btn); row.appendChild(msg); c.appendChild(row); wrap.appendChild(c);
        });
      }
      var p = j.plan;
      if (p && (p.slots.length || p.gaps.length || p.hints.length)) {
        var box = el('div', 'glass-d space-y-3 rounded-2xl p-4 sm:p-5'); box.appendChild(el('p', 'text-sm font-semibold', 'Next week'));
        if (p.slots.length) {
          box.appendChild(el('p', 'text-xs font-semibold uppercase tracking-wide text-white/40', p.personal ? 'Best free slots, from your own results (' + p.timeZone + ')' : 'Sensible free slots (not enough results for your own yet, ' + p.timeZone + ')'));
          var ul = el('ul', 'flex flex-wrap gap-2'); p.slots.forEach(function (x) { ul.appendChild(el('li', 'rounded-lg bg-white/[0.06] px-2.5 py-1 text-sm tabular-nums', slotText(x.at, p.timeZone))); }); box.appendChild(ul);
        }
        if (p.hints.length) { box.appendChild(el('p', 'text-xs font-semibold uppercase tracking-wide text-white/40', 'What has clearly worked')); p.hints.forEach(function (h) { box.appendChild(el('p', 'text-sm text-white/70', h)); }); }
        if (p.gaps.length) { box.appendChild(el('p', 'text-xs font-semibold uppercase tracking-wide text-white/40', 'Quiet networks')); p.gaps.forEach(function (g) { box.appendChild(el('p', 'text-sm text-white/70', (LABEL[g.channel.type] || g.channel.type) + ' · ' + g.channel.name + ': ' + (g.days === null ? 'no post through Vane yet' : 'nothing for ' + g.days + ' days'))); }); }
        box.appendChild(el('p', 'text-xs text-white/40', 'Ask Claude to write the posts and schedule them as a series, or write them yourself. Nothing is scheduled for you.'));
        wrap.appendChild(box);
      }
    }).catch(function () { /* the insights above stand on their own */ });
  }
  function renderInsights() {
    var root = $('tab-insights'); root.textContent = '';
    if (!S.d.pro) { root.appendChild(lock('What clearly works in your posts', 'Get the few differences in your own posts that are real, not luck: times, formats and topics, each with the number of posts it rests on.')); return; }
    if (!S.d.selected.length) { root.appendChild(empty('Pick at least one network above.')); return; }
    root.appendChild(el('p', 'text-sm text-white/45', 'Loading…'));
    needInsights(function (j) {
      root.textContent = '';
      var f = j && j.findings;
      if (!f) { root.appendChild(empty('Insights could not be loaded. Try again in a moment.')); return; }
      root.appendChild(el('p', 'text-sm text-white/45', 'Each post is compared with the usual result of its own network, one day after publishing. Time zone: ' + f.timeZone + '.'));
      if (!f.enough) {
        var box = el('div', 'glass-d rounded-2xl p-5'); box.appendChild(el('p', 'text-sm font-medium', 'Not enough posts with results yet'));
        box.appendChild(el('p', 'mt-1 text-sm text-white/60', f.note));
        var bar = el('div', 'mt-3 h-2 overflow-hidden rounded-full bg-white/10'), fill = el('div', 'h-full rounded-full bg-sky-300/80'); fill.style.width = Math.min(100, Math.round(f.measured / f.need * 100)) + '%'; bar.appendChild(fill); box.appendChild(bar);
        box.appendChild(el('p', 'mt-1.5 text-xs text-white/40', f.measured + ' of ' + f.need + ' posts. Telegram does not share results, so its posts do not count.'));
        root.appendChild(box); renderIdeas(root); return;
      }
      if (!f.insights.length) root.appendChild(empty(f.note));
      f.insights.forEach(function (i) {
        var c = el('div', 'glass-d space-y-3 rounded-2xl p-4 sm:p-5'), head = el('div', 'flex flex-wrap items-center justify-between gap-2');
        head.appendChild(el('p', 'text-base font-semibold', i.title));
        var t = TRUST[i.confidence] || TRUST.low; head.appendChild(el('span', 'rounded px-2 py-0.5 text-[11px] font-semibold uppercase ' + t[1], t[0]));
        c.appendChild(head);
        var nums = el('div', 'grid grid-cols-2 gap-3 text-sm');
        [[pct(i.lift), 'these ' + i.n + ' posts, against your usual'], [pct(i.restLift), 'the other ' + i.nRest + ' posts']].forEach(function (x) { var b = el('div', 'rounded-xl bg-white/[0.04] p-3'); b.appendChild(el('p', 'text-xl font-semibold tabular-nums', x[0])); b.appendChild(el('p', 'mt-0.5 text-xs text-white/45', x[1])); nums.appendChild(b); });
        c.appendChild(nums);
        c.appendChild(el('p', 'text-sm leading-relaxed text-white/70', i.suggestion));
        if (i.evidence.length) {
          var ev = el('div', 'space-y-1.5 border-t border-white/[0.08] pt-3'); ev.appendChild(el('p', 'text-xs font-semibold uppercase tracking-wide text-white/40', 'The posts behind it'));
          i.evidence.forEach(function (e) { ev.appendChild(el('p', 'truncate text-sm text-white/55', (LABEL[e.type] || e.type) + ' · ' + e.reactions + ' reactions · ' + e.snippet.replace(/\s+/g, ' '))); });
          c.appendChild(ev);
        }
        root.appendChild(c);
      });
      if (f.insights.length) root.appendChild(el('p', 'text-xs leading-relaxed text-white/40', f.note));
      renderIdeas(root);
    });
  }
  function renderCompare() {
    var root = $('tab-compare'); root.textContent = '';
    if (!S.d.pro) { root.appendChild(lock('Compare your networks', 'See which network brings the most reactions per post, side by side, and where your effort pays off.')); return; }
    root.appendChild(el('p', 'text-sm text-white/45', 'Loading…'));
    needInsights(function (j) {
      root.textContent = '';
      if (!j || !j.compare.length) { root.appendChild(empty('Nothing to compare yet. Publish through two or more networks and numbers will appear here.')); return; }
      var best = 0; j.compare.forEach(function (c) { c.avg = c.posts ? c.reactions / c.posts : 0; best = Math.max(best, c.avg); });
      var box = el('div', 'glass-d space-y-4 rounded-2xl p-4 sm:p-5'); box.appendChild(el('p', 'text-sm font-medium', 'Average reactions per post, last ' + j.days + ' days'));
      j.compare.slice().sort(function (a, b) { return b.avg - a.avg; }).forEach(function (c) {
        var r = el('div'), top = el('div', 'flex items-baseline justify-between gap-3 text-sm'); var l = el('span', 'min-w-0 truncate', (LABEL[c.type] || c.type) + ' · ' + c.name); top.appendChild(l); top.appendChild(el('span', 'tabular-nums text-white/75', (Math.round(c.avg * 10) / 10) + ' per post')); r.appendChild(top);
        var bar = el('div', 'mt-1.5 h-2.5 overflow-hidden rounded-full bg-white/10'), fill = el('div', 'h-full rounded-full'); fill.style.width = (best ? Math.max(c.avg / best * 100, 2) : 0) + '%'; fill.style.background = colorOf(c.channel_id); bar.appendChild(fill); r.appendChild(bar);
        r.appendChild(el('p', 'mt-1 text-xs text-white/40', c.posts + ' posts · ' + fmt(c.reactions) + ' reactions' + (c.views ? ' · ' + fmt(c.views) + ' views' : ''))); box.appendChild(r);
      });
      root.appendChild(box);
    });
  }
  function renderTimes() {
    var root = $('tab-times'); root.textContent = '';
    if (!S.d.pro) { root.appendChild(lock('Best day and time to publish', 'See which weekdays and hours bring the most reactions, based on your own posts.')); return; }
    if (!S.d.selected.length) { root.appendChild(empty('Pick at least one network above.')); return; }
    root.appendChild(el('p', 'text-sm text-white/45', 'Loading…'));
    needInsights(function (j) {
      root.textContent = '';
      if (!j || !j.best.grid.length || !j.best.grid.some(function (r) { return r.some(function (c) { return c.n; }); })) { root.appendChild(empty('Not enough posts with results yet. Best times need a few published posts.')); return; }
      var max = 0; j.best.grid.forEach(function (r) { r.forEach(function (c) { max = Math.max(max, c.avg); }); });
      if (j.best.top.length) { var tp = el('div', 'glass-d rounded-2xl p-4 sm:p-5'); tp.appendChild(el('p', 'text-sm font-medium', 'Your best slots')); var ul = el('ul', 'mt-3 space-y-2 text-sm text-white/75'); j.best.top.forEach(function (x, ri) { var li = el('li', 'flex items-center gap-3'); li.appendChild(el('span', 'an-rank', String(ri + 1))); li.appendChild(el('span', 'min-w-0', DAYS[x.day] + ' ' + pad(x.slot * 3) + '–' + pad(x.slot * 3 + 3) + ' · ' + x.avg + ' reactions per post (' + x.n + ' posts)')); ul.appendChild(li); }); tp.appendChild(ul); root.appendChild(tp); }
      var c = el('div', 'glass-d rounded-2xl p-4 sm:p-5'); c.appendChild(el('p', 'text-sm font-medium', 'Average reactions per post')); c.appendChild(el('p', 'mb-3 text-xs text-white/40', 'Time zone: ' + j.timeZone + '. Brighter is better; empty cells have no posts.'));
      var scroll = el('div', 'overflow-x-auto'), grid = el('div', 'grid min-w-[300px] gap-1'); grid.style.gridTemplateColumns = '2.5rem repeat(8, minmax(0, 1fr))';
      grid.appendChild(el('div')); for (var h = 0; h < 8; h++) grid.appendChild(el('div', 'text-center text-[10px] text-white/40', pad(h * 3)));
      DAYS.forEach(function (name, di) {
        grid.appendChild(el('div', 'flex items-center text-xs text-white/50', name));
        for (var si = 0; si < 8; si++) { var cell = j.best.grid[di][si], b = el('div', 'flex h-9 items-center justify-center rounded-md text-[11px] tabular-nums'); if (cell.n) { b.style.background = 'rgba(125,211,252,' + (0.12 + 0.75 * (max ? cell.avg / max : 0)).toFixed(2) + ')'; b.style.color = (max && cell.avg / max > 0.55) ? '#04121c' : 'rgba(255,255,255,.8)'; b.textContent = String(cell.avg); b.title = DAYS[di] + ' ' + pad(si * 3) + '–' + pad(si * 3 + 3) + ': ' + cell.avg + ' per post, ' + cell.n + ' posts'; } else b.style.background = 'rgba(255,255,255,.04)'; grid.appendChild(b); }
      });
      scroll.appendChild(grid); c.appendChild(scroll); c.appendChild(heatLegend('125,211,252')); root.appendChild(c);
    });
  }
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };

  // ── Activity: what Vane published for you, on EVERY network (no numbers from the networks needed)
  function needActivity(cb) {
    var key = S.days + '|' + (S.actSel ? S.actSel.join(',') : 'all');
    if (S.actKey === key && S.act) return cb(S.act);
    fetch('/api/analytics/activity?days=' + S.days + (S.actSel ? '&channels=' + encodeURIComponent(S.actSel.join(',')) : ''), { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok) { S.act = j; S.actKey = key; cb(j); } else cb(null); }).catch(function () { cb(null); });
  }
  function legendOf(pairs) {
    var l = el('div', 'flex flex-wrap gap-4 text-xs text-white/55');
    pairs.forEach(function (c) { var i = el('span', 'inline-flex items-center gap-1.5'); var d = el('span', 'h-2.5 w-2.5 rounded-sm'); d.style.background = c[1]; i.appendChild(d); i.appendChild(document.createTextNode(c[0])); l.appendChild(i); });
    return l;
  }
  var RED = '#fca5a5';
  function actRows(daily, days) {
    var byDay = {}; daily.forEach(function (r) { byDay[r.day] = r; });
    var today = Math.floor(Date.now() / 86400000), step = days > 90 ? 7 : 1, rows = [];
    for (var i = days - 1; i >= 0; i -= step) {
      var agg = { label: '', sent: 0, failed: 0, vane: 0, ext: 0 };
      for (var k = 0; k < step && i - k >= 0; k++) { var day = new Date((today - (i - k)) * 86400000).toISOString().slice(0, 10); if (k === 0) agg.label = day; var r = byDay[day]; if (r) { agg.sent += r.sent; agg.failed += r.failed; agg.vane += r.vane || 0; } }
      agg.ext = agg.sent - agg.vane;
      rows.push(agg);
    }
    return rows;
  }
  // With the Vane profile among the chosen channels the bar is split: what happened inside Vane (blue, at the bottom), the other networks, failures.
  function actSeries(split) {
    return split ? [['vane', VANE_COLOR, 'On Vane'], ['ext', COLORS[1], 'Other networks'], ['failed', RED, 'Failed']] : [['sent', COLORS[1], 'Published'], ['failed', RED, 'Failed']];
  }
  function activityBars(daily, days, split) {
    return stackedBars(actRows(daily, days), actSeries(split), 'Posts per day', days > 90);
  }
  function barRows(title, items, ring) {
    var box = el('div', 'glass-d rounded-2xl p-4 sm:p-5'); box.appendChild(el('p', 'text-sm font-medium', title));
    var best = 0, sum = 0; items.forEach(function (x) { best = Math.max(best, x.value); sum += x.value; });
    var body = el('div', ring && sum && items.length > 1 ? 'an-split mt-4' : 'mt-4'), list = el('div', 'space-y-4');
    if (ring && sum && items.length > 1) body.appendChild(donut(items, ring));
    items.forEach(function (x) {
      var r = el('div'), top = el('div', 'flex items-baseline justify-between gap-3 text-sm'); top.appendChild(el('span', 'min-w-0 flex-1 truncate', x.label)); top.appendChild(el('span', 'shrink-0 whitespace-nowrap tabular-nums text-white/75', x.text)); r.appendChild(top);
      var bar = el('div', 'mt-1.5 h-2.5 overflow-hidden rounded-full bg-white/10'), fill = el('div', 'an-fill h-full rounded-full'); fill.style.width = (best ? Math.max(x.value / best * 100, x.value ? 2 : 0) : 0) + '%'; fill.style.background = x.color; bar.appendChild(fill); r.appendChild(bar);
      if (x.sub) r.appendChild(el('p', 'mt-1 text-xs text-white/40', x.sub)); list.appendChild(r);
    });
    body.appendChild(list); box.appendChild(body);
    return box;
  }
  function habitHeat(grid, tz) {
    var max = 0, sum = 0; grid.forEach(function (r) { r.forEach(function (v) { max = Math.max(max, v); sum += v; }); });
    var c = el('div', 'glass-d rounded-2xl p-4 sm:p-5'); c.appendChild(el('p', 'text-sm font-medium', 'When you publish')); c.appendChild(el('p', 'mb-3 text-xs text-white/40', 'Number of posts by weekday and hour. Time zone: ' + tz + '. This is about your habits; Best times shows what works.'));
    if (!sum) { c.appendChild(el('p', 'py-6 text-center text-sm text-white/50', 'No published posts in this period.')); return c; }
    var scroll = el('div', 'overflow-x-auto'), g = el('div', 'grid min-w-[300px] gap-1'); g.style.gridTemplateColumns = '2.5rem repeat(8, minmax(0, 1fr))';
    g.appendChild(el('div')); for (var h = 0; h < 8; h++) g.appendChild(el('div', 'text-center text-[10px] text-white/40', pad(h * 3)));
    DAYS.forEach(function (name, di) {
      g.appendChild(el('div', 'flex items-center text-xs text-white/50', name));
      for (var si = 0; si < 8; si++) { var n = grid[di][si], b = el('div', 'flex h-9 items-center justify-center rounded-md text-[11px] tabular-nums'); if (n) { b.style.background = 'rgba(134,239,172,' + (0.12 + 0.75 * n / max).toFixed(2) + ')'; b.style.color = n / max > 0.55 ? '#04170c' : 'rgba(255,255,255,.8)'; b.textContent = String(n); b.title = DAYS[di] + ' ' + pad(si * 3) + '–' + pad(si * 3 + 3) + ': ' + n + ' posts'; } else b.style.background = 'rgba(255,255,255,.04)'; g.appendChild(b); }
    });
    scroll.appendChild(g); c.appendChild(scroll); c.appendChild(heatLegend('134,239,172')); return c;
  }
  function heatLegend(rgb) {
    var l = el('div', 'an-heat-legend'); l.appendChild(el('span', '', 'Fewer'));
    [0.12, 0.3, 0.5, 0.7, 0.87].forEach(function (a) { var b = el('span', 'an-heat-sw'); b.style.background = 'rgba(' + rgb + ',' + a + ')'; l.appendChild(b); });
    l.appendChild(el('span', '', 'More')); return l;
  }
  var human = function (sec) { return sec < 60 ? sec + ' s' : sec < 3600 ? Math.round(sec / 60) + ' min' : (Math.round(sec / 360) / 10) + ' h'; };
  function reliability(a) {
    var c = el('div', 'glass-d rounded-2xl p-4 sm:p-5'), pu = a.punctuality; c.appendChild(el('p', 'text-sm font-medium', 'Reliability'));
    if (pu.n) {
      var pct = pu.onTimePct, tone = pct >= 95 ? '#6ee7b7' : pct >= 80 ? '#fcd34d' : '#fda4af', row = el('div', 'mt-3 flex items-center gap-4');
      var big = el('p', 'an-big', pct + '%'); big.style.color = tone; row.appendChild(big);
      var tx = el('div', 'min-w-0'); tx.appendChild(el('p', 'text-sm text-white/75', 'of posts went out within 2 minutes of the scheduled time.')); tx.appendChild(el('p', 'mt-0.5 text-xs text-white/45', 'The slowest 5% waited ' + human(pu.p95Sec) + '.'));
      row.appendChild(tx); c.appendChild(row);
      var bar = el('div', 'an-meter mt-3'), fill = el('div'); fill.style.width = pct + '%'; fill.style.background = tone; bar.appendChild(fill); c.appendChild(bar);
    } else c.appendChild(el('p', 'mt-1 text-sm text-white/65', 'No published posts in this period.'));
    if (!a.failures.length) { c.appendChild(el('p', 'mt-3 text-sm text-emerald-300', 'No failed posts in this period.')); return c; }
    c.appendChild(el('p', 'mb-1 mt-4 text-xs uppercase tracking-wide text-white/40', 'Why posts failed'));
    var ul = el('ul', 'space-y-1.5 text-sm text-white/70');
    a.failures.forEach(function (f) { var li = el('li', 'flex items-baseline gap-3'); li.appendChild(el('span', 'w-8 shrink-0 text-right tabular-nums text-rose-300', f.count + '×')); li.appendChild(el('span', 'min-w-0 break-words', f.reason)); ul.appendChild(li); });
    c.appendChild(ul); return c;
  }
  function renderActivity() {
    var root = $('tab-activity'); root.textContent = '';
    if (!S.d.channels.length) { root.appendChild(empty('No networks connected yet. Connect one in Vane Post and what Vane publishes for you shows up here.')); return; }
    root.appendChild(el('p', 'text-sm text-white/45', 'Loading…'));
    needActivity(function (a) {
      if (S.tab !== 'activity') return;
      root.textContent = '';
      if (!a) { root.appendChild(empty('Could not load the activity. Try again in a moment.')); return; }
      var t = a.totals, pv = a.prev, total = t.sent + t.failed, rate = total ? Math.round(t.sent / total * 100) : null;
      root.appendChild(el('p', 'text-sm text-white/45', 'What Vane published for you on every network, including the ones that give no numbers back, and what happened inside Vane itself (your profile).'));
      var g = el('div', 'grid grid-cols-2 gap-3 lg:grid-cols-4');
      var ar = actRows(a.daily, a.days);
      var split = a.channels.some(function (c) { return c.type === 'vane' && a.selected.indexOf(c.id) >= 0; });
      g.appendChild(stat('Published', t.sent, split ? t.vane + ' on Vane · ' + (t.sent - t.vane) + ' on other networks' : null, delta(t.sent, pv.sent), { color: COLORS[1], values: ar.map(function (r) { return r.sent; }) }));
      g.appendChild(stat('Failed', t.failed, rate === null ? null : rate + '% went through', delta(t.failed, pv.failed, true), { color: RED, values: ar.map(function (r) { return r.failed; }) }));
      g.appendChild(stat('In the queue', a.upcoming, 'waiting to go out'));
      g.appendChild(stat('Streak', a.streak.current, 'days in a row · best ' + a.streak.longest + ' · ' + a.streak.activeDays + ' active days'));
      root.appendChild(g);
      var c = el('div', 'glass-d rounded-2xl p-4 sm:p-5'), h = el('div', 'mb-3 flex flex-wrap items-center justify-between gap-2'); h.appendChild(el('p', 'text-sm font-medium', 'Posts' + (a.days > 90 ? ' per week' : ' per day'))); h.appendChild(legendOf(actSeries(split).map(function (x) { return [x[2], x[1]]; }))); c.appendChild(h);
      if (total) c.appendChild(activityBars(a.daily, a.days, split)); else c.appendChild(el('p', 'py-8 text-center text-sm text-white/50', 'Nothing was published on these networks in the last ' + a.days + ' days.'));
      root.appendChild(c);
      if (a.byNetwork.length) root.appendChild(barRows('By network', a.byNetwork.map(function (n) { return { label: LABEL[n.type] || n.type, value: n.sent, text: n.sent + ' published' + (n.failed ? ' · ' + n.failed + ' failed' : ''), color: colorOfType(n.type) }; }), 'published'));
      if (!a.pro) { root.appendChild(lock('When you publish, why posts fail, how punctual Vane is', 'See your posting habits by weekday and hour, the most common reasons posts fail, how close to the scheduled minute they go out, and every channel side by side. Up to 12 months of history.')); return; }
      root.appendChild(habitHeat(a.habits, a.timeZone));
      root.appendChild(reliability(a));
      if (a.byChannel.length) root.appendChild(barRows('By channel', a.byChannel.map(function (n) { return { label: (LABEL[n.type] || n.type) + ' · ' + n.name, value: n.sent, text: n.sent + ' published' + (n.failed ? ' · ' + n.failed + ' failed' : ''), sub: n.sent ? Math.round(n.media / n.sent * 100) + '% with media' : '', color: colorOf(n.channel_id) }; }), 'published'));
      var ex = el('a', 'btn btn-ghost btn-sm inline-flex', 'Export CSV'); ex.href = '/api/analytics/export?kind=activity&days=' + a.days + '&channels=' + encodeURIComponent(a.selected.join(',')); ex.setAttribute('download', 'vane-activity.csv'); root.appendChild(ex);
    });
  }
  function actChips(box, chip) {
    var d = S.d, all = d.channels.map(function (c) { return c.id; }), cur = (S.actSel || all).filter(function (id) { return all.indexOf(id) >= 0; });
    if (!cur.length) cur = all;
    if (d.channels.length > 1) box.appendChild(chip('All', cur.length === all.length, function () { S.actSel = null; refreshAct(); }));
    d.channels.forEach(function (c) {
      var on = cur.indexOf(c.id) >= 0;
      var b = chip((LABEL[c.type] || c.type) + ' · ' + c.name, on, function () { var x = cur.slice(), i = x.indexOf(c.id); if (i >= 0) { if (x.length === 1) return; x.splice(i, 1); } else x.push(c.id); S.actSel = x.length === all.length ? null : x; refreshAct(); }, false);
      if (on) { var dot = el('span', 'mr-1.5 inline-block h-2 w-2 rounded-full align-middle'); dot.style.background = colorOf(c.id); b.insertBefore(dot, b.firstChild); }
      box.appendChild(b);
    });
  }
  function refreshAct() { renderChips(); renderTab(); }

  // ── Formats: which traits of your own posts go with more reactions
  function renderFormats() {
    var root = $('tab-formats'); root.textContent = '';
    if (!S.d.pro) { root.appendChild(lock('What works better in your posts', 'Compare posts with and without media, short and long ones, with a link, with hashtags or a question, by the reactions they get.')); return; }
    if (!S.d.selected.length) { root.appendChild(empty('Pick at least one network above.')); return; }
    root.appendChild(el('p', 'text-sm text-white/45', 'Loading…'));
    needInsights(function (j) {
      root.textContent = '';
      var f = j && j.formats;
      if (!f || f.n < 5) { root.appendChild(empty('Not enough posts with results yet. Formats need at least 5 posts that already have their numbers (' + (f ? f.n : 0) + ' so far).')); return; }
      root.appendChild(el('p', 'text-sm text-white/45', 'Average reactions per post, last ' + j.days + ' days, ' + f.n + ' posts with numbers. This shows what happened with your own posts, not why: a trait with only a few posts proves little.'));
      var grid = el('div', 'grid gap-3 sm:grid-cols-2');
      f.groups.forEach(function (gr) {
        var best = 0; gr.rows.forEach(function (r) { if (r.n >= 3) best = Math.max(best, r.avg); });
        var card = el('div', 'glass-d space-y-3 rounded-2xl p-4'); card.appendChild(el('p', 'text-sm font-medium', gr.title));
        var top = 0; gr.rows.forEach(function (r) { top = Math.max(top, r.avg); });
        gr.rows.forEach(function (r) {
          var few = r.n < 3, row = el('div', few ? 'opacity-60' : ''), head = el('div', 'flex items-baseline justify-between gap-3 text-sm'), l = el('span', 'min-w-0 truncate', r.label);
          if (!few && best && r.avg === best && gr.rows.length > 1) l.appendChild(el('span', 'ml-2 rounded bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-300', 'Best'));
          head.appendChild(l); head.appendChild(el('span', 'tabular-nums text-white/75', r.avg + ' per post')); row.appendChild(head);
          var bar = el('div', 'mt-1.5 h-2 overflow-hidden rounded-full bg-white/10'), fill = el('div', 'h-full rounded-full bg-sky-300/80'); fill.style.width = (top ? Math.max(r.avg / top * 100, r.avg ? 2 : 0) : 0) + '%'; bar.appendChild(fill); row.appendChild(bar);
          row.appendChild(el('p', 'mt-1 text-xs text-white/40', r.n + (r.n === 1 ? ' post' : ' posts') + (few ? ' · too few to tell' : ''))); card.appendChild(row);
        });
        grid.appendChild(card);
      });
      root.appendChild(grid);
    });
  }


  // ── Deep dive: records, calendar, momentum, cross-posts, hashtags, words, length, engagement, links (lib/analyticsdeep.ts)
  function needDeep(cb) {
    var key = S.d.days + '|' + S.d.selected.join(',');
    if (S.deepKey === key && S.deep) return cb(S.deep);
    fetch('/api/analytics/deep?days=' + S.d.days + '&channels=' + encodeURIComponent(S.d.selected.join(',')) + WSQ, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok) { S.deep = j; S.deepKey = key; cb(j); } else cb(null); }).catch(function () { cb(null); });
  }
  function dCard(title, sub) { var c = el('div', 'glass-d an-deep rounded-2xl p-4 sm:p-5'); c.appendChild(el('p', 'text-sm font-medium', title)); if (sub) c.appendChild(el('p', 'mt-0.5 text-xs text-white/40', sub)); return c; }
  var dDate = function (d) { var t = new Date(d + 'T12:00:00Z'); return t.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
  function stat(label, value, sub) { var b = el('div', 'an-dstat'); b.appendChild(el('p', 'text-[11px] uppercase tracking-wide text-white/40', label)); b.appendChild(el('p', 'mt-1 text-xl font-semibold tabular-nums', value)); if (sub) b.appendChild(el('p', 'mt-0.5 truncate text-xs text-white/45', sub)); return b; }
  function deepRecords(j) {
    var r = j.records, c = dCard('Records', 'The best of the last ' + j.days + ' days, with the numbers posts have now.');
    var g = el('div', 'mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4');
    g.appendChild(stat('Best day', r.bestDay ? fmt(r.bestDay.score) : '–', r.bestDay ? dDate(r.bestDay.day) + ' · reactions' : 'no reactions yet'));
    g.appendChild(stat('Best week', r.bestWeek ? fmt(r.bestWeek.score) : '–', r.bestWeek ? 'from ' + dDate(r.bestWeek.from) : ''));
    g.appendChild(stat('Posting streak', r.streak.current + (r.streak.current === 1 ? ' day' : ' days'), 'longest: ' + r.streak.best + (r.streak.best === 1 ? ' day' : ' days')));
    g.appendChild(stat('Active days', String(r.activeDays), r.posts + ' posts in ' + j.days + ' days'));
    c.appendChild(g);
    if (r.bestPost) {
      var b = el('div', 'an-dbest mt-4 rounded-xl p-3');
      var h = el('div', 'flex items-center justify-between gap-3 text-xs text-white/50'); h.appendChild(el('span', '', 'Best post · ' + (LABEL[r.bestPost.type] || r.bestPost.type) + ' · ' + new Date(r.bestPost.sent_at * 1000).toLocaleDateString())); h.appendChild(el('span', 'font-semibold tabular-nums text-emerald-300', fmt(r.bestPost.score) + ' reactions')); b.appendChild(h);
      b.appendChild(el('p', 'mt-1.5 line-clamp-3 whitespace-pre-line text-sm text-white/80', r.bestPost.content));
      c.appendChild(b);
    }
    return c;
  }
  function deepCalendar(j) {
    var c = dCard('Reactions calendar', 'Every day of the period; brighter is more reactions. Time zone: ' + j.timeZone + '.');
    var by = {}, max = 0; j.calendar.forEach(function (d) { by[d.day] = d; max = Math.max(max, d.score); });
    var today = new Date(), end = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()), start = end - (j.days - 1) * 86400000;
    start -= ((new Date(start).getUTCDay() + 6) % 7) * 86400000;   // start on a Monday
    var weeks = Math.ceil((end - start) / 86400000 / 7) + 1;
    var scroll = el('div', 'mt-3 overflow-x-auto pb-1'), grid = el('div', 'an-cal'); grid.style.gridTemplateColumns = "repeat(" + weeks + ", 14px)";
    for (var w = 0; w < weeks; w++) for (var d = 0; d < 7; d++) {
      var t = start + (w * 7 + d) * 86400000, key = new Date(t).toISOString().slice(0, 10), x = by[key], cell = el('span', 'an-cal-d');
      cell.style.gridColumn = String(w + 1); cell.style.gridRow = String(d + 1);
      if (t > end) cell.style.visibility = 'hidden';
      else if (x) { cell.style.background = x.score ? 'rgba(134,239,172,' + (0.18 + 0.8 * x.score / (max || 1)).toFixed(2) + ')' : 'rgba(125,211,252,.22)'; cell.title = dDate(key) + ': ' + x.posts + (x.posts === 1 ? ' post, ' : ' posts, ') + x.score + ' reactions'; }
      else cell.title = dDate(key) + ': no posts';
      grid.appendChild(cell);
    }
    scroll.appendChild(grid); c.appendChild(scroll);
    c.appendChild(legendOf([['Posted, no reactions yet', 'rgba(125,211,252,.4)'], ['Reactions', 'rgba(134,239,172,.9)'], ['No posts', 'rgba(255,255,255,.06)']]));
    return c;
  }
  function deepMomentum(m) {
    var c = dCard('How fast posts collect reactions', m.posts + ' posts that already have their 30-day number. Median share of the final reactions.');
    if (m.posts < 3) { c.appendChild(el('p', 'mt-3 text-sm text-white/50', 'Needs at least 3 posts that are 30 days old with reactions.')); return c; }
    var row = el('div', 'an-mom mt-4');
    m.at.concat([{ stage: 4, share: 100 }]).forEach(function (x) {
      var col = el('div', 'an-mom-c'), bar = el('div', 'an-mom-b'), fill = el('div', 'an-mom-f'); fill.style.height = Math.max(x.share, 2) + '%'; bar.appendChild(fill); col.appendChild(el('p', 'text-sm font-semibold tabular-nums', x.share + '%')); col.appendChild(bar); col.appendChild(el('p', 'text-xs text-white/45', STAGES[x.stage])); row.appendChild(col);
    });
    c.appendChild(row);
    var day = m.at.filter(function (x) { return x.stage === 2; })[0];
    if (day) c.appendChild(el('p', 'mt-3 text-sm text-white/65', day.share >= 80 ? 'Your posts get almost everything in the first day: reply early, the window is short.' : day.share >= 50 ? 'Most reactions come within a day, but posts keep growing for a week.' : 'Your posts keep growing long after the first day: evergreen content works for you.'));
    return c;
  }
  function deepCross(x) {
    var c = dCard('Same post, different networks', x.groups + ' posts sent to two or more networks, compared at 24 hours.');
    if (!x.groups) { c.appendChild(el('p', 'mt-3 text-sm text-white/50', 'Send one post to two networks at once and the winner shows up here.')); return c; }
    c.appendChild(barRows('', x.nets.map(function (n) { return { label: LABEL[n.type] || n.type, value: n.played ? n.wins / n.played : 0, text: n.wins + ' of ' + n.played + ' won', sub: 'gets ' + n.share + '% of the reactions of the same post on average', color: colorOfType(n.type) }; })).lastChild);
    return c;
  }
  function liftList(title, sub, rows, emptyText) {
    var c = dCard(title, sub);
    if (!rows.length) { c.appendChild(el('p', 'mt-3 text-sm text-white/50', emptyText)); return c; }
    var ul = el('ul', 'mt-3 space-y-1.5');
    rows.forEach(function (r) {
      var li = el('li', 'flex items-center gap-3 text-sm');
      li.appendChild(el('span', 'min-w-0 flex-1 truncate', r.term));
      li.appendChild(el('span', 'text-xs tabular-nums text-white/40', r.n + ' posts · ' + r.avg));
      li.appendChild(el('span', 'an-lift ' + (r.lift > 0 ? 'is-up' : r.lift < 0 ? 'is-down' : ''), (r.lift > 0 ? '+' : '') + r.lift + '%'));
      ul.appendChild(li);
    });
    c.appendChild(ul); return c;
  }
  function deepLength(rows) {
    var c = dCard('Length sweet spot', 'Average reactions at 24 hours by number of characters.');
    if (!rows.length) { c.appendChild(el('p', 'mt-3 text-sm text-white/50', 'No posts with numbers yet.')); return c; }
    var max = 0, best = null; rows.forEach(function (r) { max = Math.max(max, r.avg); if (r.n >= 3 && (!best || r.avg > best.avg)) best = r; });
    var bars = el('div', 'an-len mt-4');
    rows.forEach(function (r) { var col = el('div', 'an-len-c' + (best === r ? ' is-best' : '') + (r.n < 3 ? ' is-few' : '')), b = el('div', 'an-len-b'); b.style.height = (max ? Math.max(r.avg / max * 100, r.n ? 3 : 0) : 0) + '%'; b.title = r.from + (r.to === null ? '+' : '–' + r.to) + ' characters: ' + r.avg + ' per post, ' + r.n + ' posts'; col.appendChild(b); col.appendChild(el('span', 'an-len-l', r.to === null ? r.from + '+' : String(r.from))); bars.appendChild(col); });
    c.appendChild(bars);
    if (best) c.appendChild(el('p', 'mt-3 text-sm text-white/65', 'Best so far: ' + best.from + (best.to === null ? '+ ' : '–' + best.to + ' ') + 'characters, ' + best.avg + ' reactions per post (' + best.n + ' posts).'));
    return c;
  }
  function deepEngagement(rows) {
    var c = dCard('Engagement by channel', 'Reactions per post for every 100 followers, so a small channel is not judged by its size. Replies = share of reactions that are replies.');
    if (!rows.length) { c.appendChild(el('p', 'mt-3 text-sm text-white/50', 'No posts with numbers yet.')); return c; }
    var t = el('table', 'mt-3 w-full text-left text-sm'), head = el('tr', 'text-xs text-white/40');
    ['Channel', 'Posts', 'Per post', 'Rate', 'Replies'].forEach(function (h, i) { head.appendChild(el('th', 'pb-2 font-normal' + (i ? ' text-right' : ''), h)); }); t.appendChild(head);
    rows.forEach(function (r) {
      var tr = el('tr', 'border-t border-white/[0.06]'), name = el('td', 'py-2 pr-2'), dot = el('span', 'mr-2 inline-block h-2 w-2 rounded-full align-middle'); dot.style.background = colorOf(r.channel_id); name.appendChild(dot); name.appendChild(document.createTextNode((LABEL[r.type] || r.type) + ' · ' + r.name)); tr.appendChild(name);
      tr.appendChild(el('td', 'py-2 text-right tabular-nums text-white/60', String(r.posts)));
      tr.appendChild(el('td', 'py-2 text-right tabular-nums', String(r.perPost)));
      tr.appendChild(el('td', 'py-2 text-right tabular-nums ' + (r.rate === null ? 'text-white/30' : 'text-emerald-300'), r.rate === null ? '–' : r.rate + '%'));
      tr.appendChild(el('td', 'py-2 text-right tabular-nums text-white/60', r.replyShare + '%'));
      t.appendChild(tr);
    });
    var sc = el('div', 'overflow-x-auto'); sc.appendChild(t); c.appendChild(sc); return c;
  }
  function deepLinks(rows) {
    var c = dCard('Links people clicked', 'Tracked links in your posts (switch on click counts in the editor).');
    if (!rows.length) { c.appendChild(el('p', 'mt-3 text-sm text-white/50', 'No clicks on tracked links in this period.')); return c; }
    c.appendChild(barRows('', rows.map(function (r) { var u = r.url.replace(/^https?:\/\/(www\.)?/, ''); return { label: u, value: r.clicks, text: fmt(r.clicks) + (r.clicks === 1 ? ' click' : ' clicks'), sub: r.network ? (LABEL[r.network] || r.network) : '', color: COLORS[3] }; })).lastChild);
    return c;
  }
  function renderDeep() {
    var root = $('tab-deep'); root.textContent = '';
    if (!S.d.selected.length) { root.appendChild(empty('Pick at least one network above.')); return; }
    root.appendChild(el('p', 'text-sm text-white/45', 'Loading…'));
    needDeep(function (j) {
      root.textContent = '';
      if (!j || !j.records) { root.appendChild(empty('Deep dive is not available right now. Please try again in a moment.')); return; }
      if (!j.records.posts) { root.appendChild(empty('No published posts in this period yet.')); return; }
      root.appendChild(deepRecords(j));
      root.appendChild(deepCalendar(j));
      if (!j.pro) { root.appendChild(lock('Go deeper with Analytics Pro', 'How fast posts collect reactions, which network wins the same post, hashtags and words that lift reactions, the length sweet spot, engagement per follower and the links people click.')); return; }
      var two = el('div', 'grid items-start gap-3 lg:grid-cols-2');
      two.appendChild(deepMomentum(j.momentum)); two.appendChild(deepCross(j.cross));
      two.appendChild(liftList('Hashtags that lift', 'Average reactions with the hashtag vs your usual post (2+ posts).', j.hashtags, 'Use the same hashtag in two or more posts to compare.'));
      two.appendChild(liftList('Words that lift', 'Words in posts that do better than usual (3+ posts). A hint, not a rule.', j.words, 'Not enough posts with numbers to compare words yet.'));
      root.appendChild(two);
      root.appendChild(deepLength(j.length));
      root.appendChild(deepEngagement(j.engagement));
      root.appendChild(deepLinks(j.links));
      root.appendChild(el('p', 'text-xs leading-relaxed text-white/40', 'Based on ' + j.sample + ' posts that have their 24-hour numbers. What happened with your own posts, not a law: small numbers prove little.'));
    });
  }

  // ── Telegram bot
  var LANG_NAME = { en: 'English', ru: 'Русский', uk: 'Українська', de: 'Deutsch' };
  var pollTimer = null;
  function api(method, body) { return fetch('/api/analytics/bot', { method: method, credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Something went wrong.' }; }); }); }
  function note(root, text, bad) { var n = root.querySelector('[data-note]'); if (n) { n.textContent = text; n.className = 'text-sm ' + (bad ? 'text-rose-300' : 'text-emerald-300'); } }
  function botCommands() {
    var c = el('div', 'glass-d rounded-2xl p-4 sm:p-5'); c.appendChild(el('p', 'text-sm font-medium', 'What the bot can do'));
    var ul = el('ul', 'mt-2 space-y-1 text-sm text-white/65');
    [['/stats', 'totals for 7 or 30 days (Pro: 90 days, 12 months)'], ['/top', 'the most popular post on each network'], ['/followers', 'followers now and change'], ['/digest', 'a summary right now'], ['/settings', 'switch alerts on and off'], ['/language', 'English, Русский, Українська, Deutsch (English by default)']].forEach(function (x) { var li = el('li'); li.appendChild(el('code', 'rounded bg-white/10 px-1.5 py-0.5 text-xs text-white', x[0])); li.appendChild(document.createTextNode(' ' + x[1])); ul.appendChild(li); });
    c.appendChild(ul); return c;
  }
  function renderBot() {
    var root = $('tab-bot'); root.textContent = ''; clearTimeout(pollTimer);
    root.appendChild(el('p', 'text-sm text-white/45', 'Loading…'));
    api('GET').then(function (j) {
      if (S.tab !== 'bot') return;
      root.textContent = '';
      if (!j || !j.ok) { root.appendChild(empty('Could not load the bot settings. Try again in a moment.')); return; }
      if (!j.configured) { var c0 = el('div', 'glass-d rounded-2xl p-6 text-center'); c0.appendChild(el('p', 'text-base font-semibold', 'Telegram bot is coming soon')); c0.appendChild(el('p', 'mx-auto mt-2 max-w-md text-sm leading-relaxed text-white/55', 'Results of your posts, follower news and digests will arrive in Telegram. It is being switched on.')); root.appendChild(c0); root.appendChild(botCommands()); return; }
      if (!j.linked) return botConnect(root, j);
      botSettings(root, j);
    }).catch(function () { root.textContent = ''; root.appendChild(empty('Could not load the bot settings.')); });
  }
  function botConnect(root, j) {
    var c = el('div', 'glass-d rounded-2xl p-5 sm:p-6');
    c.appendChild(el('p', 'text-base font-semibold', 'Get your numbers in Telegram'));
    var ul = el('ul', 'check mt-3 space-y-1.5 text-sm text-white/70');
    ['Results of every post after 24 hours', 'Follower milestones (100, 1 000, 10 000…)', 'Most popular post on each network on request', 'Pro: daily follower changes, hot post alerts, daily or weekly digests', 'Languages: English (default), Русский, Українська, Deutsch'].forEach(function (x) { ul.appendChild(el('li', '', x)); });
    c.appendChild(ul);
    var row = el('div', 'mt-5 flex flex-wrap items-center gap-3'), b = el('button', 'btn btn-white', 'Connect Telegram'); b.type = 'button'; row.appendChild(b); var st = el('p', 'text-sm text-white/55'); st.setAttribute('data-note', ''); row.appendChild(st); c.appendChild(row);
    b.addEventListener('click', function () {
      b.disabled = true;
      api('POST', { action: 'link' }).then(function (r) {
        b.disabled = false;
        if (!r.ok) { note(c, r.error || 'Something went wrong.', true); return; }
        b.textContent = 'Open Telegram'; var a = el('a', 'btn btn-white', 'Open Telegram'); a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; row.replaceChild(a, b);
        note(c, 'Press Start in Telegram. This page updates by itself.', false); st.className = 'text-sm text-white/55';
        var until = Date.now() + 15 * 60000;
        (function poll() { pollTimer = setTimeout(function () { if (S.tab !== 'bot' || Date.now() > until) return; api('GET').then(function (g) { if (g && g.ok && g.linked) renderBot(); else poll(); }).catch(poll); }, 3000); })();
      });
    });
    root.appendChild(c); root.appendChild(botCommands());
  }
  function botSettings(root, j) {
    var s = j.settings, pro = j.pro, c = el('div', 'glass-d rounded-2xl p-4 sm:p-5');
    var head = el('div', 'flex flex-wrap items-center justify-between gap-2'); head.appendChild(el('p', 'text-base font-semibold', 'Telegram is connected')); var tag = el('span', 'rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold uppercase text-emerald-300', 'Active'); head.appendChild(tag); c.appendChild(head);
    var status = el('p', 'mt-2 text-sm'); status.setAttribute('data-note', ''); c.appendChild(status);
    function save(patch) { var body = { action: 'save' }; Object.keys(patch).forEach(function (k) { body[k] = patch[k]; }); api('POST', body).then(function (r) { if (r && r.ok) { botSettings2(root, r); } else note(c, (r && r.error) || 'Could not save.', true); }); }
    function toggle(label, hint, key, on, locked) {
      var r = el('label', 'flex items-center justify-between gap-4 border-t border-white/[0.07] py-3 first:border-0' + (locked ? ' opacity-60' : ' cursor-pointer'));
      var l = el('div', 'min-w-0'); var t1 = el('p', 'text-sm font-medium', label); if (locked) t1.appendChild(el('span', 'ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white/55', 'Pro')); l.appendChild(t1); l.appendChild(el('p', 'mt-0.5 text-xs text-white/45', hint)); r.appendChild(l);
      var i = el('input', 'h-5 w-5 shrink-0 accent-white'); i.type = 'checkbox'; i.checked = !!on && !locked; i.disabled = !!locked; i.addEventListener('change', function () { var p = {}; p[key] = i.checked; save(p); }); r.appendChild(i); return r;
    }
    var list = el('div', 'mt-3');
    list.appendChild(toggle('Post results', 'When a post has its numbers after 24 hours.', 'results', s.results, false));
    list.appendChild(toggle('Follower milestones', 'When a network passes 100, 250, 500, 1 000 followers and so on.', 'milestones', s.milestones, false));
    list.appendChild(toggle('Daily follower changes', 'One message a day with the change on each network.', 'followers', s.followers, !pro));
    list.appendChild(toggle('Hot post alerts', 'When a post gets more reactions than the number below.', 'hot', s.hot, !pro));
    var th = el('div', 'flex items-center justify-between gap-4 border-t border-white/[0.07] py-3' + (pro ? '' : ' opacity-60')); var tl = el('div'); tl.appendChild(el('p', 'text-sm font-medium', 'Hot post threshold')); tl.appendChild(el('p', 'mt-0.5 text-xs text-white/45', 'Reactions = likes + replies + reposts.')); th.appendChild(tl);
    var ti = el('input', 'field !w-24 text-right'); ti.type = 'number'; ti.min = 1; ti.max = 100000; ti.value = s.hotThreshold; ti.disabled = !pro; ti.addEventListener('change', function () { var n = Number(ti.value); if (!n || n < 1) { ti.value = s.hotThreshold; return; } save({ hotThreshold: Math.floor(n) }); }); th.appendChild(ti); list.appendChild(th);
    var dg = el('div', 'flex items-center justify-between gap-4 border-t border-white/[0.07] py-3' + (pro ? '' : ' opacity-60')); var dl = el('div'); var dt = el('p', 'text-sm font-medium', 'Digest'); if (!pro) dt.appendChild(el('span', 'ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white/55', 'Pro')); dl.appendChild(dt); dl.appendChild(el('p', 'mt-0.5 text-xs text-white/45', 'A summary around 9:00 in your time zone. Weekly arrives on Monday.')); dg.appendChild(dl);
    var ds = el('select', 'field !w-auto !py-2 text-sm'); [['off', 'Off'], ['daily', 'Daily'], ['weekly', 'Weekly']].forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; if (o[0] === s.digest) op.selected = true; ds.appendChild(op); }); ds.disabled = !pro; ds.addEventListener('change', function () { save({ digest: ds.value }); }); dg.appendChild(ds); list.appendChild(dg);
    var lg = el('div', 'flex items-center justify-between gap-4 border-t border-white/[0.07] py-3'); var ll = el('div'); ll.appendChild(el('p', 'text-sm font-medium', 'Language: ' + (LANG_NAME[s.lang] || s.lang))); ll.appendChild(el('p', 'mt-0.5 text-xs text-white/45', 'Change it in the bot with /language (English, Русский, Українська, Deutsch).')); lg.appendChild(ll); list.appendChild(lg);
    c.appendChild(list);
    if (!pro) { var up = el('p', 'mt-3 text-sm text-white/55', 'Locked options are part of Analytics Pro. '); var ua = el('a', 'text-white underline underline-offset-4', 'Get Pro'); ua.href = checkoutUrl(); up.appendChild(ua); c.appendChild(up); }
    var acts = el('div', 'mt-4 flex flex-wrap gap-2');
    var test = el('button', 'btn btn-ghost btn-sm', 'Send a test message'); test.type = 'button'; test.addEventListener('click', function () { test.disabled = true; api('POST', { action: 'test' }).then(function (r) { test.disabled = false; note(c, r.ok ? 'Sent. Look in Telegram.' : (r.error || 'Could not send.'), !r.ok); }); });
    var off = el('button', 'btn btn-ghost btn-sm', 'Disconnect'); off.type = 'button'; off.addEventListener('click', function () { if (!window.confirm('Disconnect Telegram? You will stop getting messages.')) return; api('POST', { action: 'unlink' }).then(function () { renderBot(); }); });
    acts.appendChild(test); acts.appendChild(off); c.appendChild(acts);
    root.textContent = ''; root.appendChild(c); root.appendChild(botCommands());
  }
  function botSettings2(root, j) { botSettings(root, j); }

  function renderPlans() { var root = $('tab-plans'); root.textContent = ''; root.appendChild(plansTable(S.d.pro)); }

  // ── filters and tabs
  // Channel groups: a saved set of channels (one product's, say). Picking one selects exactly its channels; it is "on" while the selection equals it.
  S.groups = [];
  function renderGroups() {
    var gb = $('groupBar'); if (!gb || TEAM || !window.VaneGroups || !S.d) return;
    var all = S.d.channels.map(function (c) { return c.id; });
    var on = null;
    S.groups.forEach(function (g) {
      var ids = g.channelIds.filter(function (id) { return all.indexOf(id) >= 0; });
      if (ids.length && ids.length === S.d.selected.length && ids.every(function (id) { return S.d.selected.indexOf(id) >= 0; })) on = g.id;
    });
    gb.classList.toggle('hidden', !all.length || S.tab === 'plans' || S.tab === 'bot');
    VaneGroups.bar(gb, { groups: S.groups, channels: S.d.channels, activeId: on, allLabel: 'All channels',
      onPick: function (g) {
        var ids = g ? g.channelIds.filter(function (id) { return all.indexOf(id) >= 0; }) : all;
        if (!ids.length) return;
        S.sel = ids; store('sel', ids); S.actSel = g ? ids : null; S.page = 1; load();
      },
      onChange: function (gs) { S.groups = gs; renderGroups(); } });
  }
  function renderChips() {
    var d = S.d, box = $('chips'); box.textContent = ''; renderGroups();
    var usable = d.channels.filter(function (c) { return c.results || c.followers; });
    function chip(text, on, handler, disabled, title) {
      var b = el('button', 'max-w-full truncate rounded-full border px-3 py-1.5 text-[13px] transition sm:text-sm ' + (on ? 'border-white/40 bg-white/15 text-white' : 'border-white/10 text-white/55 hover:border-white/25 hover:text-white') + (disabled ? ' cursor-not-allowed opacity-40' : ''), text);
      b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false'); if (title) b.title = title; if (disabled) b.disabled = true; else b.addEventListener('click', handler); return b;
    }
    if (S.tab === 'activity') actChips(box, chip);
    else {
    if (usable.length > 1) box.appendChild(chip('All', d.selected.length === usable.length, function () { S.sel = usable.map(function (c) { return c.id; }); store('sel', S.sel); S.page = 1; load(); }));
    d.channels.forEach(function (c) {
      var ok = c.results || c.followers, on = d.selected.indexOf(c.id) >= 0;
      var b = chip((LABEL[c.type] || c.type) + ' · ' + c.name, on, function () {
        var cur = d.selected.slice(), i = cur.indexOf(c.id); if (i >= 0) { if (cur.length === 1) return; cur.splice(i, 1); } else cur.push(c.id);
        S.sel = cur; store('sel', cur); S.page = 1; load();
      }, !ok, ok ? '' : 'No numbers from this network yet. What Vane published there is in Activity.');
      if (on) { var dot = el('span', 'mr-1.5 inline-block h-2 w-2 rounded-full align-middle'); dot.style.background = colorOf(c.id); b.insertBefore(dot, b.firstChild); }
      box.appendChild(b);
    });
    }
    if (!d.channels.length) box.appendChild(el('p', 'text-sm text-white/55', 'No networks connected yet. Connect a network in Vane Post.'));
    var sel = $('range'); sel.textContent = '';
    (d.pro ? [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']] : [[7, '7 days'], [30, '30 days']]).forEach(function (n) { var o = el('option', '', 'Last ' + n[1]); if (n[0] === 365) o.textContent = 'Last 12 months'; o.value = n[0]; if (n[0] === d.days) o.selected = true; sel.appendChild(o); });
  }
  function renderTabs() {
    var box = $('tabs'); box.textContent = '';
    TABS.forEach(function (t) {
      var a = el('a', 'an-tab' + (S.tab === t[0] ? ' is-on' : ''), t[1]);
      a.href = '#' + t[0]; a.setAttribute('role', 'tab'); a.setAttribute('aria-selected', S.tab === t[0] ? 'true' : 'false');
      if (t[2] && !S.d.pro) a.appendChild(el('span', 'ml-1.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white/55', 'Pro'));
      box.appendChild(a);
    });
    TABS.forEach(function (t) { $('tab-' + t[0]).classList.toggle('hidden', S.tab !== t[0]); });
    $('filters').classList.toggle('hidden', S.tab === 'plans' || S.tab === 'bot');
  }
  function renderTab() { ({ overview: renderOverview, activity: renderActivity, posts: renderPosts, followers: renderFollowers, insights: renderInsights, compare: renderCompare, times: renderTimes, formats: renderFormats, deep: renderDeep, bot: renderBot, plans: renderPlans })[S.tab](); }
  function render() {
    var d = S.d;
    $('gate').classList.add('hidden'); $('gate').classList.remove('flex'); $('dash').classList.remove('hidden');
    $('planBadge').textContent = d.pro ? 'Pro' : 'Free'; $('upgradeTop').classList.toggle('hidden', d.pro);
    $('upgradeTop').href = checkoutUrl();
    renderChips(); renderTabs(); renderTab();
  }
  function route() { var h = location.hash.slice(1); S.tab = TABS.some(function (t) { return t[0] === h; }) ? h : 'overview'; if (S.d) { renderChips(); renderTabs(); renderTab(); } }

  async function load(soft) {
    var qs = '?days=' + S.days + '&sort=' + S.sort + '&page=' + S.page + WSQ + (S.sel ? '&channels=' + encodeURIComponent(S.sel.join(',')) : '') + (S.q ? '&q=' + encodeURIComponent(S.q) : '');
    $('busy').classList.add('opacity-60');
    try {
      var r = await fetch('/api/analytics/overview' + qs, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (r.status === 401) return false;
      var d = await r.json().catch(function () { return null; });
      if (!r.ok || !d || !d.ok) return false;
      S.d = d; S.days = d.days; S.sel = d.selected.slice();
      render(); return true;
    } finally { $('busy').classList.remove('opacity-60'); }
  }

  $('range').addEventListener('change', function () { S.days = Number(this.value); store('days', S.days); S.page = 1; load(); });
  window.addEventListener('hashchange', route);
  S.days = store('days') || 30; S.sel = store('sel'); S.sort = store('sort') || 'new';
  if (!Array.isArray(S.sel)) S.sel = null;
  if (FROM_WS) { var back = $('backWs'); if (back) { back.href = Vane.productUrl('workspace'); back.hidden = false; } }
  route();
  $('gatePlans').appendChild(plansTable(false));
  function showGate() { $('gate').classList.remove('hidden'); $('gate').classList.add('flex'); }
  if (!TEAM) fetch('/api/groups', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (d) { if (d && d.ok) { S.groups = d.groups || []; if (S.d) renderGroups(); } }).catch(function () { /* groups are optional */ });
  load().then(function (shown) { if (!shown) showGate(); }).catch(showGate);
})();
