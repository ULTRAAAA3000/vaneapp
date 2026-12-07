#!/usr/bin/env node
/**
 * Tells Bing, Yandex and the other IndexNow search engines that pages changed, so they are fetched now instead of whenever the crawler
 * comes back. (Google does not take IndexNow: for Google use Search Console → URL inspection → Request indexing, and the sitemap.)
 *
 *   node scripts/indexnow.mjs /compare        the pages under /compare, in English, Russian and Ukrainian (the default)
 *   node scripts/indexnow.mjs /               every page of the sitemap
 *   node scripts/indexnow.mjs --dry /compare  only list what would be sent
 *
 * Run it AFTER the deploy: the engine opens https://vaneapp.dev/<key>.txt to check that the key belongs to this site. The key is the
 * name and the content of the one 32-character .txt file in public/.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'vaneapp.dev';
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const prefix = args.find((a) => a.startsWith('/')) ?? '/compare';

const keyFile = readdirSync(join(root, 'public')).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!keyFile) { console.error('No key file in public/ (a 32-character hex name with .txt).'); process.exit(1); }
const key = keyFile.slice(0, -4);
if (readFileSync(join(root, 'public', keyFile), 'utf8').trim() !== key) { console.error('The key file content must be its own name.'); process.exit(1); }

const urls = [...readFileSync(join(root, 'public/sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map((m) => m[1])
  .filter((u) => {
    const path = u.slice(`https://${HOST}`.length).replace(/^\/(ru|uk)(?=\/|$)/, '') || '/';
    return prefix === '/' || path === prefix || path.startsWith(prefix + '/');
  });
if (!urls.length) { console.error(`No sitemap URL under ${prefix}.`); process.exit(1); }

console.log(`${urls.length} URL(s) under ${prefix}:\n${urls.map((u) => '  ' + u).join('\n')}`);
if (dry) process.exit(0);

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key, keyLocation: `https://${HOST}/${keyFile}`, urlList: urls }),
});
// 200 and 202 both mean "received" (202: the key is still being checked).
console.log(res.status === 200 || res.status === 202 ? `Sent (HTTP ${res.status}).` : `Refused: HTTP ${res.status} ${await res.text()}`);
process.exit(res.status === 200 || res.status === 202 ? 0 : 1);
