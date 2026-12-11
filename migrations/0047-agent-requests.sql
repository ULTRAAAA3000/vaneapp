-- "Run now" from your own Telegram bot: the bot's webhook address carries a secret, and a message to the bot ("/run …") becomes a request
-- that the assistant picks up through the MCP tool vane_next_request.
ALTER TABLE notifier_bots ADD COLUMN hook_secret TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS agent_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text        TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  taken_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_requests_user ON agent_requests(user_id, taken_at, id);
