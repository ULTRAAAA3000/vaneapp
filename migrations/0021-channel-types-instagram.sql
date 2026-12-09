-- Lets `channels.type` hold Instagram (posts from Vane Post). SQLite cannot edit a CHECK in place, so the table is rebuilt.
--
-- Run ONCE on a database created before this existed, after the earlier migrations: npm run db:migrate:instagram
-- (A fresh database from schema.sql already has the new CHECK; running this again is harmless, only slower.)
--
-- Safety: dropping `channels` cascades into every table that hangs off a channel or a post, so each of them is copied aside
-- first and put back at the end, so nothing is lost either way.

CREATE TABLE _keep_posts AS SELECT * FROM posts;
CREATE TABLE _keep_logs AS SELECT * FROM logs;
CREATE TABLE _keep_metrics AS SELECT * FROM post_metrics;
CREATE TABLE _keep_followers AS SELECT * FROM channel_followers;
CREATE TABLE _keep_bot_hot AS SELECT * FROM analytics_bot_hot;
CREATE TABLE _keep_likes AS SELECT * FROM profile_post_likes;
CREATE TABLE _keep_reposts AS SELECT * FROM profile_post_reposts;
CREATE TABLE _keep_comments AS SELECT * FROM profile_post_comments;
CREATE TABLE _keep_hashtags AS SELECT * FROM post_hashtags;

CREATE TABLE channels_new (
  id           TEXT    PRIMARY KEY,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type         TEXT    NOT NULL
               CHECK (type IN ('telegram', 'x', 'linkedin', 'webhook', 'bluesky', 'mastodon', 'threads', 'discord', 'devto', 'reddit', 'facebook', 'instagram', 'pinterest', 'slack', 'hashnode', 'vane')),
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
INSERT OR IGNORE INTO profile_post_likes SELECT * FROM _keep_likes;
INSERT OR IGNORE INTO profile_post_reposts SELECT * FROM _keep_reposts;
INSERT OR IGNORE INTO profile_post_comments SELECT * FROM _keep_comments;
INSERT OR IGNORE INTO post_hashtags SELECT * FROM _keep_hashtags;

DROP TABLE _keep_posts;
DROP TABLE _keep_logs;
DROP TABLE _keep_metrics;
DROP TABLE _keep_followers;
DROP TABLE _keep_bot_hot;
DROP TABLE _keep_likes;
DROP TABLE _keep_reposts;
DROP TABLE _keep_comments;
DROP TABLE _keep_hashtags;
