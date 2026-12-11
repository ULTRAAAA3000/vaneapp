-- Cowork workspace: experiments (the same idea written two ways, compared once both are out). Run ONCE:  npm run db:migrate:workspace-experiments
-- Safe to run again. Posts in an experiment are ordinary workspace posts: they go through approval like any other.
CREATE TABLE IF NOT EXISTS workspace_experiments (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  question      TEXT    NOT NULL DEFAULT '',                          -- "Do posts with a picture get more reactions?"
  a_label       TEXT    NOT NULL,
  b_label       TEXT    NOT NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_experiments_ws ON workspace_experiments(workspace_id);
CREATE TABLE IF NOT EXISTS workspace_experiment_items (
  item_id        TEXT NOT NULL PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,   -- a post is in at most one experiment
  experiment_id  TEXT NOT NULL REFERENCES workspace_experiments(id) ON DELETE CASCADE,
  variant        TEXT NOT NULL CHECK (variant IN ('a', 'b'))
);
CREATE INDEX IF NOT EXISTS idx_workspace_experiment_items_exp ON workspace_experiment_items(experiment_id);
