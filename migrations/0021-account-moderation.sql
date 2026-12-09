-- Moderation of accounts: warnings and bans (temporary or permanent). Reports on a public profile are already in profile_reports.
-- Two new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- A row whose until_at is NULL (permanent) or in the future = the account cannot sign in, use its API keys or publish.
CREATE TABLE IF NOT EXISTS account_bans (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL,
  until_at    INTEGER,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- A warning from moderation. Shown in the Activity tab of the chat.
CREATE TABLE IF NOT EXISTS account_warnings (
  id          TEXT    PRIMARY KEY,                               -- uuid
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_account_warnings_user ON account_warnings(user_id, created_at DESC);
