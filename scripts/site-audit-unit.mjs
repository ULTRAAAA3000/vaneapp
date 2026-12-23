#!/usr/bin/env node
/** The public pages keep the web-quality basics: no audit errors, a skip link and <main id="main"> on the generated pages, non-blocking fonts.   npm run test:unit */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
let passed = 0; const failed = [];
const check = (n, c) => { if (c) { passed++; console.log(`  ✓ ${n}`); } else { failed.push(n); console.log(`  ✗ ${n}`); } };
const r = spawnSync('node', ['scripts/audit-site.mjs'], { encoding: 'utf8' });
check('the static audit finds no errors', r.status === 0);
for (const f of ['public/index.html', 'public/pricing.html', 'public/ru/pricing.html', 'public/uk/about.html', 'public/partners/gladnod.html']) {
  const h = readFileSync(f, 'utf8');
  check(`${f}: skip link, main id, async fonts`, h.includes('href="#main"') && /<main[^>]*id="main"/.test(h) && h.includes('rel="preload" as="style"') && h.includes('<noscript><link rel="stylesheet"'));
}
check('Russian and Ukrainian skip links are translated', readFileSync('public/ru/pricing.html', 'utf8').includes('Перейти к содержимому') && readFileSync('public/uk/pricing.html', 'utf8').includes('Перейти до вмісту'));
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
