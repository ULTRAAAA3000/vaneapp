-- Cowork workspace: the ideas board (sticky notes with votes and comments) and the mind map. Run ONCE:  npm run db:migrate:workspace-ideas
-- Safe to run again. Ideas and map nodes belong to the workspace, not to a person: when an author leaves, what they wrote stays.
CREATE TABLE IF NOT EXISTS workspace_ideas (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id     TEXT    REFERENCES users(id) ON DELETE SET NULL,
  title         TEXT    NOT NULL,
  body          TEXT    NOT NULL DEFAULT '',
  color         TEXT    NOT NULL DEFAULT 'yellow',                    -- yellow, pink, blue, green, violet, orange
  x             INTEGER NOT NULL DEFAULT 0,                           -- the place on the board
  y             INTEGER NOT NULL DEFAULT 0,
  status        TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'planned', 'used', 'archived')),
  item_id       TEXT,                                                 -- the draft post made from it
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_ideas_ws ON workspace_ideas(workspace_id, status);
CREATE TABLE IF NOT EXISTS workspace_idea_votes (
  idea_id   TEXT NOT NULL REFERENCES workspace_ideas(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (idea_id, user_id)
);
CREATE TABLE IF NOT EXISTS workspace_idea_comments (
  id          TEXT    PRIMARY KEY,
  idea_id     TEXT    NOT NULL REFERENCES workspace_ideas(id) ON DELETE CASCADE,
  author_id   TEXT    REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_idea_comments ON workspace_idea_comments(idea_id, created_at);
CREATE TABLE IF NOT EXISTS workspace_map_nodes (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  label         TEXT    NOT NULL,
  note          TEXT    NOT NULL DEFAULT '',
  color         TEXT    NOT NULL DEFAULT 'violet',
  x             INTEGER NOT NULL DEFAULT 0,
  y             INTEGER NOT NULL DEFAULT 0,
  idea_id       TEXT    REFERENCES workspace_ideas(id) ON DELETE SET NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_map_nodes_ws ON workspace_map_nodes(workspace_id);
CREATE TABLE IF NOT EXISTS workspace_map_edges (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  from_id       TEXT    NOT NULL REFERENCES workspace_map_nodes(id) ON DELETE CASCADE,
  to_id         TEXT    NOT NULL REFERENCES workspace_map_nodes(id) ON DELETE CASCADE,
  UNIQUE (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_map_edges_ws ON workspace_map_edges(workspace_id);
