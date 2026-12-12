#!/usr/bin/env node
/** Weekly Coach cost: the plan is written compact (shorter ideas, fewer tokens, shorter voice), a repeated request costs nothing, a week can be written 4 times; Rates and Earnings exist.   npm run test:unit */
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as ai from '${root}/functions/api/lib/ai.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ai } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0; const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };

const seen = [];
const mkEnv = () => ({ AI: { run: async (_m, o) => { seen.push(o); return { response: '1: a\n2: b\n3: c\n4: d\n5: e\n6: f\n7: g' }; } }, DB: { prepare: () => ({ bind: () => ({ run: async () => ({}), first: async () => null, all: async () => ({ results: [] }) }) }) } });

console.log('\nThe plan call');
await ai.toolPlan(mkEnv(), 'topic', ['telegram'], '', false);
await ai.toolPlan(mkEnv(), 'topic', ['telegram'], '', true);
const [full, compact] = seen;
check('the Post AI tool keeps its 1500 tokens and 400 characters', full.max_tokens === 1500 && /at most 400 characters/.test(full.messages[0].content));
check('the compact plan asks for at most 900 tokens and 280 characters', compact.max_tokens === 900 && /at most 280 characters/.test(compact.messages[0].content));

console.log('\nThe Coach');
const coach = readFileSync('functions/api/creator/coach.ts', 'utf8'), idx = readFileSync('functions/api/ai/index.ts', 'utf8'), plus = readFileSync('functions/api/lib/aiplus.ts', 'utf8');
check('the Coach asks for the compact plan', coach.includes("compact: true"));
check('a repeated request within ten minutes returns the saved plan without the AI', coach.includes('SAME_WITHIN = 600') && coach.includes('cached: true'));
check('a week can be written four times at most', coach.includes('MAX_RUNS = 4') && coach.includes("code: 'plan_limit'"));
check('the topic sent to the AI is shorter (two hints, 700 characters)', coach.includes('hints.slice(0, 2)') && coach.includes('.slice(0, 700)'));
check('the compact plan uses a short voice reference (2 samples, 280 characters)', plus.includes('compact ? 2 :') && plus.includes('x.slice(0, 280)') && idx.includes("tool === 'plan' && body.compact === true"));

console.log('\nRates and Earnings');
const html = readFileSync('public/creator.html', 'utf8');
check('both pages are loaded by Creator', html.includes('creator-rates.js') && html.includes('creator-earnings.js'));
check('neither spends AI credits', !/\/api\/ai/.test(readFileSync('public/assets/creator-rates.js', 'utf8') + readFileSync('public/assets/creator-earnings.js', 'utf8')));
check('the search finds them', readFileSync('public/assets/ws-shell.js', 'utf8').includes("'Creator · Rates'") && readFileSync('public/assets/ws-shell.js', 'utf8').includes("'Creator · Earnings'"));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
