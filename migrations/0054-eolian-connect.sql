-- Eolian connect: one-time codes handed to Eolian (eolian.app) after a person presses Allow.
-- The code is exchanged server to server for a new API key named "Eolian"; the key itself is never stored in plain form.
CREATE TABLE IF NOT EXISTS eolian_connect_codes (
  code_hash     TEXT    PRIMARY KEY,                                  -- sha256 of the one-time code
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri  TEXT    NOT NULL,
  expires_at    INTEGER NOT NULL,
  used_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_eolian_connect_codes_exp ON eolian_connect_codes(expires_at);
