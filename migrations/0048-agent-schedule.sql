-- When the assistant runs by itself: the hours (0-23, in run_tz) you picked in Vane → Agents or with /times in your bot.
-- last_slot remembers the hour that already ran ("2026-12-11 13"), so one hour never runs twice.
ALTER TABLE notifier_bots ADD COLUMN run_hours TEXT NOT NULL DEFAULT '8,13,19';
ALTER TABLE notifier_bots ADD COLUMN run_tz TEXT NOT NULL DEFAULT 'Europe/Kyiv';
ALTER TABLE notifier_bots ADD COLUMN last_slot TEXT NOT NULL DEFAULT '';
