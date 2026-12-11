-- Link click counts: a link in a post can be swapped for vaneapp.dev/l/<code>, which counts the click and redirects.
-- One row per link per channel, so the media kit shows which link and on which network it was clicked.
CREATE TABLE IF NOT EXISTS link_clicks (
  code          TEXT    PRIMARY KEY,
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id      TEXT,
  network       TEXT    NOT NULL DEFAULT '',
  url           TEXT    NOT NULL,      -- the link as the author wrote it (what the media kit shows)
  target        TEXT    NOT NULL,      -- where the visitor is sent: the same link, with utm_source when the post asked for it
  clicks        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  last_click_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_link_clicks_user ON link_clicks (user_id, created_at DESC);
