-- Comments on a profile post (the feed and the public vaneapp.dev/@handle page). One new table, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

CREATE TABLE IF NOT EXISTS profile_post_comments (
  id          TEXT    PRIMARY KEY,
  post_id     TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_post_comments_post ON profile_post_comments(post_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_post_comments_user ON profile_post_comments(user_id, created_at DESC);
