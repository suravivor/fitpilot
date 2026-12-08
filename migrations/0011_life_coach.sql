-- FitPilot Life Coach: opening measurements (first 48h) and one unified weekly check-in.
-- Additive only: three nullable/defaulted columns on user_settings and one on check_ins. No data is changed.
--
--   checkin_day            0=Sunday … 6=Saturday. The weekly event (measurements + check-in). Default Sunday.
--   measure_snooze_until   ISO UTC. "Later" on the measurement prompt: no prompt/push until then.
--   checkin_skipped_cycle  YYYY-MM-DD (the event date). "Not this week": that one event is skipped.
--
-- The code reads these with safe defaults, so it also runs before this migration is applied.
ALTER TABLE user_settings ADD COLUMN checkin_day INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_settings ADD COLUMN measure_snooze_until TEXT;
ALTER TABLE user_settings ADD COLUMN checkin_skipped_cycle TEXT;
-- Weekly check-in: "how ready do you feel to train?" (1-5). Nullable; older rows stay as they are.
ALTER TABLE check_ins ADD COLUMN readiness_level INTEGER;
