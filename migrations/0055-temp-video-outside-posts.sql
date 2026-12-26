-- 1) A video attached in the editor is not kept: it waits here until its posts have gone out, then the file and the row are removed.
--    functions/api/lib/tempmedia.ts
-- 2) Posts a person published in the network's own app (a Bluesky video, for example), so Analytics counts them too.
--    functions/api/lib/outside.ts
CREATE TABLE IF NOT EXISTS temp_media (
  r2_key      TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  size_bytes  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_temp_media_user ON temp_media(user_id);

CREATE TABLE IF NOT EXISTS outside_posts (
  id           TEXT    PRIMARY KEY,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id   TEXT    NOT NULL,   -- no foreign key: the channels table is rebuilt whenever a network is added; every reader joins it
  external_id  TEXT    NOT NULL,
  content      TEXT    NOT NULL DEFAULT '',
  media        TEXT    NOT NULL DEFAULT '' CHECK (media IN ('', 'image', 'video')),
  sent_at      INTEGER NOT NULL,
  stage        INTEGER NOT NULL,   -- as in post_metrics: the age the numbers below were read at
  taken_at     INTEGER NOT NULL,
  likes        INTEGER,
  replies      INTEGER,
  reposts      INTEGER,
  day_likes    INTEGER,            -- the numbers a day after publishing, for comparing posts at the same age
  day_replies  INTEGER,
  day_reposts  INTEGER,
  UNIQUE (channel_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_outside_user ON outside_posts(user_id, sent_at);
CREATE TABLE IF NOT EXISTS outside_sync (
  channel_id  TEXT    PRIMARY KEY,
  checked_at  INTEGER NOT NULL
);
