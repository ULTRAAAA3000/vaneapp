-- Moderation of comments on profile posts: reports, a ban from commenting, and the notices the author reads in Activity.
-- Three new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- A report on a comment. It keeps a copy of the text (the comment may be deleted), so comment_id is not a foreign key.
CREATE TABLE IF NOT EXISTS comment_reports (
  id          TEXT    PRIMARY KEY,                               -- uuid
  comment_id  TEXT    NOT NULL,
  post_id     TEXT    NOT NULL,
  author_id   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_id TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL,                                  -- a key of POST_REPORT_REASONS in functions/api/lib/postmoderation.ts
  details     TEXT    NOT NULL DEFAULT '',
  body        TEXT    NOT NULL,                                  -- the comment as it was reported
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'removed')),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  handled_at  INTEGER,
  UNIQUE (comment_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_comment_reports_status ON comment_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comment_reports_author ON comment_reports(author_id, status);

-- A row here = this account may not comment or reply.
CREATE TABLE IF NOT EXISTS comment_blocks (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- What the author reads in the Activity tab of the chat (a removed comment, all comments removed, commenting switched off or on).
CREATE TABLE IF NOT EXISTS comment_notices (
  id          TEXT    PRIMARY KEY,                               -- uuid
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('comment_removed', 'comments_removed', 'commenting_blocked', 'commenting_unblocked')),
  post_text   TEXT    NOT NULL DEFAULT '',                       -- the start of the comment (comment_removed) or how many were removed (comments_removed)
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_comment_notices_user ON comment_notices(user_id, created_at DESC);
