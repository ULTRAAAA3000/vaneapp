-- Your own Telegram bot for messages from your assistant (Claude, a scheduled task): the token is stored encrypted,
-- the chat is found when you press Start in the bot, and a daily counter keeps it from becoming a firehose.
CREATE TABLE IF NOT EXISTS notifier_bots (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_enc   TEXT    NOT NULL,
  chat_id     TEXT    NOT NULL,
  bot_name    TEXT    NOT NULL DEFAULT '',
  day         TEXT    NOT NULL DEFAULT '',
  sent        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
