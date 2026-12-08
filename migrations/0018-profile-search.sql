-- Search engines and a public profile: an author can switch off the listing of their page (/@handle) in Google and the other engines.
-- 0 = the page carries noindex and is left out of /sitemap-profiles.xml and of the "Similar authors" cards on other profiles.
-- Everybody keeps the default 1: public pages have been indexable all along, and the "Public page" switch has said so.
ALTER TABLE profile_feed_prefs ADD COLUMN show_in_search INTEGER NOT NULL DEFAULT 1 CHECK (show_in_search IN (0, 1));
