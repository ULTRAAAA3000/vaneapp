-- Cowork client approval link (closed preview): the links table, and a label on a comment written by a client.
--
-- Run ONCE on a database created before this existed:  npm run db:migrate:cowork-client  (after db:migrate:cowork-approval)
-- (A fresh database from schema.sql already has both; do not run this on it: the ALTER would fail because the column is there.)

-- Cowork stage 4: a link for a client who has no account (closed preview). Only the SHA-256 of the token is stored. The link covers the listed
-- items (JSON array of workspace_items ids) and only lets the client approve, return with a comment or comment.
CREATE TABLE IF NOT EXISTS approval_links (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash    TEXT    NOT NULL UNIQUE,
  label         TEXT    NOT NULL DEFAULT '',                          -- who it is for, shown to the client and on their comments
  item_ids      TEXT    NOT NULL DEFAULT '[]',
  created_by    TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  last_used_at  INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_approval_links_ws ON approval_links(workspace_id);

ALTER TABLE workspace_comments ADD COLUMN client_label TEXT;           -- set = written by a client through a link (author_id is then the link's owner)
