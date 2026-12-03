#!/usr/bin/env node
/**
 * The way into /authors from the rest of the site: "Authors" in the header, the phone menu and the footer of every page (the home page
 * has its own header, the others share the one in build-site-pages.mjs), the banner after "Works with", the recommended authors after the
 * plans, and the Russian and Ukrainian words for all of it.   npm run test:unit
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const home = read('public/index.html');
const at = (s, re) => s.search(re);

console.log('\nThe header and the footer');
check('home page: Authors in the header and in the phone menu', /<nav class="nav-inner[\s\S]*?href="\/authors"[^>]*>Authors<\/a>[\s\S]*?<aside id="drawer"[\s\S]*?href="\/authors"[^>]*>Authors<\/a>/.test(home));
check('home page: the link is shown on every screen width, not tucked into the wide ones', !/href="\/authors"[^>]*hidden lg:inline-flex/.test(home));
check('the shared header of the other pages has it, and so has the footer', /\['Authors', '\/authors'\],\s*\['Partners', '\/partners'\],\s*\],/.test(read('scripts/build-site-pages.mjs')) && /\['Company', \[\['About', '\/about'\], \['Authors', '\/authors'\]/.test(read('scripts/build-site-pages.mjs')));
for (const f of ['public/pricing.html', 'public/networks.html', 'public/about.html', 'public/ru/pricing.html', 'public/uk/index.html']) {
  check(`${f}: a link to /authors in the header and in the footer`, (read(f).match(/href="\/authors"/g) || []).length >= 3);
}

console.log('\nThe two sections on the home page');
const iWorks = at(home, /id="works-with"/), iBanner = at(home, /id="authors"/), iDemo = at(home, /id="demo"/);
const iPricing = at(home, /id="pricing"/), iReco = at(home, /id="recommended-authors"/), iFeatures = at(home, /id="features" class/);
check('the banner comes right after "Works with" and before the demo', iWorks > 0 && iWorks < iBanner && iBanner < iDemo);
check('the recommended authors come after the plans and before the features', iPricing > 0 && iPricing < iReco && iReco < iFeatures);
check('both open /authors', /<section id="authors"[\s\S]*?<a href="\/authors"/.test(home) && /<section id="recommended-authors"[\s\S]*?See all authors/.test(home));
check('the banner is not mistaken for a plan card (the card rules look for "reveal glass-d group")', !/class="reveal glass-d group flex flex-col items-start/.test(home));
const js = read('public/assets/home-authors.js');
check('the cards script is valid, asks for the recommended authors, and the home page loads it', (() => { try { new vm.Script(js); return true; } catch { return false; } })() && /\/api\/authors\?filter=recommended/.test(js) && /home-authors\.js\?v=[0-9a-f]{10}/.test(home));
check('it writes names and bios as text, never as HTML', !/innerHTML\s*=\s*[^O;]*\b(a\.|d\.)/.test(js) && /textContent = a\.bio/.test(js));

console.log('\nRussian and Ukrainian');
const dict = (f, n) => { const w = {}; vm.runInNewContext(read(f), { window: w }); return w[n]; };
const ru = dict('public/assets/lang-ru.js', 'VANE_RU'), uk = dict('public/assets/lang-uk.js', 'VANE_UK');
const words = ['Authors', 'See who posts with Vane.', 'Browse authors', 'Recommended authors', 'See all authors'];
check('every new phrase is in both dictionaries', words.every((k) => ru[k] && uk[k]));
check('the ready-made /ru and /uk home pages carry the translated sections', /Смотреть авторов/.test(read('public/ru/index.html')) && /Рекомендуемые авторы/.test(read('public/ru/index.html')) && /Дивитися авторів/.test(read('public/uk/index.html')) && /Рекомендовані автори/.test(read('public/uk/index.html')));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
