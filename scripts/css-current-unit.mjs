#!/usr/bin/env node
/**
 * The compiled stylesheets are up to date: every Tailwind class used in the pages and scripts has its rule in public/assets/site.css and app.css.
 * (A class added to a page without running `npm run build:css` simply does nothing: white text on a white button, an avatar with no size.
 * This is what happened to the feed block on the home page.) The build is run again into a temporary file and every rule it makes must already
 * be in the committed file; extra rules in the committed file do not matter.
 *   npm run test:unit
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const dir = mkdtempSync(join(tmpdir(), 'vane-css-'));
const rules = (css) => new Set(css.match(/[^{}]+\{[^{}]*\}/g) ?? []);

console.log('\nThe compiled stylesheets contain every class that is used');
for (const [config, out] of [['tailwind.config.cjs', 'site.css'], ['tailwind.app.config.cjs', 'app.css']]) {
  const tmp = join(dir, out);
  execFileSync('node_modules/.bin/tailwindcss', ['-c', config, '-i', 'scripts/site.tailwind.css', '-o', tmp, '--minify'], { stdio: 'pipe' });
  const fresh = rules(readFileSync(tmp, 'utf8'));
  const have = rules(readFileSync(join('public/assets', out), 'utf8'));
  const missing = [...fresh].filter((r) => !have.has(r));
  check(`public/assets/${out} has all ${fresh.size} rules a fresh build makes`, missing.length === 0, `— run: npm run build:css. Missing: ${missing.slice(0, 5).map((r) => r.slice(0, 50)).join(' | ')}${missing.length > 5 ? ` (+${missing.length - 5})` : ''}`);
}
rmSync(dir, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
