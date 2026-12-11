-- Inbox: replies, mentions and quotes from your connected Bluesky and Mastodon channels (and, read-only, from the accounts your bot
-- watches with /watch), in one list you answer from. A person's sync state per channel keeps a short-lived Bluesky session and a cursor.
CREATE TABLE IF NOT EXISTS inbox_items (
  id          TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id  TEXT,                              -- the channel it came to (no foreign key: the channels table is rebuilt by some migrations); NULL: a watched account (read-only)
  network     TEXT    NOT NULL,
  ext_key     TEXT    NOT NULL,                  -- the item on its network, e.g. at://… or the Mastodon status uri
  kind        TEXT    NOT NULL DEFAULT 'reply',  -- reply | mention | quote
  author      TEXT    NOT NULL DEFAULT '',
  author_name TEXT    NOT NULL DEFAULT '',
  avatar      TEXT    NOT NULL DEFAULT '',
  text        TEXT    NOT NULL DEFAULT '',
  url         TEXT    NOT NULL DEFAULT '',
  on_text     TEXT    NOT NULL DEFAULT '',       -- what it answers: your post or comment
  reply_ref   TEXT    NOT NULL DEFAULT '',       -- JSON the network needs to answer (Bluesky root/parent, Mastodon status id)
  status      TEXT    NOT NULL DEFAULT 'open',   -- open | done
  replied_at  INTEGER,
  reply_text  TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  found_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (user_id, ext_key)
);
CREATE INDEX IF NOT EXISTS idx_inbox_user ON inbox_items(user_id, status, created_at DESC);
CREATE TABLE IF NOT EXISTS inbox_sync (
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id  TEXT    NOT NULL,
  session_enc TEXT    NOT NULL DEFAULT '',       -- Bluesky access token, encrypted, reused until it expires
  session_exp INTEGER NOT NULL DEFAULT 0,
  primed      INTEGER NOT NULL DEFAULT 0,        -- 0: the first sync fills the list without pinging the Telegram bot
  synced_at   INTEGER NOT NULL DEFAULT 0,
  error       TEXT    NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, channel_id)
);
-- people who opened Inbox: only they are synced by the cron
CREATE TABLE IF NOT EXISTS inbox_users (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  opened_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
