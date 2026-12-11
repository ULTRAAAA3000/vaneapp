-- Who is in the workspace right now, where their pointer is and what they are touching.
-- One row per member, overwritten every second or two; rows older than a few seconds count as "gone".
CREATE TABLE IF NOT EXISTS workspace_presence (
  workspace_id TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view         TEXT    NOT NULL DEFAULT '',     -- section id: posts, map, ideas …
  item         TEXT    NOT NULL DEFAULT '',     -- the post / idea / task that is open
  node         TEXT    NOT NULL DEFAULT '',     -- the map node or idea note being held
  typing       INTEGER NOT NULL DEFAULT 0,      -- 1 while a text field has focus
  x            REAL,                            -- pointer on the board (board units), NULL when it is elsewhere
  y            REAL,
  nx           REAL,                            -- live position of the node being dragged
  ny           REAL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_presence_seen ON workspace_presence(workspace_id, updated_at);
