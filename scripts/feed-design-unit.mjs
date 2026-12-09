#!/usr/bin/env node
/**
 * The feed page and its script agree with each other: every icon the script or the page draws is in the sprite, every element the script
 * looks up by id exists, the wide and the phone layouts and the reduced-motion rule are there. (The behaviour is exercised in the browser;
 * this keeps a renamed id or a forgotten icon from shipping.)   npm run test:unit
 */
import { readFileSync } from 'node:fs';

const html = readFileSync('public/feed.html', 'utf8');
const js = readFileSync('public/assets/feed.js', 'utf8');
let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const uniq = (a) => [...new Set(a)];

console.log('\nIcons');
const sprite = uniq([...html.matchAll(/<symbol id="i-([a-z]+)"/g)].map((m) => m[1]));
const used = uniq([...js.matchAll(/ic\('([a-z]+)'\)/g)].map((m) => m[1]).concat([...html.matchAll(/href="#i-([a-z]+)"/g)].map((m) => m[1])));
check('the sprite has the icons the redesign draws', ['back', 'close', 'heart', 'comment', 'repost', 'share', 'send', 'reply', 'up', 'user'].every((n) => sprite.includes(n)), sprite.join());
check('every icon used by the page or the script is in the sprite', used.every((n) => sprite.includes(n)), used.filter((n) => !sprite.includes(n)).join());

console.log('\nThe script and the page');
const ids = uniq([...js.matchAll(/\$\('([A-Za-z]+)'\)/g)].map((m) => m[1]));
const missing = ids.filter((id) => !new RegExp(`id="${id}"`).test(html) && !new RegExp(`id="${id}"`).test(js));
check('every element the script looks up by id exists', missing.length === 0, missing.join());
check('the script is loaded after vane.js', html.indexOf('/assets/vane.js') > 0 && html.indexOf('/assets/feed.js') > html.indexOf('/assets/vane.js'));

console.log('\nLayouts');
check('wide screens open the post on the left, the feed on the right (pane before the feed in the page)', /@media\(min-width:1000px\)/.test(html) && html.indexOf('id="detail"') < html.indexOf('id="col"'));
check('a phone gets a full-screen page that slides in', /@media\(max-width:999\.98px\)/.test(html) && /\.detail\{display:block;position:fixed;inset:0/.test(html));
check('the composer is pinned under the replies', /id="dComp"/.test(html) && /\.dcomp\{flex:none/.test(html));
check('reduced motion switches the animations off', /prefers-reduced-motion:reduce/.test(html) && /prefers-reduced-motion: reduce/.test(js));
check('the post is in the address (#post-…) and Back closes it', /#post-/.test(js) && /addEventListener\('popstate'/.test(js));
check('replies are sent with the comment they answer', /parentId: top\.dataset\.id/.test(js) && /parentId=/.test(js));

console.log('\nA guest is asked to sign in, not thrown at the sign-in page');
check('no action sends a guest straight to the login page any more', !/Vane\.go\(Vane\.loginUrl\(\)\)/.test(js) && !/login\(\);/.test(js));
check('every action that needs an account says which one, so the sheet can say it', ['like', 'repost', 'reply', 'report'].every((k) => new RegExp(`login\\('${k}'\\)`).test(js) && new RegExp(`askLogin\\('${k}'\\)`).test(js)));
check('the feed learns once whether anybody is signed in, so a guest never sees the heart flash first', /\/api\/auth\/me/.test(js) && /ME === false/.test(js) && js.indexOf("ME === false) { askLogin('like')") < js.indexOf("'/api/profile/like'"));
check('a guest who taps into the reply box is told before writing', /addEventListener\('focus', function \(\) \{ if \(ME === false\)/.test(js));
check('the sheet offers Create account and Log in (sign-up opens the sign-up tab), and a soft way out', /mode=register/.test(js) && />Create account</.test(js) && />Log in</.test(js) && /class="gnot"/.test(js));
check('it closes softly on Esc, on the dimmed area and on Not now, and the feed\'s keys stay out of it', /addEventListener\('cancel'/.test(js) && /e\.target === dlg/.test(js) && /dlg\.addEventListener\('keydown', function \(e\) \{ e\.stopPropagation\(\)/.test(js));
check('it is drawn in the glass of the feed with the feed\'s spring, and reduced motion keeps it still', /\.gdlg\{[^}]*border-radius:28px/.test(html) && /\.gdlg\[open\]\{animation:gIn \.55s var\(--spring\)\}/.test(html) && /@keyframes gIn/.test(html) && /prefers-reduced-motion:reduce\)\{\s*\*,\*::before,\*::after\{animation:none!important/.test(html));
check('the texts that come from the page are escaped', /esc\(a\.title\)/.test(js) && /esc\(signup\)/.test(js) && /esc\(base\)/.test(js));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
