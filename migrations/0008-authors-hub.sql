-- Adds the Authors hub tables: what people are into (asked after sign-up) and the admin's side of a public profile. Two new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has them; running this again is harmless.)

-- What a person picked on the screen after sign-up ("What are you into?"): up to 3 topics, ids from functions/api/lib/interests.ts.
-- A row exists once the person answered OR skipped, so no row = not asked yet (the dashboard then sends them to /welcome).
CREATE TABLE IF NOT EXISTS user_interests (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  topics      TEXT    NOT NULL DEFAULT '[]',                 -- JSON array of topic ids
  skipped     INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1)),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- What the admin decided about a public profile (admin → Profiles). Only the admin writes here; a profile without a row is a plain one.
CREATE TABLE IF NOT EXISTS profile_promos (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  verified    INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),   -- the check mark, given by hand only
  hidden      INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),     -- moderation: the profile is not shown or indexed anywhere
  pinned      INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),     -- goes first in the lists; nobody sees that it was pinned by hand
  pin_rank    INTEGER NOT NULL DEFAULT 0,                              -- among pinned profiles the lower number goes first
  pin_until   INTEGER,                                                 -- unix time the pin ends; null = no end
  note        TEXT    NOT NULL DEFAULT '',                             -- the admin's own note, never shown
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_profile_promos_pinned ON profile_promos(pinned, pin_rank);
