CREATE TABLE IF NOT EXISTS profile_post_reposts (
  post_id     TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_post_reposts_user ON profile_post_reposts(user_id, created_at DESC);

ALTER TABLE profile_feed_prefs ADD COLUMN show_reposted INTEGER NOT NULL DEFAULT 1;
