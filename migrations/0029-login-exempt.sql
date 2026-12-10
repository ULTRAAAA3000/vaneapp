-- Admin can switch off the second sign-in step (emailed code after 3 idle days; later also 2FA) for one account. Run ONCE:  npm run db:migrate:login-exempt
-- Safe to run again. Without this table sign-in keeps the normal rule for everyone.
CREATE TABLE IF NOT EXISTS user_login_exempt (
  user_id      TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
