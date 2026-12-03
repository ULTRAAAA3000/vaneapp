/**
 * Profile links: turns what a person types in the /profile editor into an address, and tells which network an address belongs to.
 * Pure functions, no DOM (scripts/profilelinks-unit.mjs runs them). The network list comes from GET /api/profile (`platforms`, built in
 * functions/api/lib/profilelinks.ts), so there is one copy of it. The server stays the authority: this only answers before saving.
 *   - "alice" or "@alice" on Instagram                → https://instagram.com/alice
 *   - "instagram.com/alice" or a full https:// link    → used as is, and the network is recognised from the address
 *   - "http://…"                                        → shown and sent as https:// (the server refuses plain http)
 */
(function () {
  'use strict';
  var list = [], byId = {};

  function init(platforms) {
    list = platforms || []; byId = {};
    list.forEach(function (p) {
      p.re = p.hosts ? new RegExp(p.hosts) : null;
      p.pat = p.pattern ? new RegExp(p.pattern) : null;
      byId[p.id] = p;
    });
  }
  var get = function (id) { return byId[id] || byId.website || { id: 'website', name: 'Website', kind: 'url', placeholder: 'https://your-site.com', d: '' }; };
  function hostOf(url) { try { return new URL(url).hostname.toLowerCase(); } catch (e) { return ''; } }

  /** The network an https address belongs to ('website' when it is none of the known ones). */
  function detect(url) {
    var host = hostOf(url);
    for (var i = 0; i < list.length; i++) if (list[i].id !== 'website' && list[i].re && list[i].re.test(host)) return list[i].id;
    return 'website';
  }

  function looksLikeUrl(v, p) {
    if (/^https?:\/\//i.test(v) || v.indexOf('/') > -1) return true;
    var m = v.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?$/i);
    if (!m) return false;
    if (p.id === 'bluesky') return false;                 // alice.bsky.social is a handle, not a web address
    if (p.kind === 'url') return true;                    // a website or a server: any domain is an address
    return detect('https://' + m[1]) !== 'website';       // "instagram.com" typed in the Instagram row
  }

  /**
   * What the person typed in a row of network `id` → { platform, url, error }.
   * `url` is '' while the field is empty or wrong; `error` says what to fix. `platform` can change when a link to another network is pasted.
   */
  function resolve(id, input) {
    var p = get(id), v = String(input == null ? '' : input).trim();
    if (!v) return { platform: p.id, url: '', error: '' };
    var mm = v.match(/^@?([A-Za-z0-9_.-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})$/);
    if (mm && p.id === 'mastodon') v = 'https://' + mm[2].toLowerCase() + '/@' + mm[1];   // @me@mastodon.social
    if (looksLikeUrl(v, p)) {
      var u = v.replace(/^http:\/\//i, 'https://');
      if (!/^https:\/\//i.test(u)) u = 'https://' + u.replace(/^\/\//, '');
      var host = hostOf(u);
      if (/\s/.test(u) || !host || host.indexOf('.') < 0) return { platform: p.id, url: '', error: 'This does not look like a web address.' };
      var found = detect(u);
      if (found === 'website' && p.kind === 'url') found = p.id;       // a Mastodon server we do not know stays Mastodon
      return { platform: found, url: u, error: '' };
    }
    if (p.kind !== 'user') return { platform: p.id, url: '', error: 'Paste the full link, like ' + p.placeholder };
    var name = v.replace(/^@/, '').replace(/\/+$/, '');
    if (!p.pat.test(name)) return { platform: p.id, url: '', error: p.id === 'bluesky' ? 'Use your full handle, like name.bsky.social.' : 'That does not look like a ' + p.name + ' username.' };
    return { platform: p.id, url: p.base + name, error: '' };
  }

  /** A saved address → what to show in the field: just the username when it is the plain profile address of a 'user' network. */
  function valueOf(id, url) {
    var p = get(id);
    if (p.kind === 'user' && p.base && url.toLowerCase().indexOf(p.base.toLowerCase()) === 0) {
      var rest = url.slice(p.base.length).replace(/\/+$/, '');
      if (p.pat.test(rest)) return rest;
    }
    return url;
  }

  var norm = function (u) { return String(u || '').replace(/\/+$/, '').toLowerCase(); };

  window.Vane = window.Vane || {};
  Vane.profileLinks = { init: init, get: get, all: function () { return list; }, detect: detect, resolve: resolve, valueOf: valueOf, same: function (a, b) { return !!a && norm(a) === norm(b); } };
})();
