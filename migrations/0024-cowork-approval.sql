-- Cowork approval: items, comments and the journal (closed preview). Three new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed:  npm run db:migrate:cowork-approval  (after db:migrate:cowork)
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- Cowork stage 3: the posts a team proposes, their comments and the journal. A workspace item is NOT a post: it becomes one (in the OWNER'S
-- account, through the same checks as any post) only when the owner approves it and schedules it. An editor can never schedule.
CREATE TABLE IF NOT EXISTS workspace_items (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content       TEXT    NOT NULL,
  channel_ids   TEXT    NOT NULL DEFAULT '[]',                        -- JSON array of the owner's channel ids
  media_url     TEXT,
  scheduled_at  INTEGER,                                              -- the wanted time, unix seconds; checked again when it is scheduled
  status        TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'approved', 'returned', 'scheduled')),
  group_id      TEXT,                                                 -- the post group made when it was scheduled
  decided_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  decided_at    INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_items_ws ON workspace_items(workspace_id, status, updated_at DESC);
CREATE TABLE IF NOT EXISTS workspace_comments (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  item_id       TEXT    NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
  author_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body          TEXT    NOT NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_comments_item ON workspace_comments(item_id, created_at);
CREATE TABLE IF NOT EXISTS workspace_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  item_id       TEXT,
  user_id       TEXT    REFERENCES users(id) ON DELETE SET NULL,
  action        TEXT    NOT NULL,                                     -- created, edited, submitted, withdrawn, approved, returned, scheduled, commented, deleted
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_log_ws ON workspace_log(workspace_id, id DESC);
