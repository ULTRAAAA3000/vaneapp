-- The Vane Inbox bot: its own Telegram bot that tells every account about new replies, mentions and comments in Inbox.
-- One chat per account (inbox_bot); the one-time /start links last 15 minutes (inbox_bot_links). functions/api/lib/inboxbot.ts
CREATE TABLE IF NOT EXISTS inbox_bot (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  chat_id     TEXT    NOT NULL UNIQUE,
  lang        TEXT    NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'ru')),
  alerts      INTEGER NOT NULL DEFAULT 1 CHECK (alerts IN (0, 1)),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS inbox_bot_links (
  code        TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ibl_user ON inbox_bot_links(user_id);
