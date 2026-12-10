-- Cowork workspaces, members and invites (closed preview). Three new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed:  npm run db:migrate:cowork
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- Cowork (closed preview, documentation/COWORK_IMPLEMENTATION.md): a workspace is the owner's account shared with a team.
-- One workspace per owner. Members have a role (owner, editor, viewer); an invite holds only the SHA-256 of its token.
CREATE TABLE IF NOT EXISTS workspaces (
  id           TEXT    PRIMARY KEY,                                   -- uuid
  owner_id     TEXT    NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  extra_seats  INTEGER NOT NULL DEFAULT 0 CHECK (extra_seats >= 0 AND extra_seats <= 5),
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT    NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  added_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (workspace_id, user_id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);   -- an account belongs to one workspace
CREATE TABLE IF NOT EXISTS workspace_invites (
  id           TEXT    PRIMARY KEY,                                   -- uuid
  workspace_id TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email        TEXT    NOT NULL,                                      -- lower case; only the account with this e-mail can accept
  role         TEXT    NOT NULL CHECK (role IN ('editor', 'viewer')),
  token_hash   TEXT    NOT NULL UNIQUE,
  expires_at   INTEGER NOT NULL,
  created_by   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws ON workspace_invites(workspace_id);
