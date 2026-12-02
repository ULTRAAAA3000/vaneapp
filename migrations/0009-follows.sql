-- Adds follows between public profiles: who follows whom (vaneapp.dev/@handle → Follow). One new table, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

CREATE TABLE IF NOT EXISTS profile_follows (
  follower_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id != followee_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_profile_follows_followee ON profile_follows(followee_id, created_at);
