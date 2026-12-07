-- 0013 — Product completion (7.12.2026). ADDITIVE ONLY: new tables, new nullable columns, new indexes.
-- No existing row is changed or deleted. Safe to run once; the release installer backs up and verifies first.

-- ── Learning coach: every recommendation has an id, a lifecycle and a measured outcome ──────────────
-- event_id is the coach event's dedupe key (e.g. "protein:2026-12-07"). The same id is carried by the in-app
-- message, the Push notification and the assistant's report_delivery — one event, one id, every channel.
CREATE TABLE IF NOT EXISTS coach_recommendations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  topic TEXT NOT NULL,                    -- protein | water | calories | meal_log | quiet_check | workout | missed_workout | weigh_in
  local_date TEXT NOT NULL,               -- the user's day the recommendation was made
  baseline REAL,                          -- the measured value when it was made (e.g. protein so far today)
  target REAL,                            -- what "done" means (e.g. protein goal)
  status TEXT NOT NULL DEFAULT 'suggested', -- suggested | accepted | rejected | done | ignored | missed
  channel TEXT NOT NULL DEFAULT 'app',    -- app | push | assistant (the last channel that delivered it)
  suggested_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,                      -- accept / reject (in the app or reported by the assistant)
  due_date TEXT NOT NULL,                 -- last local day on which doing it still counts
  outcome TEXT,                           -- followed | not_followed (measured from the user's data, never self-reported only)
  outcome_value REAL,
  evaluated_at TEXT,
  UNIQUE (user_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_coach_recs_open ON coach_recommendations(user_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_coach_recs_topic ON coach_recommendations(user_id, topic, suggested_at);

-- ── Push reliability: when a notification was opened (tapped) on the device ─────────────────────────
ALTER TABLE notifications ADD COLUMN opened_at TEXT;
