/** A person who joined the feed without connecting a network (lib/feedjoin.ts, table feed_accounts): the profile alone is enough to be live. */
export const FEED_ONLY = 'EXISTS (SELECT 1 FROM feed_accounts fa WHERE fa.user_id = p.user_id)';
