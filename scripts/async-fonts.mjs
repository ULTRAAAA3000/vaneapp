#!/usr/bin/env node
/** Makes the Google Fonts stylesheet non-blocking on the public marketing pages (text shows at once in the fallback font, display=swap).
 *  Private app pages keep the plain link (their strict CSP forbids the inline onload). Idempotent. Also run by scripts/build-site-pages.mjs's output. */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const PRIVATE = new Set(['admin', 'admin-hash', 'app', 'analytics', 'approve', 'checkout', 'client-report', 'copy', 'creator', 'feed', 'inbox', 'login', 'messages', 'offline', 'profile', 'report', 'reset', 'send-video', 'studio', 'topup', 'unsubscribe', 'welcome', 'workspace', 'connect', 'data-deletion']);
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (['assets', 'icons', 'downloads'].includes(n) ? [] : walk(p)) : p.endsWith('.html') ? [p] : []; });
const RE = /<link href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)" rel="stylesheet" \/>/;
let n = 0;
for (const f of walk('public')) {
  const slug = f.replace(/^public\//, '').replace(/\.html$/, '');
  if (PRIVATE.has(slug.split('/')[0].replace(/^(ru|uk)$/, slug.split('/')[1] || ''))) continue;
  const h = readFileSync(f, 'utf8');
  if (!RE.test(h)) continue;
  writeFileSync(f, h.replace(RE, (_, u) => `<link rel="preload" as="style" href="${u}" onload="this.onload=null;this.rel='stylesheet'" />\n  <noscript><link rel="stylesheet" href="${u}" /></noscript>`)); n++;
}
console.log(`fonts made non-blocking on ${n} pages`);
