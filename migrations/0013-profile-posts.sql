-- Profile posts: a person can publish a post straight to their own public profile (vaneapp.dev/@handle) and like other authors' posts.
--  * `channels.type` gets 'vane' (the profile's own channel, created for you when the profile is switched on). SQLite cannot edit a CHECK in place, so the table is rebuilt.
--  * `profile_post_likes`: who liked which post. `profile_feed_prefs`: whether the "Liked" tab of a profile is public (no row = public).
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has all of it; running this again is harmless, only slower.)
--
-- Safety: dropping `channels` fires ON DELETE CASCADE on `posts` and on `channel_followers`, through posts on `logs`, `post_metrics` and
-- `analytics_bot_hot`, and ON DELETE SET NULL on `logs.channel_id`. Whether or not the platform lets that happen, all of those rows are
-- copied aside first and put back at the end, so nothing is lost either way (the analytics history included).

CREATE TABLE _keep_posts     AS SELECT * FROM posts;
CREATE TABLE _keep_logs      AS SELECT * FROM logs;
CREATE TABLE _keep_metrics   AS SELECT * FROM post_metrics;
CREATE TABLE _keep_followers AS SELECT * FROM channel_followers;
CREATE TABLE _keep_bot_hot   AS SELECT * FROM analytics_bot_hot;

CREATE TABLE channels_new (
  id           TEXT    PRIMARY KEY,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type         TEXT    NOT NULL
               CHECK (type IN ('telegram', 'x', 'linkedin', 'webhook', 'bluesky', 'mastodon', 'threads', 'discord', 'devto', 'reddit', 'facebook', 'pinterest', 'slack', 'hashnode', 'vane')),
  name         TEXT    NOT NULL,
  credentials  TEXT    NOT NULL,
  is_active    INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO channels_new SELECT id, user_id, type, name, credentials, is_active, created_at, updated_at FROM channels;

PRAGMA defer_foreign_keys = on;
DROP TABLE channels;
ALTER TABLE channels_new RENAME TO channels;
CREATE INDEX IF NOT EXISTS idx_channels_user ON channels(user_id);

INSERT OR IGNORE INTO posts SELECT * FROM _keep_posts;
INSERT OR REPLACE INTO logs SELECT * FROM _keep_logs;
INSERT OR IGNORE INTO post_metrics SELECT * FROM _keep_metrics;
INSERT OR IGNORE INTO channel_followers SELECT * FROM _keep_followers;
INSERT OR IGNORE INTO analytics_bot_hot SELECT * FROM _keep_bot_hot;

DROP TABLE _keep_posts;
DROP TABLE _keep_logs;
DROP TABLE _keep_metrics;
DROP TABLE _keep_followers;
DROP TABLE _keep_bot_hot;

-- A like on a post of a public profile. The post row is the profile post itself (posts.channel_id → the author's 'vane' channel).
CREATE TABLE IF NOT EXISTS profile_post_likes (
  post_id     TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_post_likes_user ON profile_post_likes(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS profile_feed_prefs (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_liked  INTEGER NOT NULL DEFAULT 1 CHECK (show_liked IN (0, 1)),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
