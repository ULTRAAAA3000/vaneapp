-- Moderation of profile posts: reports on a post, authors who may not post to the Vane feed, and the notices an author reads in Activity.
-- Three new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- One report per person per post. `post_id` has no foreign key on purpose: the report stays after the post is removed, and `content` / `image`
-- keep what was reported, so the admin can still see what the decision was about.
CREATE TABLE IF NOT EXISTS post_reports (
  id           TEXT    PRIMARY KEY,                              -- uuid
  post_id      TEXT    NOT NULL,
  author_id    TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason       TEXT    NOT NULL,                                 -- a key of POST_REPORT_REASONS in functions/api/lib/postmoderation.ts
  details      TEXT    NOT NULL DEFAULT '',
  content      TEXT    NOT NULL DEFAULT '',
  image        TEXT,
  status       TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'removed')),
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  handled_at   INTEGER,
  UNIQUE (post_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_post_reports_status ON post_reports(status, created_at);

-- A row = this account may not publish to its Vane profile (so not to the feed either). Other networks are not affected.
CREATE TABLE IF NOT EXISTS feed_blocks (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- What moderation tells an author. Shown in the Activity tab of the chat.
CREATE TABLE IF NOT EXISTS moderation_notices (
  id          TEXT    PRIMARY KEY,                               -- uuid
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('post_removed', 'posting_blocked', 'posting_unblocked')),
  post_text   TEXT    NOT NULL DEFAULT '',
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_moderation_notices_user ON moderation_notices(user_id, created_at DESC);
