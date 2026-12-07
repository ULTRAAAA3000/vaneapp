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
check('step 1 says what the button does and what to press in Telegram', /Link your Telegram account/.test(html) && /press <b class="font-semibold text-white">Start<\/b>/.test(html) && />Open Telegram</.test(html));
check('step 2 says Telegram shows the channels and that the bot gets "Post messages"', /Telegram shows your channels/.test(html) && /“Post messages”/.test(html) && />Choose a channel</.test(html));
check('it says nothing is posted in the channel, and there is no code to copy any more', /nothing is posted in your channel/.test(html) && !/qCode|qChat\b|Check channel/.test(html + js));
check('the waiting lines say what they wait for', /Waiting for you to press Start/.test(html) && /Waiting for the bot to be added to a channel/.test(html));
check('the channel list explains the last step', /Press Connect\./.test(html) && />Connect<\/button>|\? 'Connecting…' : 'Connect'/.test(js));
check('the old poll timers are gone (closing the dialog must not call a function that does not exist)', !/qStopTimers|qStartTimers/.test(js) && /qPause\(\)/.test(js));
check('after connecting it points at the real button ("Send test")', /Press “Send test” next to the channel/.test(js) && /Send test<\/button>/.test(js));

console.log('\nThe messages');
check('the test message in the channel says what it is and that it can be deleted', /This is a test message, you can delete it/.test(idx));
check('errors name the bot and the exact fix instead of "the bot"', /function quickCheckError/.test(quick) && /\$\{bot\} is in the channel but is not allowed to post there/.test(quick) && /make sure \$\{bot\} was added to the channel as an administrator/.test(quick));
check('a private chat is told to use the Custom bot tab', /Custom bot tab/.test(quick));

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
