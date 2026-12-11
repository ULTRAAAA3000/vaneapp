-- Cowork workspace: brand rules (tone, words to avoid, hashtags every post needs). Run ONCE:  npm run db:migrate:workspace-brand
-- Safe to run again. The rules only ever WARN the people writing and reviewing; they never block or change a post.
CREATE TABLE IF NOT EXISTS workspace_brand (
  workspace_id   TEXT    PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  tone           TEXT    NOT NULL DEFAULT '',
  banned         TEXT    NOT NULL DEFAULT '[]',     -- JSON array of words or short phrases
  required_tags  TEXT    NOT NULL DEFAULT '[]',     -- JSON array of hashtags (with the #)
  updated_at     INTEGER NOT NULL DEFAULT (unixepoch())
);
