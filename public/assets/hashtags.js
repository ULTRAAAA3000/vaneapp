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
    function plain(segment) {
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

  /** Puts the text into `el` as text and links (nothing is parsed as HTML): #tags open their page, https addresses open in a new tab. */
  function fill(el, text, cls) {
    el.textContent = '';
    tokenize(text).forEach(function (t) {
      var l = t.kind === 'url' ? link(t.text) : null;
      if (l) {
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
      var l = t.kind === 'url' ? link(t.text) : null;
      return l ? '<a href="' + esc(l.href) + '" target="_blank" rel="' + EXTERNAL_REL + '">' + esc(l.text) + '</a>' + esc(l.rest) : esc(t.text);
    }).join('');
  }

  Vane.hashtags = { MAX_TAGS: MAX_TAGS, MAX_LEN: MAX_LEN, normalize: normalize, tokenize: tokenize, tags: tags, url: url, link: link, fill: fill, html: html };
})();
