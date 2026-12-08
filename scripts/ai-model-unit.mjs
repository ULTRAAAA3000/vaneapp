#!/usr/bin/env node
/**
 * The AI tools of the post editor after Cloudflare retired their models (llama-3.1-8b-instruct-fp8 on 2026-11-20, gemma-3-12b-it on 2026-05-30):
 * they run on Gemma 4 26B A4B for every language, thinking is switched off so the answer is not eaten by a hidden draft,
 * a pinned AI_MODEL still wins, a retired model is told apart from other failures, and the ledger still knows the price.
 * Real code, real schema.sql (in-memory SQLite), a fake Workers AI binding.   npm run test:unit
 */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
const root = process.cwd();
writeFileSync(join(dir, 'entry.ts'), `export * as ai from '${root}/functions/api/lib/ai.ts';\nexport * as meter from '${root}/functions/api/lib/aimeter.ts';\n`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { ai, meter } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const GEMMA = '@cf/google/gemma-4-26b-a4b-it';
const RETIRED = ['@cf/meta/llama-3.1-8b-instruct-fp8', '@cf/google/gemma-3-12b-it', '@cf/meta/llama-3.1-8b-instruct', '@cf/qwen/qwen3-30b-a3b-fp8'];

function make() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('schema.sql', 'utf8'));
  const mk = (sql) => ({
    bind(...a) { const c = mk(sql); c.args = a; return c; },
    async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
    async run() { const r = db.prepare(sql).run(...(this.args ?? [])); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
    args: [],
  });
  return { db, DB: { prepare: mk, batch: (list) => Promise.all(list.map((s) => s.all())) } };
}

const shared = make();
/** An env with a database (the ledger writes to it) and a fake Workers AI. */
const withAI = (reply, extra = {}) => ({ DB: shared.DB, AI: fakeAI(reply), ...extra });

/** A fake Workers AI: records every call, answers with `reply(model, input, n)` (a value, or throws). */
function fakeAI(reply) {
  const calls = [];
  return { calls, run: async (model, input) => { calls.push({ model, input }); return reply(model, input, calls.length); } };
}
const chat = (text, usage) => ({ id: 'x', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], ...(usage ? { usage } : {}) });
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

console.log('\nThe model');
{
  check('the default is Gemma 4 26B A4B', ai.AI_MODEL === GEMMA);
  check('nothing pinned: modelOf gives the default', ai.modelOf({}) === GEMMA && ai.modelOf({ AI_MODEL: '' }) === GEMMA && ai.modelOf({ AI_MODEL: '   ' }) === GEMMA);
  check('a pinned model wins (trimmed)', ai.modelOf({ AI_MODEL: '  @cf/qwen/qwen3.8-27b ' }) === '@cf/qwen/qwen3.8-27b');
  check('a pinned value that is not a Workers AI id is ignored', ai.modelOf({ AI_MODEL: 'gpt-4' }) === GEMMA && ai.modelOf({ AI_MODEL: '@cf/bad id' }) === GEMMA);
  const src = readFileSync('functions/api/lib/ai.ts', 'utf8');
  check('the code names none of the retired models', RETIRED.every((m) => !src.includes(`'${m}'`)));
  check('the old split by alphabet is gone', ai.MULTILINGUAL_MODEL === undefined && ai.modelsFor === undefined);
}

console.log('\nWhat is sent');
{
  const env = withAI(() => chat('Hello!'));
  await ai.ask(env, 'system', 'user text', 321, 0.4);
  const c = env.AI.calls[0];
  check('one call, to Gemma 4', env.AI.calls.length === 1 && c.model === GEMMA);
  check('the system prompt and the text go as chat messages', c.input.messages.length === 2 && c.input.messages[0].role === 'system' && c.input.messages[1].content === 'user text');
  check('max_tokens and temperature are passed on', c.input.max_tokens === 321 && c.input.temperature === 0.4);
  check('thinking is switched off', JSON.stringify(c.input.chat_template_kwargs) === '{"enable_thinking":false}');
}
{
  // the same model for every language: Latin, Cyrillic, Greek, Hindi, Chinese (before, non-Latin text went to a second model)
  const texts = ['Shipped the thing today.', 'Сегодня выпустили обновление.', 'Сьогодні випустили оновлення.', 'Σήμερα κυκλοφόρησε η ενημέρωση.', 'आज अपडेट जारी किया गया।', '今天发布了更新。'];
  const env = withAI(() => chat('ok'));
  for (const t of texts) await ai.ask(env, 's', t);
  check('every language goes to the same model', env.AI.calls.length === texts.length && env.AI.calls.every((c) => c.model === GEMMA));
}

