-- Replies to you: the accounts your own Telegram bot watches (/watch in the bot) and the replies it already told you about.
CREATE TABLE IF NOT EXISTS reply_watch (
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network     TEXT    NOT NULL,                 -- bluesky | mastodon | hn | devto
  handle      TEXT    NOT NULL,
  primed      INTEGER NOT NULL DEFAULT 0,       -- 0: the first check only remembers what is already there, so nothing old floods in
  checked_at  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, network, handle)
);
CREATE TABLE IF NOT EXISTS reply_seen (
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         TEXT    NOT NULL,
  seen_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS idx_reply_watch_checked ON reply_watch(checked_at);
