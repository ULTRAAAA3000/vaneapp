-- Adds the Activity tab of the chat (vaneapp.dev/messages): who visited your profile. Followers and likes are read from the tables that
-- already hold them (profile_follows, profile_post_likes), so only visits are new. Two new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- One row per pair: `visitor_id` opened the public page of `profile_user_id`. `last_at` is the latest visit (a new one counts only 30 minutes after
-- the last), `visits` how many separate visits there were. Rows older than 30 days are not shown and are cleared now and then.
CREATE TABLE IF NOT EXISTS profile_visits (
  profile_user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visitor_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_at         INTEGER NOT NULL DEFAULT (unixepoch()),
  last_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  visits           INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (profile_user_id, visitor_id),
  CHECK (profile_user_id != visitor_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_profile_visits_recent ON profile_visits(profile_user_id, last_at DESC);

-- Per person: whether their own visits are recorded and shown (on by default; turning it off also hides everybody's visits from them), and when they
-- last opened Activity (what is new is everything after it). No row = the defaults.
CREATE TABLE IF NOT EXISTS activity_state (
  user_id         TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_my_visits  INTEGER NOT NULL DEFAULT 1 CHECK (show_my_visits IN (0, 1)),
  seen_at         INTEGER NOT NULL DEFAULT 0,
  updated_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
