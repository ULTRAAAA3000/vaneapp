#!/usr/bin/env node
/** Cowork closed preview: off for the public, open to the exceptions, the admin switch, the hidden plan, the tab and the approval page.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), [
  `export * as modules from '${root}/functions/api/lib/modules.ts';`,
  `export * as settings from '${root}/functions/api/lib/settings.ts';`,
].join('\n'));
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { modules, settings } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
function make() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({
    args: [],
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async run() { const r = db.prepare(sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
  });
  return { db, env: { ENCRYPTION_KEY: 'k'.repeat(40), DB: { prepare: mk, async batch(st) { const o = []; for (const s of st) o.push(await s.run()); return o; } } } };
}
const read = (p) => readFileSync(p, 'utf8');

console.log('\nThe module');
const cw = modules.MODULES.find((m) => m.id === 'cowork');
check('cowork is a preview module', !!cw && cw.preview === true);
check('/api/cowork belongs to it', modules.moduleOfPath('/api/cowork/members') === 'cowork');
check('the client endpoint is not behind the module switch', modules.moduleOfPath('/api/cowork/client') === null && modules.moduleOfPath('/api/cowork/links') === 'cowork');
check('no other module is a preview', modules.MODULES.filter((m) => m.preview).length === 1);

console.log('\nThe switch');
{
  const { env } = make();
  settings.invalidateSettings?.();
  check('off by default', (await modules.disabledModules(env)).includes('cowork'));
  check('modules_on is empty by default', settings.DEFAULT_SETTINGS.modules_on === '');
  await modules.setModule(env, 'cowork', true);
  settings.invalidateSettings?.();
  check('on after the admin opens it', !(await modules.disabledModules(env)).includes('cowork'));
  await modules.setModule(env, 'cowork', false);
  settings.invalidateSettings?.();
  check('off again after closing', (await modules.disabledModules(env)).includes('cowork'));
  await modules.setModule(env, 'feeds', false);
  settings.invalidateSettings?.();
  const off = await modules.disabledModules(env);
  check('a normal module still goes through modules_off', off.includes('feeds') && off.includes('cowork'));
  await modules.setModule(env, 'feeds', true);
  settings.invalidateSettings?.();
  check('switching a normal module on keeps the preview closed', !(await modules.disabledModules(env)).includes('feeds') && (await modules.disabledModules(env)).includes('cowork'));
}

console.log('\nThe plan');
{
  const { db } = make();
  const p = db.prepare("SELECT * FROM plans WHERE id = 'cowork'").get();
  check('the plan exists', !!p);
  check('it is hidden: not public, not active, not "coming soon"', p && p.is_public === 0 && p.is_active === 0 && p.coming_soon === 0);
  check('price from $35.99', p && p.price_cents === 3599);
  const lim = JSON.parse(p.limits);
  check('3000 posts and 5 seats', lim.postsPerMonth === 3000 && lim.seats === 5);
}

console.log('\nPages');
const app = read('public/app.html');
check('the Team tab is hidden by default and hides itself', /<a href="#team"[^>]*data-module="cowork"[^>]*data-module-hide[^>]*hidden/.test(app));
check('the Team view exists', app.includes('data-view="team"'));
check('library.js routes #team', read('public/assets/library.js').includes("'#team': 'team'"));
check('modules.js can hide a tab', read('public/assets/modules.js').includes('data-module-hide'));
check('the admin shows the closed preview', read('public/assets/admin.js').includes('Closed preview'));
const ap = read('public/approve.html');
check('/approve is noindex and has no referrer', /name="robots" content="noindex/.test(ap) && /name="referrer" content="no-referrer"/.test(ap));
check('/approve is noindex in _headers', /\/approve\n(  .*\n)*?  X-Robots-Tag: noindex/.test(read('public/_headers')));
check('nothing public links to /approve', !['public/index.html', 'public/pricing.html', 'public/sitemap.xml', 'public/robots.txt'].some((f) => /\/approve\b/.test(read(f)) && !f.includes('robots')));
check('return needs a comment', read('public/assets/approve.js').includes('a return needs a reason'));
check('the client page sends no cookies and keeps the token out of the URL it calls', /credentials: 'omit'/.test(read('public/assets/approve.js')) && !/fetch\([^)]*token/.test(read('public/assets/approve.js')) && read('public/assets/approve.js').includes('location.hash'));
check('the plan doc exists and is linked', existsSync('documentation/COWORK_IMPLEMENTATION.md') && read('documentation/future/cowork.md').includes('COWORK_IMPLEMENTATION.md'));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log(failed.map((f) => ` - ${f}`).join('\n')); process.exit(1); }
