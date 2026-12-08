-- Replies to comments on a profile post (the feed's post view). One new column and an index.
--
-- Run ONCE on a database that already has migrations/0016-profile-post-comments.sql: Cloudflare -> D1 -> vane-db -> Console,
-- paste this whole file, Execute. (A fresh database from schema.sql already has it.) Without it everything keeps working,
-- only "Reply" under a comment answers that replies are not switched on yet.
--
-- A reply points at its top-level comment (parent_id). Replying to a reply is stored under the same top-level comment, so a
-- thread is exactly two levels deep: comment -> replies. Deleting a comment deletes its replies.
ALTER TABLE profile_post_comments ADD COLUMN parent_id TEXT REFERENCES profile_post_comments(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_post_comments_parent ON profile_post_comments(parent_id, created_at, id);
