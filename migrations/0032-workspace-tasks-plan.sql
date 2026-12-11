-- Cowork workspace: tasks, campaigns and goals. Run ONCE:  npm run db:migrate:workspace-plan
-- Safe to run again. Tasks and campaigns belong to the workspace; when a person is deleted their tasks stay (unassigned).
CREATE TABLE IF NOT EXISTS workspace_campaigns (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  color         TEXT    NOT NULL DEFAULT 'violet',
  starts        TEXT    NOT NULL,                                     -- YYYY-MM-DD
  ends          TEXT    NOT NULL,
  note          TEXT    NOT NULL DEFAULT '',
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_campaigns_ws ON workspace_campaigns(workspace_id, starts);
CREATE TABLE IF NOT EXISTS workspace_goals (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title         TEXT    NOT NULL,
  target        INTEGER NOT NULL DEFAULT 0,
  current       INTEGER NOT NULL DEFAULT 0,
  unit          TEXT    NOT NULL DEFAULT '',                          -- "posts", "followers" …
  due           TEXT,
  campaign_id   TEXT    REFERENCES workspace_campaigns(id) ON DELETE SET NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_goals_ws ON workspace_goals(workspace_id);
CREATE TABLE IF NOT EXISTS workspace_tasks (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title         TEXT    NOT NULL,
  notes         TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  assignee_id   TEXT    REFERENCES users(id) ON DELETE SET NULL,
  due           TEXT,                                                 -- YYYY-MM-DD
  item_id       TEXT,                                                 -- a post this task is about
  campaign_id   TEXT    REFERENCES workspace_campaigns(id) ON DELETE SET NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_tasks_ws ON workspace_tasks(workspace_id, status);
