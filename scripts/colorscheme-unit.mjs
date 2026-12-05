#!/usr/bin/env node
/**
 * Every page of the product is dark. A page that does not say so is treated as a light one by the "dark mode for websites" of some Android
 * browsers, which then repaint text on their own (the active Posts tab on /profile turned black on a dark background). So every page declares
 * color-scheme: dark, and the Posts / Liked tabs also keep their colours and drop the tap highlight.   npm run test:unit
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const LIGHT = new Set(['admin-hash.html']);   // not a page people see

console.log('\nEvery page says it is dark');
const files = [];
for (const d of ['public', 'public/ru', 'public/uk', 'public/networks', 'public/partners']) {
  try { for (const f of readdirSync(d)) if (f.endsWith('.html') && !LIGHT.has(f)) files.push(join(d, f)); } catch { /* no such folder */ }
}
const missing = files.filter((f) => !/<meta name="color-scheme" content="dark"/.test(read(f)) && !/color-scheme:\s*dark/.test(read(f)));
check(`all ${files.length} pages declare color-scheme: dark`, missing.length === 0, missing.slice(0, 5).join(', '));
check('the page written by code (the public profile) does too', /html\{color-scheme:dark\}/.test(read('functions/api/lib/publicprofile.ts')));
check('the generator puts it into every page it makes', /<meta name="color-scheme" content="dark" \/>/.test(read('scripts/build-site-pages.mjs')));

console.log('\nThe Posts / Liked tabs');
const pg = read('public/profile.html');
check('the selected tab keeps its light text, with the text fill pinned too', /\.pf-tabs button\[aria-selected="true"\] \{ color: #e7e9ea; -webkit-text-fill-color: #e7e9ea;/.test(pg));
check('no system tap highlight or selection on the tab buttons, and a visible focus ring for the keyboard', /-webkit-tap-highlight-color: transparent; user-select: none; outline: none;/.test(pg) && /\.pf-tabs button:focus-visible \{ outline: 2px solid #1d9bf0/.test(pg));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
