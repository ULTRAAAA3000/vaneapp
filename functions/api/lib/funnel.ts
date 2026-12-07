/**
 * The conversion funnel of /admin → Overview.
 *
 * Two kinds of steps. The first two (Visitors, Opened sign-in) count people from the page-view tracker over the chosen period, bots and
 * Cloudflare's own traffic left out (lib/trafficfilter.ts). The rest follow the accounts created in that period, and each of those steps
 * has a time limit: it counts only when it happened within `windowDays` of the sign-up. Without the limit an account from the start of
 * the period that paid a month later was counted, and a long period looked better than it was.
 *
 * Every step counts only the accounts that passed the one before it, so the bars only go down. Per step the funnel says how many came
 * through, how many dropped out and how long it took on average from the sign-up (hours).
 *
 * `open` is the number of sign-ups whose window has not closed yet (they signed up less than `windowDays` ago): they may still convert,
 * so the last days of a period always look a little worse than they will.
 */
import type { Env } from '../../../types';
import { HUMAN_VIEWS } from './trafficfilter';

export interface FunnelStep {
  key: string;
  label: string;
  count: number;
  /** Accounts that reached the previous step and not this one (the first account step has none). */
  dropped: number;
  /** Average hours from the sign-up to this step; null for the steps before it and for a step nobody reached. */
  avgHours: number | null;
}

export interface Funnel { windowDays: number; open: number; steps: FunnelStep[] }

interface Cohort { t0: number; t_channel: number | null; t_post: number | null; t_sent: number | null; t_paid: number | null }

// The accounts of the period, with the first time each one did each thing. 20000 accounts is far above what a period holds.
const COHORT = `SELECT u.created_at t0,
    (SELECT MIN(c.created_at) FROM channels c WHERE c.user_id = u.id AND c.type != 'vane') t_channel,
    (SELECT MIN(p.created_at) FROM posts p WHERE p.user_id = u.id AND p.status <> 'draft') t_post,
    (SELECT MIN(p.sent_at) FROM posts p WHERE p.user_id = u.id AND p.status = 'sent') t_sent,
    (SELECT MIN(o.paid_at) FROM orders o WHERE o.user_id = u.id AND o.status = 'paid') t_paid
  FROM users u WHERE u.created_at >= ?1 LIMIT 20000`;

const STEPS: { key: Exclude<keyof Cohort, 't0'>; id: string; label: string }[] = [
  { key: 't_channel', id: 'channel', label: 'Connected a channel' },
  { key: 't_post', id: 'posted', label: 'Scheduled a post' },
  { key: 't_sent', id: 'sent', label: 'First post sent' },
  { key: 't_paid', id: 'paid', label: 'Paid' },
];

export async function buildFunnel(env: Env, since: number, now: number, windowDays: number): Promise<Funnel> {
  const [visitors, login, cohort] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(DISTINCT visitor_id) n FROM web_views WHERE started_at >= ?1 AND ${HUMAN_VIEWS}`).bind(since),
    env.DB.prepare(`SELECT COUNT(DISTINCT visitor_id) n FROM web_views WHERE started_at >= ?1 AND path = '/login' AND ${HUMAN_VIEWS}`).bind(since),
    env.DB.prepare(COHORT).bind(since),
  ]);
  const n = (r: { results?: unknown[] }): number => ((r.results?.[0] as { n?: number } | undefined)?.n ?? 0);
  const people = (cohort.results ?? []) as unknown as Cohort[];
  const limit = windowDays * 86400;

  const steps: FunnelStep[] = [
    { key: 'visitors', label: 'Visitors', count: n(visitors), dropped: 0, avgHours: null },
    { key: 'login', label: 'Opened sign-in', count: n(login), dropped: 0, avgHours: null },
    { key: 'registered', label: 'Signed up', count: people.length, dropped: 0, avgHours: null },
  ];

  let alive = people;
  for (const s of STEPS) {
    const through = alive.filter((p) => p[s.key] !== null && (p[s.key] as number) - p.t0 <= limit);
    const hours = through.reduce((sum, p) => sum + ((p[s.key] as number) - p.t0) / 3600, 0);
    steps.push({ key: s.id, label: s.label, count: through.length, dropped: alive.length - through.length, avgHours: through.length ? Math.round((hours / through.length) * 10) / 10 : null });
    alive = through;
  }
  return { windowDays, open: people.filter((p) => now - p.t0 < limit).length, steps };
}
