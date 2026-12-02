-- Adds the Authors hub tables for promotion applications and profile reports, and two indexes for the invite-link numbers. New tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has them; running this again is harmless.)

-- An author's proof that they told people about Vane (a link to their post and / or a screenshot). The admin approves or turns it down
-- (admin → Profiles); on approval the profile is pinned and, if the admin wishes, gets the check mark.
CREATE TABLE IF NOT EXISTS promo_applications (
  id              TEXT    PRIMARY KEY,                           -- uuid
  user_id         TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proof_url       TEXT    NOT NULL DEFAULT '',                   -- public https address of the post
  screenshot_key  TEXT,                                          -- R2 key of an uploaded image (media_assets), same bucket as post media
  message         TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reply           TEXT    NOT NULL DEFAULT '',                   -- what the author is told when it is not approved
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_at      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_promo_apps_status ON promo_applications(status, created_at);
CREATE INDEX IF NOT EXISTS idx_promo_apps_user   ON promo_applications(user_id, created_at);

-- "Report" on a public profile: anybody can send one, the admin sees them in admin → Profiles.
CREATE TABLE IF NOT EXISTS profile_reports (
  id               TEXT    PRIMARY KEY,                          -- uuid
  profile_user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason           TEXT    NOT NULL,                             -- a key of REPORT_REASONS in functions/api/lib/applications.ts
  details          TEXT    NOT NULL DEFAULT '',
  ip_hash          TEXT,
  status           TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  handled_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_profile_reports_status  ON profile_reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_profile_reports_profile ON profile_reports(profile_user_id, status);

-- The invite link of an author is /?utm_source=ref-<8 characters of the user id>. Its visits and sign-ups are read by that value.
CREATE INDEX IF NOT EXISTS idx_wv_utm ON web_views(utm_source);
CREATE INDEX IF NOT EXISTS idx_ua_utm ON user_attribution(utm_source);
