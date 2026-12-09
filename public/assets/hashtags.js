/**
 * Hashtags in the browser (documentation/HASHTAGS.md): finds the #tags of a post and turns them into links to their page on the feed
 * (feed.vaneapp.dev/tag/<tag>). The rules are the ones of functions/api/lib/hashtags.ts and scripts/hashtags-unit.mjs runs both on the same
 * examples, so a tag is a link here exactly when the server would index it:
 *   # + 1..64 letters, digits, marks or underscores with at least one letter; at the start of a word (not after a letter, digit, _ & / # @);
 *   addresses are never searched; the first 10 different tags of a post count; #Vane and #vane are one tag.
 * Pure functions plus two ways to put a post's text on the page: fill() builds nodes (no HTML to escape), html() returns a string with the
 * text escaped by the caller's escape function.
 * Addresses in a post are links too: https only (like the public profile page, lib/publicprofile.ts linkifyPost), opened in a new tab so the
 * feed stays where it is, marked as user content (`ugc nofollow`) and never given the page as the referrer's opener (`noopener`). The
 * punctuation that closes a sentence ("see https://a.com/x.") stays outside the link. http:// and any other scheme stay plain text.
 * An address without https:// ("vaneapp.dev/pricing") is a 'site' piece: shown as text, and made a link only after GET /api/feed/site confirms that
 * the name exists (lib/sitecheck.ts asks the DNS, so a site behind an anti-bot page counts as existing).
 */
