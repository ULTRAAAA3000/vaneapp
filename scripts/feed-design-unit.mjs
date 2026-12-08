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

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
