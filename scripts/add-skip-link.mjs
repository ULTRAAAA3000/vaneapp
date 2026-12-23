#!/usr/bin/env node
/** Adds a "Skip to content" link (first thing a keyboard user tabs to) and id="main" on <main> to every English public page that has a <main>.
 *  The generated pages get it from the template in scripts/build-site-pages.mjs; ru/uk copies come from build:pages. Idempotent. */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
export const SKIP = '<a href="#main" class="sr-only z-[100] rounded-full bg-white px-4 py-2 text-sm font-semibold text-black focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>';
if (process.argv[1]?.endsWith('add-skip-link.mjs')) {
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (['assets', 'icons', 'downloads', 'ru', 'uk'].includes(n) ? [] : walk(p)) : p.endsWith('.html') ? [p] : []; });
  let n = 0;
  for (const f of walk('public')) {
    let h = readFileSync(f, 'utf8');
    if (!/<main[\s>]/i.test(h) || h.includes('href="#main"')) continue;
    if (!/<main\b[^>]*\sid=/i.test(h)) h = h.replace(/<main\b/i, '<main id="main"');
    else if (!/<main\b[^>]*id="main"/i.test(h)) continue;   // <main> has another id: leave the page alone
    h = h.replace(/(<body\b[^>]*>)/i, `$1\n  ${SKIP}`);
    writeFileSync(f, h); n++;
  }
  console.log(`skip link added to ${n} pages`);
}
