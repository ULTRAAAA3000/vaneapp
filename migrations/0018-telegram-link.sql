-- Quick Connect without posting a code in the channel.
-- telegram_link_codes: a one-time payload for t.me/<bot>?start=<code> (15 minutes). Pressing Start in the bot ties
--   that Telegram account to the Vane account (telegram_accounts).
-- telegram_accounts: which Telegram account belongs to which Vane account. When that account adds the shared bot to a
--   channel as an administrator, Telegram itself tells the bot who added it (my_chat_member), so the channel is proven
--   to be theirs without any message in the channel. The proof is stored as a verified telegram_verifications row.
CREATE TABLE IF NOT EXISTS telegram_link_codes (
  code        TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tglc_user ON telegram_link_codes(user_id);

CREATE TABLE IF NOT EXISTS telegram_accounts (
  user_id      TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tg_user_id   TEXT    NOT NULL UNIQUE,                    -- Telegram's numeric user id (can exceed 2^31, kept as text)
  tg_username  TEXT,
  linked_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
