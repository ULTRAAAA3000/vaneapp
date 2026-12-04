-- Adds the choice of how often the same visitor is announced in your Activity (vaneapp.dev/messages). One new table, so no rebuild is needed.
-- Until a person chooses, the default (once in 3 days) applies, so the setting is the only thing that needs this table.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- visit_gap_days: -1 = no visit alerts, 0 = every visit (at least 30 minutes apart), 1..30 = the same person at most once in that many days.
CREATE TABLE IF NOT EXISTS activity_prefs (
  user_id         TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  visit_gap_days  INTEGER NOT NULL DEFAULT 3 CHECK (visit_gap_days BETWEEN -1 AND 30),
  updated_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
