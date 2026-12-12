/**
 * The AI tools of the dashboard editor (see ../lib/ai.ts, AI_FEATURES_SPEC.md).
 *
 *   GET  /api/ai     → { available, tools, ai: { limit, used, remaining, perGenerationUsd } }
 *   POST /api/ai     { tool, text, tone?, networks? }
 *
 *   tool "clean"     Make it clean: typos, grammar, emoji            → { text }                 free
 *   tool "hashtags"  hashtags for the text                           → { hashtags: [] }         free
 *   tool "tone"      rewrite in tone professional|viral|friendly|tech → { text }                 1 AI credit
 *   tool "hook"      3 opening lines                                  → { options: [] }          1 AI credit
 *   tool "cta"       3 calls to action                                → { options: [] }          1 AI credit
 *   tool "reformat"  one version per network in `networks`            → { variants: [{platform,text,length,limit}] }   1 AI credit
 *   tool "generate"  a finished post from a short idea (`text`)       → { text }                 1 AI credit
 *   tool "plan"      7 post drafts for a topic (`text`)               → { items: [{day,text}] }  1 AI credit
 *   tool "winners"   3 new posts in the pattern of the user's best    → { options: [] }          1 AI credit
 *   tool "repurpose" 4 posts from one long text                       → { items: [{day,text}] }  1 AI credit
 *   tool "review"    check a post before it goes out (`networks`)     → { score, tips, better, checks }   1 AI credit
 *   tool "translate" the post in another language (`lang`)            → { text }                 1 AI credit
 *   tool "ideas"     5 ideas for the next posts (`text` = the focus)  → { options: [] }          1 AI credit
 *
 * The user's voice (ai_voice, /api/ai/voice) is added to every writing tool; `voice: false` in the body turns it off for one call.
 * tone "mine" rewrites in that voice and needs one.
 *
 * `networks` (platform names of the selected channels) makes the answer fit the tightest of them.
 * A credit is taken before the model runs and given back if the model fails.
 */
import { withAiContext } from '../lib/aimeter';
import type { PagesFunction } from '@cloudflare/workers-types';
import type { ChannelType, Env } from '../../../types';
import {
  AiError, FREE_TOOLS, inputLimit, isAiTool, isPremiumTool, PREMIUM_TOOLS, TONES, toolClean, toolCta, toolGenerate, toolHashtags, toolHook,
  toolPlan, toolReformat, toolTone, type Tone,
} from '../lib/ai';
import { requireUser } from '../lib/auth';
import { saveHistory } from '../lib/aihistory';
import { LANGUAGES, toolIdeas, toolRepurpose, toolReview, toolTranslate, toolWinners, voiceBlock } from '../lib/aiplus';
import { fail, failCode, isRecord, json, methodNotAllowed, readJson } from '../lib/http';
import { CONTENT_LIMIT } from '../posts/create';
import { bump, retryAfter } from '../lib/throttle';
import { aiLogStatement, loadSubscription, nowSeconds, releaseAiGeneration, reserveAiGeneration, stopBody, usageSummary } from '../lib/usage';

