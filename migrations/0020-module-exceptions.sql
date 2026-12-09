-- Exceptions to the module switches (admin → Modules → Exceptions): accounts for which the switches do not apply, so a module that is off for
-- everybody can still be tried before it opens. One new table, so no rebuild is needed.
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute, or `npm run db:migrate:module-exceptions`.
-- (A fresh database from schema.sql already has it; running this again is harmless. Until it runs, nobody has an exception and nothing else changes.)

CREATE TABLE IF NOT EXISTS module_exceptions (
  user_id   TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  added_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
