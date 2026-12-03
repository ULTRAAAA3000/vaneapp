-- Adds chat between public profiles (vaneapp.dev/messages): chat requests, messages, blocks and reports. Five new tables, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it; running this again is harmless.)

-- One row per pair of people (user_a < user_b, so a pair can never have two chats). `requester_id` is who asked to chat; the other person
-- accepts or declines. Only while status = 'active' can both write; while 'pending' the requester may send one intro message.
CREATE TABLE IF NOT EXISTS chats (
  id               TEXT    PRIMARY KEY,
  user_a           TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b           TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requester_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status           TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined')),
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at       INTEGER NOT NULL DEFAULT (unixepoch()),   -- last change of status
  last_message_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (user_a, user_b),
  CHECK (user_a < user_b),
  CHECK (requester_id = user_a OR requester_id = user_b)
);
CREATE INDEX IF NOT EXISTS idx_chats_a ON chats(user_a, last_message_at);
CREATE INDEX IF NOT EXISTS idx_chats_b ON chats(user_b, last_message_at);

CREATE TABLE IF NOT EXISTS chat_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     TEXT    NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_chat ON chat_messages(chat_id, id);

-- How far each person has read in each chat (everything after it is unread).
CREATE TABLE IF NOT EXISTS chat_reads (
  chat_id       TEXT    NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, user_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS chat_blocks (
  blocker_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id != blocked_id)
) WITHOUT ROWID;

-- Reports from a chat, read in /admin → Chats (the admin sees only the last messages of a reported chat).
CREATE TABLE IF NOT EXISTS chat_reports (
  id           TEXT    PRIMARY KEY,
  chat_id      TEXT    NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  reporter_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason       TEXT    NOT NULL,
  note         TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_chat_reports_open ON chat_reports(resolved_at, created_at);
