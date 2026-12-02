-- Adds the Authors hub table for the promotion program (the star on the Authors page). One new table, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- Authors who joined Vane's promotion program (their application was approved). A row = the small star on their card on the Authors page.
-- The admin can add or remove it by hand (admin → Profiles) when, for example, the author deleted the post.
CREATE TABLE IF NOT EXISTS program_members (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
