-- Cowork workspace: the team playbook (findings the team decided to keep). Run ONCE:  npm run db:migrate:workspace-playbook
-- Safe to run again. An entry is a short statement with the numbers it rests on; it stays when the person who saved it leaves.
CREATE TABLE IF NOT EXISTS workspace_playbook (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  claim         TEXT    NOT NULL,                                     -- "Posts with a question get ~40% more reactions"
  advice        TEXT    NOT NULL DEFAULT '',                          -- what to do about it
  n             INTEGER NOT NULL DEFAULT 0,                           -- how many posts it rests on
  confidence    TEXT    NOT NULL DEFAULT 'low',
  saved_by      TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (workspace_id, claim)
);
