-- Access to ONE closed preview for one account (/admin → Users → the account → Closed previews), e.g. Inbox for a tester,
-- without putting the account on the exceptions list (which opens every module). functions/api/lib/moduleexceptions.ts.
CREATE TABLE IF NOT EXISTS module_grants (
  user_id   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module    TEXT    NOT NULL,
  added_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, module)
);
