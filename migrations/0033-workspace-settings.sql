-- Cowork workspace: per-workspace settings. Run ONCE:  npm run db:migrate:workspace-settings
-- Safe to run again.
CREATE TABLE IF NOT EXISTS workspace_settings (
  workspace_id      TEXT    PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  analytics_viewers INTEGER NOT NULL DEFAULT 0     -- 1 = members with the Viewer role may also open Analytics (read-only)
);
