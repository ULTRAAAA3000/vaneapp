-- Cowork: clients inside a workspace (an agency's customers) and read-only report links for them. Run ONCE:  npm run db:migrate:workspace-clients
-- Safe to run again. A client is a named group of the owner's channels; posts belong to a client through their channels.
CREATE TABLE IF NOT EXISTS workspace_clients (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  logo_url      TEXT,                                                 -- a picture from the owner's Library, shown on the client's report
  channel_ids   TEXT    NOT NULL DEFAULT '[]',                        -- JSON array of the owner's channel ids
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_clients_name ON workspace_clients(workspace_id, lower(name));
-- A link that shows one client's results, read-only. Only the SHA-256 of the token is stored; the token lives in the link's #fragment.
CREATE TABLE IF NOT EXISTS client_report_links (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  client_id     TEXT    NOT NULL REFERENCES workspace_clients(id) ON DELETE CASCADE,
  token_hash    TEXT    NOT NULL UNIQUE,
  days          INTEGER NOT NULL DEFAULT 30,                          -- the period the report shows: 7, 30 or 90
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  last_used_at  INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_client_report_links_ws ON client_report_links(workspace_id, client_id);
