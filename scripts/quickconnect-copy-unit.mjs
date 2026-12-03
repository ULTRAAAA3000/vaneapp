#!/usr/bin/env node
/**
 * Quick Connect (Telegram through Vane's own bot) has to explain itself: what to type, what each button does, which bot is meant and what
 * to do when the check fails. This pins the wording that fixes the confusing first version.   npm run test:unit
 */
import { readFileSync } from 'node:fs';

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };
const read = (f) => readFileSync(f, 'utf8');
const html = read('public/app.html'), js = read('public/assets/dashboard.js'), quick = read('functions/api/channels/quick.ts'), idx = read('functions/api/channels/index.ts');

console.log('\nThe steps on the screen');
check('step 2 says what to type, with an example, and what the button does', /placeholder="@mychannel"/.test(html) && /Check channel/.test(html) && /Nothing is posted yet/.test(html) && !/Check access/.test(html + js));
check('step 3 says where to post the code: in the channel itself, not to the bot', /inside <span id="qChatTitle">/.test(html) && /not in a chat with the bot/.test(html));
check('the waiting line says what it waits for', /Waiting for the code to appear in your channel/.test(html + js) && !/Waiting for your message/.test(html + js));
check('after the code arrives it says what to do next', /name it below and press Connect channel/.test(js));
check('after connecting it points at the real button ("Send test")', /Press “Send test” next to the channel/.test(js) && /Send test<\/button>/.test(js));

console.log('\nThe messages');
check('the test message in the channel says what it is and that it can be deleted', /This is a test message, you can delete it/.test(idx));
check('errors name the bot and the exact fix instead of "the bot"', /function quickCheckError/.test(quick) && /\$\{bot\} is in the channel but is not allowed to post there/.test(quick) && /make sure \$\{bot\} was added to the channel as an administrator/.test(quick));
check('a private chat is told to use the Custom bot tab', /Custom bot tab/.test(quick));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