console.log('\nA pinned model');
{
  const llama = withAI(() => chat('ok'), { AI_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' });
  await ai.ask(llama, 's', 'u');
  check('it is the one that is called', llama.AI.calls[0].model === '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  check('a model that does not think gets no thinking switch', !('chat_template_kwargs' in llama.AI.calls[0].input));
  const qwen = withAI(() => chat('ok'), { AI_MODEL: '@cf/qwen/qwen3.8-27b' });
  await ai.ask(qwen, 's', 'u');
  check('a Qwen 3 model gets thinking switched off too', qwen.AI.calls[0].input.chat_template_kwargs?.enable_thinking === false);
  check('extraFor: Gemma 4 and Qwen 3 only', ai.extraFor(GEMMA).chat_template_kwargs && !Object.keys(ai.extraFor('@cf/openai/gpt-oss-20b')).length && !Object.keys(ai.extraFor('@cf/meta/llama-4-scout-17b-16e-instruct')).length);
}

console.log('\nWhat comes back');
{
  check('the chat-completion shape is read', await ai.ask(withAI(() => chat('Answer A')), 's', 'u') === 'Answer A');
  check('the older { response } shape is read too', await ai.ask(withAI(() => ({ response: 'Answer B' })), 's', 'u') === 'Answer B');
  check('a <think> draft is never shown', await ai.ask(withAI(() => chat('<think>let me see…\nsecond line</think>\nThe post.')), 's', 'u') === 'The post.');
  check('Unicode comes back untouched', await ai.ask(withAI(() => chat('Привіт, світе 👋 — «готово»')), 's', 'u') === 'Привіт, світе 👋 — «готово»');
  const empty = await ai.ask(withAI(() => chat('')), 's', 'u').catch((e) => e);
  check('an empty answer is a clear 502', empty instanceof ai.AiError && empty.status === 502);
  const onlyThink = await ai.ask(withAI(() => chat('<think>no answer after thinking</think>')), 's', 'u').catch((e) => e);
  check('an answer that was only a draft counts as empty', onlyThink instanceof ai.AiError && onlyThink.status === 502);
  const none = await ai.ask({}, 's', 'u').catch((e) => e);
  check('no AI binding: 503 "not enabled", as before', none instanceof ai.AiError && none.status === 503 && none.code === 'ai_unavailable');
}

console.log('\nWhen it fails');
await quiet(async () => {
  const flaky = withAI((m, i, n) => { if (n === 1) throw new Error('3040: Capacity temporarily exceeded'); return chat('second try'); });
  check('a capacity error is retried once, on the same model', await ai.ask(flaky, 's', 'u') === 'second try' && flaky.AI.calls.length === 2 && flaky.AI.calls.every((c) => c.model === GEMMA));

  for (const msg of ['5028: model is deprecated', 'AiError: 410 Gone', '410: the model was retired']) {
    const dead = withAI(() => { throw new Error(msg); });
    const e = await ai.ask(dead, 's', 'u').catch((x) => x);
    check(`a retired model is told apart (${msg})`, e instanceof ai.AiError && e.status === 503 && /retired by Cloudflare/.test(e.message) && /AI_MODEL/.test(e.message));
  }
  const spent = await ai.ask(withAI(() => { throw new Error('4006: you have used up your daily free allocation of neurons'); }), 's', 'u').catch((x) => x);
  check('the daily allowance message is kept', spent instanceof ai.AiError && /daily AI allowance/.test(spent.message) && spent.status === 503);
  const other = await ai.ask(withAI(() => { throw new Error('upstream exploded'); }), 's', 'u').catch((x) => x);
  check('anything else is a 500 that is not mistaken for a retired model', other instanceof ai.AiError && other.status === 500 && !/retired/.test(other.message));
  check('a number that merely contains 410 is not a retired model', !/retired/.test((await ai.ask(withAI(() => { throw new Error('request 14100 failed'); }), 's', 'u').catch((x) => x)).message));
});

console.log('\nThe ledger (/admin → AI)');
{
  meter.invalidateAiPrices();   // the price list is cached for a minute: start from the database of this test
  const w = make();
  const price = w.db.prepare('SELECT input_usd_per_m AS i, output_usd_per_m AS o FROM ai_prices WHERE model = ?').get(GEMMA);
  check('schema.sql prices Gemma 4 ($0.10 / $0.30 per million tokens)', price && price.i === 0.1 && price.o === 0.3);
  const env = { ...w, AI: fakeAI(() => chat('Priced answer', { prompt_tokens: 1000, completion_tokens: 500 })) };
  await ai.ask(meter.withAiContext(env, { userId: null, tool: 'tone' }), 's', 'u');
  const row = w.db.prepare('SELECT model, tool, input_tokens AS i, output_tokens AS o, estimated, cost_micro AS cost, ok FROM ai_usage').get();
  check('the call is written with the new model and the tokens Cloudflare reported', row && row.model === GEMMA && row.tool === 'tone' && row.i === 1000 && row.o === 500 && row.estimated === 0 && row.ok === 1);
  check('and it has a price: 1000 × 0.10 + 500 × 0.30 = 250 micro-dollars', row && row.cost === 250, `got ${row?.cost}`);
}

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
