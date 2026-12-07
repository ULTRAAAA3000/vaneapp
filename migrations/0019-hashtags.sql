-- Adds hashtags to profile posts (documentation/HASHTAGS.md): #tags in a post are indexed so that vaneapp's feed can show every post with a
-- tag (feed.vaneapp.dev/tag/<tag>), the trending tags, and the tag suggestions in the composer. Two new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)
-- Posts that were written BEFORE this ran are not in the index yet: sign in to /admin and run the backfill once (documentation/HASHTAGS.md).

-- One row per (post, tag), only for posts on the author's own page (the 'vane' channel). `tag` is the normalised form (NFKC, lower case, no '#').
-- `at` is when the post goes live (its scheduled time): the order of a tag's page and the window of "trending". Whether the post is public
-- (sent, its author live and not hidden) is decided when it is read, never stored here. Removing a post removes its rows.
CREATE TABLE IF NOT EXISTS post_hashtags (
  post_id  TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag      TEXT    NOT NULL,
  at       INTEGER NOT NULL,
  PRIMARY KEY (post_id, tag)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_post_hashtags_tag ON post_hashtags(tag, at DESC, post_id DESC);
CREATE INDEX IF NOT EXISTS idx_post_hashtags_at  ON post_hashtags(at);

-- Tags the admin hid: they are not shown in trending, suggestions or as a page (404), and their posts stay on their authors' profiles.
CREATE TABLE IF NOT EXISTS hashtag_blocks (
  tag         TEXT    PRIMARY KEY,
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
