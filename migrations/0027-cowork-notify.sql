-- Cowork stage 6 (closed preview): who is told about what, which channels a member may use, and when the weekly report went out.
--
-- Run ONCE on a database created before this existed:  npm run db:migrate:cowork-notify  (after db:migrate:cowork)
-- (A fresh database from schema.sql already has these columns; do not run this on it: the ALTER would fail because the columns are there.)

ALTER TABLE workspace_members ADD COLUMN notify_email INTEGER NOT NULL DEFAULT 1 CHECK (notify_email IN (0, 1));
ALTER TABLE workspace_members ADD COLUMN notify_telegram INTEGER NOT NULL DEFAULT 1 CHECK (notify_telegram IN (0, 1));
ALTER TABLE workspace_members ADD COLUMN channel_ids TEXT;
ALTER TABLE workspaces ADD COLUMN report_sent_at INTEGER;
