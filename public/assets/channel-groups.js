/* Channel groups: a row of buttons (All · Shop · Blog · …) plus a window to create, change and delete the groups.
 * Used by Inbox and Analytics so a person with several products can look at one product at a time.
 *   VaneGroups.bar(box, { groups, channels, activeId, allLabel, onPick(group | null), onChange(groups) })
 *   channels: [{ id, type, name }]   groups: [{ id, name, channelIds }]
 * The groups live on the server (/api/groups), so they follow the person to every device. */
(function () {
  'use strict';
  var CSS = '.vg-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}' +
    '.vg-chip{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid rgba(255,255,255,.12);border-radius:999px;padding:6px 14px;font-size:13px;color:rgba(255,255,255,.6);background:transparent;cursor:pointer;transition:.15s}' +
    '.vg-chip:hover{color:#fff;border-color:rgba(255,255,255,.3)}.vg-chip[aria-pressed=true]{color:#fff;background:rgba(255,255,255,.15);border-color:rgba(255,255,255,.4)}' +
    '.vg-edit{border-style:dashed}.vg-back{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:16px}' +
    '.vg-box{width:100%;max-width:520px;max-height:90vh;overflow:auto;border-radius:20px;background:#15161a;border:1px solid rgba(255,255,255,.12);padding:20px;color:#fff}' +
    '.vg-box h3{font-size:18px;font-weight:600;margin:0}.vg-box p{font-size:13px;color:rgba(255,255,255,.55);margin:6px 0 0}' +
    '.vg-item{display:flex;align-items:center;gap:8px;border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:10px 12px;margin-top:8px}' +
    '.vg-item b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}.vg-item span{font-size:12px;color:rgba(255,255,255,.45)}' +
    '.vg-in{width:100%;margin-top:10px;border-radius:10px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.05);color:#fff;padding:9px 12px;font-size:14px}' +
    '.vg-ch{display:flex;align-items:center;gap:10px;padding:7px 2px;font-size:14px;cursor:pointer}.vg-ch input{width:16px;height:16px}' +
    '.vg-act{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}.vg-err{color:#fca5a5;font-size:13px;margin-top:8px}';
  var LABEL = { bluesky: 'Bluesky', mastodon: 'Mastodon', threads: 'Threads', instagram: 'Instagram', facebook: 'Facebook', reddit: 'Reddit', hashnode: 'Hashnode', devto: 'Dev.to', vane: 'Vane profile', telegram: 'Telegram', discord: 'Discord', slack: 'Slack', linkedin: 'LinkedIn', youtube: 'YouTube' };
  function style() { if (document.getElementById('vgCss')) return; var s = document.createElement('style'); s.id = 'vgCss'; s.textContent = CSS; document.head.appendChild(s); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function call(method, url, body) {
    return fetch(url, { method: method, credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok && d.ok !== false, data: d }; }); })
      .catch(function () { return { ok: false, data: { error: 'No connection.' } }; });
  }
  function label(c) { return (LABEL[c.type] || c.type) + ' · ' + c.name; }

  /** the window: list of groups, and a form for one group */
  function manage(o) {
    style();
    var groups = o.groups.slice(), back = el('div', 'vg-back'), box = el('div', 'vg-box');
    back.appendChild(box); document.body.appendChild(back);
    function close() { back.remove(); document.removeEventListener('keydown', onKey); o.onChange(groups); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    function names(g) { var by = {}; o.channels.forEach(function (c) { by[c.id] = c; }); return g.channelIds.map(function (id) { return by[id] ? by[id].name : ''; }).filter(Boolean).join(', '); }
    function list() {
      box.textContent = '';
      box.appendChild(el('h3', '', 'Channel groups'));
      box.appendChild(el('p', '', 'Put the channels of one product in one group, then switch between the groups in Inbox and Analytics.'));
      groups.forEach(function (g) {
        var row = el('div', 'vg-item'), info = el('b', '', g.name), n = el('span', '', g.channelIds.length + (g.channelIds.length === 1 ? ' channel' : ' channels'));
        info.title = names(g);
        var ed = el('button', 'btn btn-ghost btn-sm', 'Edit'), del = el('button', 'btn btn-ghost btn-sm', 'Delete');
        ed.type = del.type = 'button';
        ed.addEventListener('click', function () { form(g); });
        del.addEventListener('click', function () { if (del.dataset.sure) { call('DELETE', '/api/groups?id=' + encodeURIComponent(g.id)).then(function (r) { if (r.ok) { groups = groups.filter(function (x) { return x.id !== g.id; }); list(); } }); } else { del.dataset.sure = '1'; del.textContent = 'Sure?'; } });
        row.appendChild(info); row.appendChild(n); row.appendChild(ed); row.appendChild(del); box.appendChild(row);
      });
      if (!groups.length) box.appendChild(el('p', '', 'No groups yet.'));
      var act = el('div', 'vg-act'), add = el('button', 'btn btn-white btn-sm', 'New group'), done = el('button', 'btn btn-ghost btn-sm', 'Done');
      add.type = done.type = 'button'; add.addEventListener('click', function () { form(null); }); done.addEventListener('click', close);
      act.appendChild(done); act.appendChild(add); box.appendChild(act);
    }
    function form(g) {
      box.textContent = '';
      box.appendChild(el('h3', '', g ? 'Edit group' : 'New group'));
      var name = el('input', 'vg-in'); name.type = 'text'; name.maxLength = 40; name.placeholder = 'Name, e.g. My shop'; name.value = g ? g.name : '';
      name.setAttribute('aria-label', 'Group name'); box.appendChild(name);
      var chosen = {}; (g ? g.channelIds : []).forEach(function (id) { chosen[id] = true; });
      var wrap = el('div', ''); wrap.style.marginTop = '12px'; box.appendChild(el('p', '', 'Channels in this group'));
      o.channels.forEach(function (c) {
        var lab = el('label', 'vg-ch'), cb = el('input'); cb.type = 'checkbox'; cb.checked = !!chosen[c.id];
        cb.addEventListener('change', function () { if (cb.checked) chosen[c.id] = true; else delete chosen[c.id]; });
        lab.appendChild(cb); lab.appendChild(el('span', '', label(c))); wrap.appendChild(lab);
      });
      if (!o.channels.length) wrap.appendChild(el('p', '', 'Connect a channel first.'));
      box.appendChild(wrap);
      var err = el('div', 'vg-err'); box.appendChild(err);
      var act = el('div', 'vg-act'), cancel = el('button', 'btn btn-ghost btn-sm', 'Back'), save = el('button', 'btn btn-white btn-sm', 'Save');
      cancel.type = save.type = 'button'; cancel.addEventListener('click', list);
      save.addEventListener('click', function () {
        var ids = Object.keys(chosen); save.disabled = true;
        call(g ? 'PUT' : 'POST', '/api/groups', { id: g ? g.id : undefined, name: name.value, channelIds: ids }).then(function (r) {
          save.disabled = false;
          if (!r.ok) { err.textContent = r.data.error || 'Could not save.'; return; }
          if (g) groups = groups.map(function (x) { return x.id === g.id ? r.data.group : x; }); else groups.push(r.data.group);
          list();
        });
      });
      act.appendChild(cancel); act.appendChild(save); box.appendChild(act);
      name.focus();
    }
    if (o.startNew || !groups.length) form(null); else list();
  }

  function bar(box, o) {
    style(); box.textContent = '';
    var row = el('div', 'vg-row');
    function chip(text, on, fn, cls) { var b = el('button', 'vg-chip' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.addEventListener('click', fn); return b; }
    if (o.groups.length) {
      row.appendChild(chip(o.allLabel || 'All channels', !o.activeId, function () { o.onPick(null); }));
      o.groups.forEach(function (g) { row.appendChild(chip(g.name, o.activeId === g.id, function () { o.onPick(g); })); });
    }
    var ed = chip(o.groups.length ? 'Edit groups' : '＋ Group your channels', false, function () {
      manage({ groups: o.groups, channels: o.channels, onChange: function (gs) { o.onChange(gs); } });
    }, 'vg-edit');
    ed.title = 'Put the channels of one product into a group and switch between groups';
    row.appendChild(ed); box.appendChild(row);
  }

  window.VaneGroups = { bar: bar, manage: manage };
})();
