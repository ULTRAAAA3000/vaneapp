-- Adds the public author profile table (vaneapp.dev/@handle). A new table, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

CREATE TABLE IF NOT EXISTS profiles (
  user_id         TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  handle          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name            TEXT    NOT NULL DEFAULT '',
  bio             TEXT    NOT NULL DEFAULT '',
  avatar_key      TEXT,
  background_key  TEXT,
  links           TEXT    NOT NULL DEFAULT '[]',
  enabled         INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_profiles_enabled ON profiles(enabled);
