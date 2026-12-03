#!/usr/bin/env node
/**
 * A profile (/@handle) lives on the main site only. Opened on post. / studio. / analytics. (a relative link from the dashboard or the Authors
 * page, a pasted address) it used to fall through to the landing page; now it goes to vaneapp.dev with the same path and query.
 *   npm run test:unit
 */
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as mw from '${root}/functions/_middleware.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { mw } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const db = { prepare: () => ({ bind() { return this; }, async first() { return null; }, async all() { return { results: [] }; }, async run() { return { success: true, meta: {} }; } }), batch: async () => [] };
async function visit(url, method = 'GET') {
  let passedOn = false;
  const res = await mw.onRequest({ request: new Request(url, { method }), env: { DB: db }, next: async () => { passedOn = true; return new Response('next', { status: 200 }); }, waitUntil() {}, params: {} });
  return { res, passedOn };
}

console.log('\nA profile opened on a product host goes to the main site');
for (const host of ['post.vaneapp.dev', 'studio.vaneapp.dev', 'analytics.vaneapp.dev']) {
  const { res, passedOn } = await visit(`https://${host}/@iteris-code`);
  check(`${host}/@handle → vaneapp.dev/@handle`, res.status === 302 && res.headers.get('location') === 'https://vaneapp.dev/@iteris-code' && !passedOn, `${res.status} ${res.headers.get('location')}`);
}
const q = await visit('https://post.vaneapp.dev/@anna?tab=liked');
check('the query comes along', q.res.headers.get('location') === 'https://vaneapp.dev/@anna?tab=liked', q.res.headers.get('location'));
const h = await visit('https://post.vaneapp.dev/@anna', 'HEAD');
check('also for HEAD', h.res.status === 302);

console.log('\nNothing else changes');
const authors = await visit('https://post.vaneapp.dev/authors');
check('/authors on a product host is still served there (not redirected)', authors.passedOn && authors.res.status === 200);
const pricing = await visit('https://post.vaneapp.dev/pricing');
check('other pages are untouched', pricing.passedOn);
const apex = await visit('https://vaneapp.dev/pricing');
check('the main site is untouched', apex.passedOn);
const local = await visit('http://localhost:8788/@anna');
check('local dev and previews are untouched (no rewriting there)', local.passedOn && local.res.status === 200);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
