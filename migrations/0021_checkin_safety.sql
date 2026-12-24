-- 0021 — Rich, safer check-in (item 3). ADDITIVE ONLY: two new tables.
-- checkin_safety: the extra answers of one check-in (sleep hours, pain, safety screen) and the escalation result.
-- safety_holds: an active urgent (level 3) hold pauses the coach's reminders, training and deficit suggestions
-- until the user says they are OK; a level 2 hold stops deeper cuts and extra load until the next check-in.
CREATE TABLE IF NOT EXISTS checkin_safety (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  level INTEGER NOT NULL,              -- 0 none | 1 soft adjustment | 2 see a professional | 3 urgent
  reasons_json TEXT NOT NULL,          -- reason codes
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checkin_safety_user ON checkin_safety(user_id, created_at);
CREATE TABLE IF NOT EXISTS safety_holds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,              -- 2 | 3
  reasons_json TEXT NOT NULL,
  started_at TEXT NOT NULL,
  cleared_at TEXT,                     -- user tapped "I'm OK" (3) / next check-in without the reason (2)
  cleared_by TEXT                      -- user | checkin
);
CREATE INDEX IF NOT EXISTS idx_safety_holds_user ON safety_holds(user_id, cleared_at);
