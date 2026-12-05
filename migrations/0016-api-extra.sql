-- Adds the extra API posts an admin can give one account on top of its plan (/admin → Users → API posts). One new table, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- posts: API posts added to every month of the plan (the Free Trial: to its one total); until_at: when it ends (NULL = no end date).
CREATE TABLE IF NOT EXISTS user_api_extra (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  posts       INTEGER NOT NULL CHECK (posts > 0),
  until_at    INTEGER,
  note        TEXT,
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
