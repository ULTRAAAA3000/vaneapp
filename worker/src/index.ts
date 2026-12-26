/**
 * vane-cron — a standalone Worker (Pages Functions can't run on a schedule).
 * Cloudflare calls `scheduled()` every minute (see wrangler.toml → [triggers]).
 */
import type { CronEnv } from '../../types';
import { purgeExpiredIdempotencyKeys } from '../../functions/api/lib/idempotency';
import { purgeOldApiUsage } from '../../functions/api/lib/integrations';
import { purgeOauth } from '../../functions/api/lib/oauth';
import { runDueVideoPublications } from '../../functions/api/lib/videopublish';
import { deliverDueWebhooks, purgeOldWebhookDeliveries } from '../../functions/api/lib/webhooks';
import { sweepOrders } from '../../functions/api/lib/billingcheck';
import { runBotAlerts } from '../../functions/api/lib/analyticsbot';
import { runCoworkReports } from '../../functions/api/lib/workspacenotify';
import { sendWeeklyReports } from '../../functions/api/lib/analyticsreport';
import { collectFollowers, collectPostMetrics, purgeOldMetrics } from '../../functions/api/lib/metrics';
import { isPreflightMinute, runPreflight } from './preflight';
import { runFeeds } from '../../functions/api/lib/feeds';
import { runDueLanes } from './dispatch';
import { collectOutsidePosts, purgeOutsidePosts } from '../../functions/api/lib/outside';
import { purgeTempMedia } from '../../functions/api/lib/tempmedia';
import { runPriorityLane } from './priority';
import { isRenewalMinute, renewExpiringTokens } from './tokens';
import { isStorageMinute, runStoragePurge } from './storage';
import { purgeGuests } from '../../functions/api/lib/guest';
import { runReplyWatch } from '../../functions/api/lib/replywatch';
import { runInboxSync } from '../../functions/api/lib/inbox';
export { PresenceRoom } from './presence';

