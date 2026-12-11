-- Creator: "a brand opened your page" is told at most once a day per page (Telegram, only for people who linked the Analytics bot).
CREATE TABLE IF NOT EXISTS creator_notice (
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  what     TEXT NOT NULL,                                                       -- 'kit' or 'deal:<id>'
  day      TEXT NOT NULL,                                                       -- YYYY-MM-DD (UTC)
  PRIMARY KEY (user_id, what, day)
);
