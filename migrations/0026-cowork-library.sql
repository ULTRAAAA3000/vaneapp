-- Cowork shared library (closed preview): the team's snippets and hashtag sets. One new table, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed:  npm run db:migrate:cowork-library
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- Cowork stage 5: the team's shared library of texts (closed preview). Kind 'snippet' = a block of text, 'hashtags' = a set of tags.
-- The team's media are the owner's own Library (read-only for the team), so there is no table for them.
CREATE TABLE IF NOT EXISTS workspace_snippets (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL CHECK (kind IN ('snippet', 'hashtags')),
  title         TEXT    NOT NULL,
  body          TEXT    NOT NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_snippets_ws ON workspace_snippets(workspace_id, kind, updated_at DESC);
