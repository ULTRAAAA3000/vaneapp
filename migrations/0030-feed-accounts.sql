-- Accounts that joined the feed without connecting any network ("feed only", the app on Google Play). One row = this person is live in the feed
-- with only their Vane profile channel. Nothing else changes for them: they are people with a profile, posts, follows and the same moderation.
-- terms_at is when they accepted the Terms and the community rules while joining (required by Google Play for apps with user content).
--
-- Run ONCE, and BEFORE the code that reads it is deployed (the feed, authors, follows and activity lists look at this table):
-- Cloudflare → D1 → vane-db → Console, paste this whole file, Execute. (A fresh database from schema.sql already has it; running this again is harmless.)

CREATE TABLE IF NOT EXISTS feed_accounts (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  terms_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