export default {
  async scheduled(_controller: ScheduledController, env: CronEnv, ctx: ExecutionContext): Promise<void> {
    // Paid plans: look ahead one minute and send each post on its own second (see priority.ts). A separate task, so its waiting never
    // holds back the housekeeping below.
    ctx.waitUntil(runPriorityLane(env).then(() => undefined).catch((err) => console.error('vane-cron: priority lane failed:', err instanceof Error ? err.message : 'unknown')));
    ctx.waitUntil(
      // Both lanes, the priority one first: a paid post never waits behind a batch of free ones (see runDueLanes).
      runDueLanes(env)
        .catch((err) => {
          // Don't rethrow: the next minute simply tries again.
          console.error('vane-cron: run failed:', err instanceof Error ? err.message : 'unknown');
        })
        // Vane Studio: publish queued videos to their channels, retry the ones whose pause is over (never blocks or breaks posting).
        .then(() => runDueVideoPublications(env, Math.floor(Date.now() / 1000)))
        .catch((err) => console.error('vane-cron: video publishing failed:', err instanceof Error ? err.message : 'unknown'))
        // Housekeeping: Idempotency-Keys are remembered for 24 hours (a no-op when none has expired, and when the table is not there yet).
        .then(() => purgeExpiredIdempotencyKeys(env, Math.floor(Date.now() / 1000)))
        .catch(() => undefined)
        // Webhooks: send what the posts above just queued (and retries that are due), then tidy up. Never blocks or breaks posting.
        .then(() => deliverDueWebhooks(env, Math.floor(Date.now() / 1000)))
        .then(() => purgeOldWebhookDeliveries(env, Math.floor(Date.now() / 1000)))
        // API usage counters (the admin's Integrations page) are kept for 120 days.
        .then(() => purgeOldApiUsage(env))
        .then(() => purgeOauth(env))
        .catch((err) => console.error('vane-cron: webhooks failed:', err instanceof Error ? err.message : 'unknown'))
        // Payments: expire unpaid orders and find crypto payments whose buyer left the checkout page.
        .then(() => sweepOrders(env as never, Math.floor(Date.now() / 1000)))
        .catch((err) => console.error('vane-cron: payments failed:', err instanceof Error ? err.message : 'unknown'))
        // RSS feeds: turn new items of followed feeds into scheduled posts (each feed is claimed first, so overlapping runs never double-post).
        .then(() => runFeeds(env as never, Math.floor(Date.now() / 1000)))
        .catch((err) => console.error('vane-cron: feeds failed:', err instanceof Error ? err.message : 'unknown'))
        // Every 10 minutes: warn by email, ahead of time, about scheduled posts that will not go out (expired sign-in, switched-off channel, ...).
        .then(() => (isPreflightMinute(Math.floor(Date.now() / 1000)) ? runPreflight(env, Math.floor(Date.now() / 1000)) : undefined))
        .catch((err) => console.error('vane-cron: preflight failed:', err instanceof Error ? err.message : 'unknown'))
        // Analytics: every 5th minute read the results of recently published posts and today's follower counts; once a day tidy up.
        .then(async () => {
          const t = Math.floor(Date.now() / 1000);
          if (Math.floor(t / 60) % 5 === 0) {
            await collectPostMetrics(env, t);
            await collectFollowers(env, t);
            await collectOutsidePosts(env, t).catch((err) => console.error('vane-cron: outside posts failed:', err instanceof Error ? err.message : 'unknown'));
            await sendWeeklyReports(env, t);
            await runBotAlerts(env, t);
            await runCoworkReports(env as never, t);   // Cowork (closed preview): Monday's report to the owners of workspaces
          }
          if (isRenewalMinute(t)) { await purgeOldMetrics(env, t); await purgeOutsidePosts(env, t); }
        })
        .catch((err) => console.error('vane-cron: analytics failed:', err instanceof Error ? err.message : 'unknown'))
        // Every 10 minutes: replies to the accounts people watch with /watch in their own Telegram bot (lib/replywatch.ts)
        .then(() => (Math.floor(Date.now() / 60000) % 10 === 4 ? runReplyWatch(env as never) : undefined))
        .catch((err) => console.error('vane-cron: reply watch failed:', err instanceof Error ? err.message : 'unknown'))
        // Every 10 minutes: Inbox, for the people who use it (lib/inbox.ts)
        .then(() => (Math.floor(Date.now() / 60000) % 10 === 7 ? runInboxSync(env as never) : undefined))
        .catch((err) => console.error('vane-cron: inbox failed:', err instanceof Error ? err.message : 'unknown'))
        // Every 10 minutes: videos that were attached in the editor and have been sent are removed (lib/tempmedia.ts)
        .then(() => (Math.floor(Date.now() / 60000) % 10 === 2 ? purgeTempMedia(env, Math.floor(Date.now() / 1000)) : undefined))
        .catch((err) => console.error('vane-cron: sent videos not removed:', err instanceof Error ? err.message : 'unknown'))
        // Every hour: accounts over their library allowance get 3 days to clean up, then their newest uploads are removed (see storage.ts).
        .then(() => (isStorageMinute(Math.floor(Date.now() / 1000)) ? runStoragePurge(env, Math.floor(Date.now() / 1000)) : undefined))
        .catch((err) => console.error('vane-cron: storage clean-up failed:', err instanceof Error ? err.message : 'unknown'))
        // Every hour: guest accounts (try Vane with no sign-up) that ended two weeks ago are deleted with what they made (see lib/guest.ts).
        .then(() => (isStorageMinute(Math.floor(Date.now() / 1000)) ? purgeGuests(env as never, Math.floor(Date.now() / 1000)) : undefined))
        .catch((err) => console.error('vane-cron: guest clean-up failed:', err instanceof Error ? err.message : 'unknown'))
        // Once a day: renew LinkedIn / Threads sign-ins that are running out (see tokens.ts).
        .then(() => (isRenewalMinute(Math.floor(Date.now() / 1000)) ? renewExpiringTokens(env, Math.floor(Date.now() / 1000)) : undefined))
        .catch((err) => console.error('vane-cron: sign-in renewal failed:', err instanceof Error ? err.message : 'unknown')),
    );
  },

  // The Worker has no public surface (workers_dev is off); this only answers if someone routes to it.
  async fetch(): Promise<Response> {
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<CronEnv>;
