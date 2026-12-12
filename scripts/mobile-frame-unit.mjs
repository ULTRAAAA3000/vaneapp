#!/usr/bin/env node
/** The phone frame (ws-shell.js "phones" + ws-v2.css): a top bar, a tab bar with the products, a drawer for the sections, a sheet for the rest. Static checks.   npm run test:unit */
import { readFileSync } from 'node:fs';
let passed = 0; const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };
const js = readFileSync('public/assets/ws-shell.js', 'utf8'), css = readFileSync('public/assets/ws-v2.css', 'utf8');

console.log('\nThe phone frame');
check('mount() builds it for every product', /loadMe\(\);\s*mobileChrome\(\);/.test(js));
check('four products in the tab bar, the rest under More', js.includes("var TAB_PRODUCTS = ['inbox', 'post', 'workspace', 'analytics'];") && js.includes('data-more="1"'));
check('tapping the open product scrolls to the top instead of reloading it', js.includes('data-here="1"') && js.includes("window.scrollTo({ top: 0, behavior: 'smooth' })"));
check('the avatar opens the sheet on a phone and the popover elsewhere', js.includes('if (phone()) openSheet(); else openMenu(acct);'));
check('the sheet has the profile, billing, help and Sign out', ["'profile'", "'pricing'", "'about'", 'data-signout="1"'].every((x) => js.includes(x)));
check('the drawer closes on a section tap, the scrim, Escape and a route change', js.includes("'.vp-side a, #wsSide a, #wsSide .ws-link'") && js.includes("t.closest('#vScrim')") && js.includes("e.key === 'Escape'") && js.includes("addEventListener('hashchange', function () { drawer(false)"));
check('the title follows the crumbs of the page', js.includes("document.querySelector('#wsBar .vb-crumbs') || document.getElementById('vpCrumbs')"));
const phoneCss = css.slice(css.indexOf('/* ── phones: top bar'));
check('hidden on wider screens, shown only at 900px and under', css.includes('.v-top, .v-bottom, .v-scrim, .v-sheet { display: none; }') && phoneCss.includes('@media (max-width: 900px)'));
check('the old per-page headers give way, but not the new top bar', phoneCss.includes('body.v-mobile.vp-body > header:not(.v-top)'));
check('the drawer sits above its scrim (the app has no stacking context of its own)', phoneCss.includes('body.v-mobile .ws-app { z-index: auto; }') && phoneCss.includes('.vp-side { position: fixed; z-index: 60;'));
check('room is kept for both bars and the home indicator', phoneCss.includes('env(safe-area-inset-bottom)') && phoneCss.includes('padding-top: calc(54px + env(safe-area-inset-top))'));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
