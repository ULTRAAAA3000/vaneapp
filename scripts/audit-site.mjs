#!/usr/bin/env node
/** A static audit of the public pages (SEO, accessibility, performance basics, best practices), after the web-quality checklists.
 *  node scripts/audit-site.mjs [--all]   exits 1 when a public page has an "error". Private app pages (noindex) are only checked for a11y basics. */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = 'public';
const PRIVATE = new Set(['admin', 'admin-hash', 'app', 'analytics', 'approve', 'checkout', 'client-report', 'copy', 'creator', 'feed', 'inbox', 'login', 'messages', 'offline', 'profile', 'report', 'reset', 'studio', 'topup', 'unsubscribe', 'welcome', 'workspace', 'connect', 'data-deletion']);
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (n === 'assets' || n === 'icons' || n === 'downloads' ? [] : walk(p)) : p.endsWith('.html') ? [p] : []; });
const files = walk(ROOT);
const issues = [];
const add = (file, level, rule, msg) => issues.push({ file: relative(ROOT, file), level, rule, msg });
const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i')) || [])[2] ?? (tag.match(new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`, 'i')) || [])[1];
const has = (tag, name) => new RegExp(`\\s${name}(\\s|=|>|/)`, 'i').test(tag);
const text = (h) => h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

for (const f of files) {
  const h = readFileSync(f, 'utf8');
  const slug = relative(ROOT, f).replace(/\.html$/, '');
  const top = slug.split('/')[0];
  const isPrivate = PRIVATE.has(top) || /noindex/i.test(h.slice(0, 6000));
  const head = (h.match(/<head[\s\S]*?<\/head>/i) || [''])[0];
  const body = ((h.match(/<body[\s\S]*<\/body>/i) || [h])[0]).replace(/<template[\s\S]*?<\/template>/gi, '');
  // basics, all pages
  const htmlTag = (h.match(/<html[^>]*>/i) || [''])[0];
  if (!attr(htmlTag, 'lang')) add(f, 'error', 'a11y', '<html> has no lang');
  if (!/<meta[^>]+name=["']viewport["']/i.test(head)) add(f, 'error', 'mobile', 'no viewport meta');
  if (!/<meta[^>]+charset/i.test(head)) add(f, 'error', 'best', 'no charset');
  const title = (head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim();
  if (!title) add(f, 'error', 'seo', 'no <title>'); else if (!isPrivate && (title.length < 15 || title.length > 70)) add(f, 'warn', 'seo', `title is ${title.length} characters (15-70)`);
  const h1s = (body.match(/<h1[\s>]/gi) || []).length;
  if (h1s === 0 && !isPrivate) add(f, 'warn', 'seo', 'no <h1>'); else if (h1s > 1 && !isPrivate) add(f, 'warn', 'seo', `${h1s} <h1>`);
  if (!/<main[\s>]/i.test(body)) add(f, isPrivate ? 'info' : 'warn', 'a11y', 'no <main> landmark');
  // images
  for (const m of body.matchAll(/<img\b[^>]*>/gi)) {
    const t = m[0];
    if (!has(t, 'alt')) add(f, 'error', 'a11y', `<img> without alt: ${(attr(t, 'src') || '').slice(0, 50)}`);
    if (!has(t, 'width') || !has(t, 'height')) { if (!/\.svg/i.test(attr(t, 'src') || '') || true) add(f, 'warn', 'cls', `<img> without width/height: ${(attr(t, 'src') || '').slice(0, 50)}`); }
  }
  // buttons / links / inputs with no name
  for (const m of body.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) { if (!text(m[2]) && !/aria-label|aria-labelledby|title=/i.test(m[1]) && !/<img[^>]+alt=["'][^"']/i.test(m[2])) add(f, 'warn', 'a11y', `button with no accessible name: ${m[0].slice(0, 70).replace(/\s+/g, ' ')}`); }
  for (const m of body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) { if (!text(m[2]) && !/aria-label|aria-labelledby|title=/i.test(m[1]) && !/<img[^>]+alt=["'][^"']/i.test(m[2])) add(f, 'warn', 'a11y', `link with no accessible name: ${m[0].slice(0, 70).replace(/\s+/g, ' ')}`); }
  for (const m of body.matchAll(/<(input|select|textarea)\b[^>]*>/gi)) {
    const t = m[0]; const type = (attr(t, 'type') || 'text').toLowerCase();
    if (['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(type) && type !== 'checkbox' && type !== 'radio') continue;
    const id = attr(t, 'id');
    if (!/aria-label|aria-labelledby|title=/i.test(t) && !(id && new RegExp(`for=["']${id}["']`).test(body)) && !(body.slice(0, m.index).lastIndexOf('<label') > body.slice(0, m.index).lastIndexOf('</label>'))) add(f, 'warn', 'a11y', `form control without a label: ${t.slice(0, 70)}`);
  }
  if (!isPrivate) {
    const desc = (head.match(/<meta[^>]+name=["']description["'][^>]*>/i) || [])[0];
    const dc = desc && attr(desc, 'content');
    if (!dc) add(f, 'error', 'seo', 'no meta description'); else if (dc.length < 60 || dc.length > (/^(ru|uk)\//.test(slug) ? 220 : 175)) add(f, 'warn', 'seo', `meta description is ${dc.length} characters (60-175, 220 in Cyrillic)`);
    const canon = (head.match(/<link[^>]+rel=["']canonical["'][^>]*>/i) || [])[0];
    if (!canon) add(f, 'error', 'seo', 'no canonical'); else { const c = attr(canon, 'href'); if (!/^https:\/\/vaneapp\.dev/.test(c || '')) add(f, 'error', 'seo', `canonical ${c}`); }
    for (const p of ['og:title', 'og:description', 'og:image', 'og:url', 'og:type']) if (!new RegExp(`property=["']${p}["']`, 'i').test(head)) add(f, 'warn', 'seo', `no ${p}`);
    for (const p of ['twitter:card']) if (!new RegExp(`name=["']${p}["']`, 'i').test(head)) add(f, 'warn', 'seo', `no ${p}`);
    if (!/application\/ld\+json/i.test(h)) add(f, 'warn', 'seo', 'no structured data (JSON-LD)');
    if (!/<link[^>]+rel=["']icon["']/i.test(head)) add(f, 'warn', 'seo', 'no favicon link');
    if (!/<meta[^>]+name=["']theme-color["']/i.test(head)) add(f, 'info', 'best', 'no theme-color');
    if (!/hreflang/i.test(head) && !/^(ru|uk)\//.test(slug) && existsSync(join(ROOT, 'ru', slug + '.html')) && ['index', 'pricing', 'about', 'privacy', 'terms'].includes(slug)) add(f, 'warn', 'seo', 'no hreflang');
    if (!/<a[^>]+class=["'][^"']*(skip|sr-only)[^"']*["'][^>]*href=["']#/i.test(body) && !/href=["']#main/i.test(body)) add(f, 'info', 'a11y', 'no skip link');
    // links
    for (const m of body.matchAll(/<a\b[^>]*target=["']_blank["'][^>]*>/gi)) if (!/rel=["'][^"']*noopener/i.test(m[0])) add(f, 'warn', 'best', `target=_blank without rel=noopener: ${(attr(m[0], 'href') || '').slice(0, 50)}`);
    for (const m of body.matchAll(/<a\b[^>]*href=["']([^"'#?]+)["']/gi)) {
      const href = m[1]; if (/^(https?:|mailto:|tel:|javascript:|data:)/i.test(href)) continue;
      const clean = href.replace(/\/$/, '') || '/';
      const cands = clean === '/' ? [join(ROOT, 'index.html')] : [join(ROOT, clean + '.html'), join(ROOT, clean, 'index.html'), join(ROOT, clean)];
      if (!cands.some((p) => existsSync(p)) && !/^\/(api|app|studio|admin|creator|workspace|analytics|inbox|feed|chat|login|u\/|p\/|r\/|s\/|c\/)/.test(clean) && !/\.(xml|txt|json|webmanifest)$/.test(clean)) add(f, 'warn', 'links', `internal link to a missing page: ${href}`);
    }
    for (const m of body.matchAll(/<(img|script|link)\b[^>]*(src|href)=["'](http:\/\/[^"']+)["']/gi)) add(f, 'error', 'best', `http (not https) resource: ${m[3].slice(0, 60)}`);
    // performance
    const imgs = [...body.matchAll(/<img\b[^>]*>/gi)];
    imgs.slice(2).forEach((m) => { if (!/loading=["']lazy["']/i.test(m[0]) && !/fetchpriority/i.test(m[0])) add(f, 'info', 'perf', `image below the fold without loading=lazy: ${(attr(m[0], 'src') || '').slice(0, 50)}`); });
    for (const m of head.matchAll(/<script\b[^>]*src=[^>]*>/gi)) if (!/(defer|async|type=["']module["'])/i.test(m[0])) add(f, 'warn', 'perf', `render-blocking script in <head>: ${(attr(m[0], 'src') || '').slice(0, 60)}`);
  }
}
const order = { error: 0, warn: 1, info: 2 };
const show = process.argv.includes('--all') ? issues : issues.filter((i) => i.level !== 'info');
const byRule = new Map();
for (const i of show) { const k = `${i.level} ${i.rule}: ${i.msg.replace(/: .*/, '').replace(/\d+/g, 'N')}`; byRule.set(k, [...(byRule.get(k) || []), i]); }
for (const [k, list] of [...byRule].sort((a, b) => order[a[0].split(' ')[0]] - order[b[0].split(' ')[0]] || b[1].length - a[1].length)) console.log(`${String(list.length).padStart(4)}  ${k}   e.g. ${list[0].file}${list[0].msg.includes(': ') ? ' ' + list[0].msg.split(': ').slice(1).join(': ').slice(0, 60) : ''}`);
if (process.argv.includes('--list')) for (const i of show) console.log(i.level, i.file, i.msg.slice(0,110));
console.log(`\n${files.length} pages, ${issues.filter((i) => i.level === 'error').length} errors, ${issues.filter((i) => i.level === 'warn').length} warnings, ${issues.filter((i) => i.level === 'info').length} notes`);
process.exit(issues.some((i) => i.level === 'error') ? 1 : 0);
