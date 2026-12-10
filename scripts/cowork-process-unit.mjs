#!/usr/bin/env node
/** Cowork phase 4: approval-process analytics (lib/approvalstats.ts, /api/cowork/process).   npm run test:unit */
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * from '${root}/functions/api/lib/approvalstats.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { analyseJournal, MIN_N } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0; const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };
const H = 3600;
let t = 1_000_000;
const rows = [];
const log = (item, action, user, at) => rows.push({ user_id: user, email: user ? `${user}@x.com` : null, item_id: item, action, created_at: at });
// 4 posts by ann: created, edited, sent after 2 h, decided after 4 h (bob), scheduled 10 h later; post p2 returned first.
for (let i = 1; i <= 4; i++) {
  const p = `p${i}`, base = t + i * 100 * H;
  log(p, 'created', 'ann', base);
  log(p, 'edited', 'ann', base + H);
  log(p, 'submitted', 'ann', base + 2 * H);
  if (i === 2) { log(p, 'returned', 'bob', base + 6 * H); log(p, 'edited', 'ann', base + 7 * H); log(p, 'submitted', 'ann', base + 8 * H); log(p, 'approved', 'bob', base + 12 * H); }
  else log(p, 'approved', 'bob', base + 6 * H);
  log(p, 'scheduled', 'bob', base + 6 * H + 10 * H);
}
const since = t;
const { stats, open } = analyseJournal(rows, since);
check('rounds: 5 decisions, 4 approved, 1 returned', stats.rounds.total === 5 && stats.rounds.approved === 4 && stats.rounds.returned === 1);
check('return share is 20%', stats.rounds.returnShare === 20);
const step = (k) => stats.steps.find((s) => s.key === k);
check('drafting median is 2 h', step('drafting').medianHours === 2);
check('review median is 4 h', step('review').medianHours === 4);
check('scheduling median is 10 h', step('scheduling').medianHours === 10);
check('the client step has no cases and says no number', step('client').n === 0 && step('client').medianHours === null);
check('the bottleneck is the slowest clear step (scheduling)', stats.bottleneck?.key === 'scheduling');
check('edits before approval: median 1', stats.editsBeforeApproval.median === 1 && stats.editsBeforeApproval.n === 4);
const ann = stats.authors.find((a) => a.userId === 'ann');
check('author: 4 proposed, 5 decided, 3 approved at the first try, 1 returned', ann.proposed === 4 && ann.decided === 5 && ann.firstTime === 3 && ann.returned === 1);
check('nothing is open', open.size === 0);

// too few cases: no numbers
const few = analyseJournal(rows.filter((r) => r.item_id === 'p1'), since).stats;
check(`fewer than ${MIN_N} cases: no median, no share, no bottleneck`, few.rounds.returnShare === null && few.steps.every((s) => s.medianHours === null) && few.bottleneck === null);

// no clear bottleneck when two steps are close
const close = [];
for (let i = 0; i < 4; i++) { const p = `q${i}`, b = t + i * 100 * H; close.push({ user_id: 'a', email: 'a@x', item_id: p, action: 'created', created_at: b }, { user_id: 'a', email: 'a@x', item_id: p, action: 'submitted', created_at: b + 5 * H }, { user_id: 'b', email: 'b@x', item_id: p, action: 'approved', created_at: b + 10 * H }); }
check('two similar steps: no bottleneck is named', analyseJournal(close, since).stats.bottleneck === null);

// client decisions are counted in their own step, and a round that began before the window still closes
const cl = [];
for (let i = 0; i < 3; i++) { const p = `c${i}`, b = t + i * 100 * H; cl.push({ user_id: 'a', email: 'a@x', item_id: p, action: 'created', created_at: b - 1000 * H }, { user_id: 'a', email: 'a@x', item_id: p, action: 'submitted', created_at: b - 1 * H }, { user_id: null, email: null, item_id: p, action: 'client_approved', created_at: b + 23 * H }); }
const c = analyseJournal(cl, since).stats;
check('client step: median 24 h, counted as client not review', c.steps.find((s) => s.key === 'client').medianHours === 24 && c.steps.find((s) => s.key === 'review').n === 0);
check('a post still in review is reported as open with its time', analyseJournal([{ user_id: 'a', email: 'a@x', item_id: 'z', action: 'submitted', created_at: 5 }], 0).open.get('z') === 5);
check('withdrawn is not open', analyseJournal([{ user_id: 'a', email: 'a@x', item_id: 'z', action: 'submitted', created_at: 5 }, { user_id: 'a', email: 'a@x', item_id: 'z', action: 'withdrawn', created_at: 6 }], 0).open.size === 0);
check('authors are alphabetical, not ranked', (() => { const r = [{ user_id: 'z', email: 'zed@x', item_id: 'i', action: 'created', created_at: 1 }, { user_id: 'a', email: 'amy@x', item_id: 'j', action: 'created', created_at: 2 }, { user_id: 'a', email: 'amy@x', item_id: 'k', action: 'created', created_at: 3 }]; return analyseJournal(r, 0).stats.authors.map((x) => x.email).join() === 'amy@x,zed@x'; })());

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:\n- ' + failed.join('\n- ')); process.exit(1); }
