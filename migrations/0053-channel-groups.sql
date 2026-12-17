-- Channel groups: a person who runs several products names a group (e.g. "Shop", "Blog") and puts the channels of that product in it.
-- Inbox and Analytics then switch between the groups. functions/api/lib/groups.ts, /api/groups
CREATE TABLE IF NOT EXISTS channel_groups (
  id          TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_cg_user ON channel_groups(user_id, position);
CREATE TABLE IF NOT EXISTS channel_group_members (
  group_id    TEXT NOT NULL REFERENCES channel_groups(id) ON DELETE CASCADE,
  channel_id  TEXT NOT NULL,   -- no foreign key: the channels table is rebuilt whenever a network is added; listGroups joins it, so a deleted channel just drops out
  PRIMARY KEY (group_id, channel_id)
);
CREATE INDEX IF NOT EXISTS idx_cgm_channel ON channel_group_members(channel_id);