const FREE_PER_HOUR = 60;
const PAID_PER_HOUR = 60;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const usage = await usageSummary(env, auth.userId, await loadSubscription(env, auth.userId));
  return json({ ok: true, available: !!env.AI, tools: { free: FREE_TOOLS, premium: PREMIUM_TOOLS, tones: TONES, languages: LANGUAGES }, ai: usage.ai });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 16_384);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (!isRecord(body)) return fail(400, 'Body must be a JSON object');

  if (!isAiTool(body.tool)) return failCode(400, 'invalid_tool', 'Unknown AI tool.');
  const tool = body.tool;
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return failCode(400, 'empty_text', tool === 'generate' || tool === 'plan' || tool === 'winners' || tool === 'ideas' ? 'Write a short idea first.' : 'Write some text first.');
  if (text.length > inputLimit(tool)) return failCode(400, 'text_too_long', `The text can be at most ${inputLimit(tool)} characters for this tool.`);

  let networks: ChannelType[] = [];
  if (body.networks !== undefined) {
    if (!Array.isArray(body.networks) || body.networks.length > 12 || !body.networks.every((n) => typeof n === 'string' && n in CONTENT_LIMIT)) {
      return failCode(400, 'invalid_networks', 'networks must be a list of network names.');
    }
    networks = [...new Set(body.networks as ChannelType[])];
  }
  let tone: Tone | null = null;
  if (body.tone !== undefined && body.tone !== null && body.tone !== '') {
    if (typeof body.tone !== 'string' || !(TONES as readonly string[]).includes(body.tone)) return failCode(400, 'invalid_tone', `tone must be one of: ${TONES.join(', ')}`);
    tone = body.tone as Tone;
  }
  if (tool === 'tone' && !tone) return failCode(400, 'invalid_tone', `tone is required: ${TONES.join(', ')}`);
  if (tool === 'reformat' && !networks.length) return failCode(400, 'invalid_networks', 'Choose at least one channel to reformat for.');
  let lang = '';
  if (tool === 'translate') {
    if (typeof body.lang !== 'string' || !(body.lang in LANGUAGES)) return failCode(400, 'invalid_lang', `lang must be one of: ${Object.keys(LANGUAGES).join(', ')}`);
    lang = body.lang;
  }
  if (!env.AI) return failCode(503, 'ai_unavailable', 'AI is not enabled on this server yet.');
  const voice = body.voice === false || ['clean', 'hashtags', 'review', 'translate', 'ideas'].includes(tool) ? { text: '', source: null } : await voiceBlock(env, auth.userId, tool === 'plan' && body.compact === true);
  if (tool === 'tone' && tone === 'mine' && !voice.text) return failCode(400, 'no_voice', 'Add a few of your own posts or a short description under My voice first, then “My voice” knows how you write.');

  // A person can't run the model in a loop: an hour window per kind of tool.
  const premium = isPremiumTool(tool);
  const key = `ai:${premium ? 'paid' : 'free'}:${auth.userId}`;
  const wait = await retryAfter(env, key, premium ? PAID_PER_HOUR : FREE_PER_HOUR);
  if (wait) return failCode(429, 'rate_limited', 'Too many AI requests. Try again a little later.', {}, { 'Retry-After': String(wait) });
  await bump(env, key, 3600);

  const now = nowSeconds();
  const sub = await loadSubscription(env, auth.userId, now);
  let reservation: Awaited<ReturnType<typeof reserveAiGeneration>> | null = null;
  if (premium) {
    reservation = await reserveAiGeneration(env, auth.userId, sub, now);
    if (!reservation.ok) {
      const usage = await usageSummary(env, auth.userId, sub, now);
      const ai = usage.ai;
      // Out of credits: say when they renew and what to do. 'balance' = paying for extra is on but the balance is too small.
      const stop = reservation.code === 'ai_quota_exceeded' ? await stopBody(env, auth.userId, sub, now, 'ai', reservation.reason) : null;
      const message = reservation.code === 'overage_cap_reached'
        ? `Your monthly extra-use limit of $${ai.extra.capUsd} is reached. Raise it in the dashboard (Usage), or wait for the next period.`
        : stop
        ? String(stop.error)
        : ai.offer
          ? `AI Pass gives you ${ai.offer.credits} AI credits a month for $${ai.offer.priceUsd}. Make it clean and hashtags stay free.`
          : ai.perGenerationUsd
            ? `On your plan every AI Pass generation costs $${ai.perGenerationUsd}, and extra-usage billing is not switched on for your account yet, so it cannot run. Make it clean and hashtags are free.`
            : 'Your plan has no AI credits. The free tools (Make it clean, hashtags) still work; choose a plan with the AI Pass for the rest.';
      return failCode(402, reservation.code, message, { ai, ...(stop ? { resetsAt: stop.resetsAt, topUpUrl: stop.topUpUrl, balanceUsd: stop.balanceUsd } : {}) });
    }
  }

  // every model call made below is written to the AI token ledger (/admin → AI) under this user and tool
  const metered = withAiContext(env, { userId: auth.userId, tool });
  try {
    let result: Record<string, unknown>;
    switch (tool) {
      case 'clean': result = { text: await toolClean(metered, text, networks) }; break;
      case 'hashtags': result = { hashtags: await toolHashtags(metered, text) }; break;
      case 'tone': result = { text: await toolTone(metered, text, tone as Tone, networks, voice.text) }; break;
      case 'hook': result = { options: await toolHook(metered, text, voice.text) }; break;
      case 'cta': result = { options: await toolCta(metered, text, voice.text) }; break;
      case 'reformat': result = { variants: await toolReformat(metered, text, networks, voice.text) }; break;
      case 'generate': result = { text: await toolGenerate(metered, text, tone, networks, voice.text) }; break;
      case 'review': result = await toolReview(metered, text, networks); break;
      case 'translate': result = { text: await toolTranslate(metered, text, lang, networks), lang }; break;
      case 'ideas': result = await toolIdeas(metered, auth.userId, text, networks); break;
      case 'winners': result = await toolWinners(metered, auth.userId, text, networks, voice.text); break;
      case 'repurpose': result = await toolRepurpose(metered, text, networks, voice.text); break;
      default: result = { items: await toolPlan(metered, text, networks, voice.text, body.compact === true) };
    }
    // Everything that can still fail comes first; the log row (what the account is billed from) is written last. A request that
    // fails here is refunded below, and then there must be no log row left behind that still says "charged".
    const historyId = await saveHistory(env, auth.userId, tool, text, result);
    if (reservation && reservation.ok) {
      await aiLogStatement(env, { userId: auth.userId, overage: reservation.overage, costMicro: reservation.costMicro, ref: tool, now }).run().catch(() => undefined);
    }
    // The result is made and (if it was a paid credit) logged: failing to read the counters back must not turn it into an error
    // and a refund, so the dashboard just refreshes its own numbers when `ai` is missing.
    const ai = await usageSummary(env, auth.userId, sub, now).then((u) => u.ai, () => undefined);
    return json({ ok: true, tool, ...result, voice: voice.source, historyId, ai });
  } catch (err) {
    if (reservation && reservation.ok) await releaseAiGeneration(env, auth.userId, reservation);
    if (err instanceof AiError) return failCode(err.status, err.code, err.message);
    console.error('ai tool failed', err instanceof Error ? err.message : 'unknown');
    return failCode(500, 'ai_failed', 'Something went wrong. Try again.');
  }
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, POST');