(function () {
  'use strict';
  window.Vane = window.Vane || {};

  var MAX_TAGS = 10, MAX_LEN = 64;
  var TAG_RE = null, ONLY_BODY = null, HAS_LETTER = null;
  try {   // Unicode property escapes: every current browser; an old one just shows the text without links
    var BODY = '\\p{L}\\p{N}\\p{M}_';
    TAG_RE = new RegExp('(^|[^' + BODY + '&/#@])#([' + BODY + ']{1,' + MAX_LEN + '})(?![' + BODY + '#])', 'gu');
    ONLY_BODY = new RegExp('^[' + BODY + ']+$', 'u');
    HAS_LETTER = new RegExp('\\p{L}', 'u');
  } catch (e) { /* no links */ }
  var URL_RE = /https?:\/\/[^\s<>"']+/g;

  // Addresses written without https:// ("vaneapp.dev/pricing"): the rules of functions/api/lib/sitecheck.ts (scripts/sitelinks-unit.mjs compares the two).
  var SITE_TLDS = ['com', 'net', 'org', 'io', 'dev', 'app', 'co', 'ai', 'me', 'info', 'biz', 'xyz', 'online', 'site', 'shop', 'store', 'tech', 'cloud', 'page', 'link', 'live',
    'blog', 'news', 'club', 'pro', 'art', 'design', 'studio', 'agency', 'digital', 'media', 'world', 'life', 'today', 'space', 'fun', 'top', 'vip', 'wiki',
    'ly', 'gg', 'tv', 'fm', 'to', 'cc', 'us', 'uk', 'de', 'fr', 'es', 'it', 'nl', 'ru', 'ua', 'pl', 'cz', 'sk', 'eu', 'ca', 'au', 'in', 'jp', 'kr', 'cn', 'br',
    'mx', 'ch', 'at', 'be', 'se', 'no', 'fi', 'dk', 'pt', 'gr', 'tr', 'il', 'ae', 'sa', 'za', 'nz', 'ie', 'hu', 'ro', 'bg', 'by', 'kz', 'lt', 'lv', 'ee', 'id'];
  var LABEL = '[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?';
  var SITE_SRC = '(^|[^\\p{L}\\p{N}_@./:#&-])((?:' + LABEL + '\\.)+(?:' + SITE_TLDS.slice().sort(function (a, b) { return b.length - a.length; }).join('|') + '))(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])(?::\\d{1,5})?(?:[/?][^\\s<>"\']*)?';
  /** A new RegExp each time (it carries lastIndex); null in a browser without Unicode property escapes. */
  function siteRe() { try { return new RegExp(SITE_SRC, 'gu'); } catch (e) { return null; } }

  /** `#Vane` / `Vane` → `vane`, or null when it is not a tag. */
  function normalize(raw) {
    if (!TAG_RE || typeof raw !== 'string') return null;
    var t = raw.replace(/^#/, '').normalize('NFKC').toLowerCase();
    if (!t || t.length > MAX_LEN || !ONLY_BODY.test(t) || !HAS_LETTER.test(t)) return null;
    return t;
  }

  /** The text as pieces { kind: 'text' | 'url' | 'tag', text, tag? }; joined again they give the text exactly. */
  function tokenize(text) {
    var out = [], seen = {}, count = 0;
    function add(t) {
      var last = out[out.length - 1];
      if (t.kind === 'text' && last && last.kind === 'text') last.text += t.text;
      else if (t.text) out.push(t);
    }
    function tagsIn(segment) {
      if (!TAG_RE) { add({ kind: 'text', text: segment }); return; }
      TAG_RE.lastIndex = 0;
      var at = 0, m;
      while ((m = TAG_RE.exec(segment))) {
        var tag = normalize(m[2]);
        var counts = tag !== null && (seen[tag] || count < MAX_TAGS);
        if (!counts) continue;
        if (!seen[tag]) { seen[tag] = true; count++; }
        var hash = m.index + m[1].length;
        add({ kind: 'text', text: segment.slice(at, hash) });
        add({ kind: 'tag', text: '#' + m[2], tag: tag });
        at = hash + 1 + m[2].length;
      }
      add({ kind: 'text', text: segment.slice(at) });
    }
    /** Addresses without https:// are pieces of their own, so what follows a "/" in them is not a tag either. */
    function plain(segment) {
      var re = siteRe(), at = 0, m;
      while (re && (m = re.exec(segment))) {
        var start = m.index + m[1].length;
        tagsIn(segment.slice(at, start));
        add({ kind: 'site', text: m[0].slice(m[1].length) });
        at = m.index + m[0].length;
      }
      tagsIn(segment.slice(at));
    }
    var last = 0, u;
    URL_RE.lastIndex = 0;
    while ((u = URL_RE.exec(text))) {
      plain(text.slice(last, u.index));
      add({ kind: 'url', text: u[0] });
      last = u.index + u[0].length;
    }
    plain(text.slice(last));
    return out;
  }

  /** The different tags that count in a post, normalised, in order of appearance. */
  function tags(text) {
    var seen = {}, list = [];
    tokenize(text).forEach(function (t) { if (t.kind === 'tag' && !seen[t.tag]) { seen[t.tag] = true; list.push(t.tag); } });
    return list;
  }

  /** The address of a tag's page: on the feed host in production, /feed?tag= while developing locally. */
  function url(tag) {
    var feed = Vane.productUrl ? Vane.productUrl('feed') : '/feed';
    return /^https?:/.test(feed) ? feed.replace(/\/$/, '') + '/tag/' + encodeURIComponent(tag) : feed + '?tag=' + encodeURIComponent(tag);
  }

  function anchor(t, cls) {
    var a = document.createElement('a');
    a.className = cls || 'tag';
    a.href = url(t.tag);
    a.rel = 'ugc';
    a.textContent = t.text;
    return a;
  }

  var EXTERNAL_REL = 'noopener noreferrer ugc nofollow';

  /** An address piece as { href, text, rest }: the link, what it shows, and the closing punctuation that stays outside it. null: not a link (not https). */
  function link(piece) {
    var m = /^(.*?)([.,;:!?)\]]*)$/.exec(piece), href = null;
    try { var u = new URL(m[1]); if (u.protocol === 'https:') href = u.toString(); } catch (e) { /* not a link */ }
    return href ? { href: href, text: m[1], rest: m[2] } : null;
  }

  function external(l) {
    var a = document.createElement('a');
    a.href = l.href;
    a.target = '_blank';
    a.rel = EXTERNAL_REL;
    a.textContent = l.text;
    return a;
  }

  /** A site piece as { host, href, text, rest } (same idea as link()): the name to ask about, the https address, what it shows, the closing punctuation. */
  function siteLink(piece) {
    var m = /^(.*?)([.,;:!?)\]]*)$/.exec(piece), host = m[1].split(/[\/?:]/)[0].toLowerCase();
    return { host: host, href: 'https://' + m[1], text: m[1], rest: m[2] };
  }

  // A site written without https:// is plain text until the server says the name exists (GET /api/feed/site, which asks the DNS: a site that
  // answers a browser with 403 or an anti-bot page exists all the same). Then the text becomes a link; a name that does not exist stays text.
  var SITES = {}, ASKING = {}, watching = false, timer = 0;

  function siteSpan(l) {
    watch();
    return { host: l.host, href: l.href };
  }

  function upgrade(span) {
    var parent = span.parentNode;
    if (!parent) return;
    var a = document.createElement('a');
    a.href = span.getAttribute('data-href');
    if (a.protocol !== 'https:') return;
    a.target = '_blank';
    a.rel = EXTERNAL_REL;
    a.textContent = span.textContent;
    if (span.getAttribute('style')) a.setAttribute('style', span.getAttribute('style'));
    parent.replaceChild(a, span);
  }

  function scan() {
    timer = 0;
    var spans = document.querySelectorAll('span.site[data-host]'), ask = [];
    Array.prototype.forEach.call(spans, function (span) {
      var host = span.getAttribute('data-host');
      if (SITES[host] === true) upgrade(span);
      else if (SITES[host] === false) span.removeAttribute('data-host');
      else if (!ASKING[host] && ask.indexOf(host) < 0) ask.push(host);
    });
    for (var i = 0; i < ask.length; i += 10) ask_(ask.slice(i, i + 10));
  }

  function ask_(hosts) {
    if (typeof fetch !== 'function') return;
    hosts.forEach(function (h) { ASKING[h] = true; });
    fetch('/api/feed/site?h=' + encodeURIComponent(hosts.join(',')), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var sites = (d && d.sites) || {};
        hosts.forEach(function (h) { if (h in sites) SITES[h] = sites[h] === true; delete ASKING[h]; });
        schedule();
      })
      .catch(function () { hosts.forEach(function (h) { delete ASKING[h]; }); });   // could not ask: the text stays as it is
  }

  function schedule() { if (!timer) timer = setTimeout(scan, 30); }

  function watch() {
    if (!watching && typeof MutationObserver === 'function' && document.documentElement) {
      watching = true;
      new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    }
    schedule();
  }

  /** Puts the text into `el` as text and links (nothing is parsed as HTML): #tags open their page, https addresses open in a new tab. */
  function fill(el, text, cls) {
    el.textContent = '';
    tokenize(text).forEach(function (t) {
      var l = t.kind === 'url' ? link(t.text) : null;
      if (t.kind === 'site') {
        var sl = siteLink(t.text), sp = document.createElement('span');
        sp.className = 'site';
        sp.setAttribute('data-host', sl.host);
        sp.setAttribute('data-href', siteSpan(sl).href);
        sp.textContent = sl.text;
        el.appendChild(sp);
        if (sl.rest) el.appendChild(document.createTextNode(sl.rest));
      } else if (l) {
        el.appendChild(external(l));
        if (l.rest) el.appendChild(document.createTextNode(l.rest));
      } else el.appendChild(t.kind === 'tag' ? anchor(t, cls) : document.createTextNode(t.text));
    });
    return el;
  }

  /** The text as an HTML string: every piece goes through `esc`, tags and https addresses become links (the same markup as lib/publicprofile.ts). */
  function html(text, esc, cls) {
    return tokenize(text).map(function (t) {
      if (t.kind === 'tag') return '<a class="' + (cls || 'tag') + '" href="' + esc(url(t.tag)) + '" rel="ugc">' + esc(t.text) + '</a>';
      if (t.kind === 'site') {
        var sl = siteLink(t.text);
        siteSpan(sl);
        return '<span class="site" data-host="' + esc(sl.host) + '" data-href="' + esc(sl.href) + '">' + esc(sl.text) + '</span>' + esc(sl.rest);
      }
      var l = t.kind === 'url' ? link(t.text) : null;
      return l ? '<a href="' + esc(l.href) + '" target="_blank" rel="' + EXTERNAL_REL + '">' + esc(l.text) + '</a>' + esc(l.rest) : esc(t.text);
    }).join('');
  }

  Vane.hashtags = { MAX_TAGS: MAX_TAGS, MAX_LEN: MAX_LEN, normalize: normalize, tokenize: tokenize, tags: tags, url: url, link: link, siteLink: siteLink, fill: fill, html: html, scan: scan, SITE_TLDS: SITE_TLDS };
})();
