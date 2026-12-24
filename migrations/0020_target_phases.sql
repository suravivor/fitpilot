-- 0020 — Transparent adaptive targets (item 2). ADDITIVE ONLY: two new tables, no existing row touched.
-- target_phases: the diet phase the weekly engine works toward. The user chooses it; nothing switches phase
-- by itself. 'diet_break' is temporary (ends_at), then the previous phase resumes.
CREATE TABLE IF NOT EXISTS target_phases (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phase TEXT NOT NULL,                 -- cut | maintain | bulk | diet_break
  started_at TEXT NOT NULL,            -- YYYY-MM-DD
  ends_at TEXT,                        -- YYYY-MM-DD (diet_break), else NULL
  resume_phase TEXT,                   -- what diet_break returns to
  created_at TEXT NOT NULL,
  ended_at TEXT                        -- set when replaced
);
CREATE INDEX IF NOT EXISTS idx_target_phases_user ON target_phases(user_id, created_at);
-- target_changes: EVERY change of the nutrition target, with the explanation the user sees ("why did my target
-- change?"): who/what changed it, from → to, the reason in plain words and the numbers behind it.
CREATE TABLE IF NOT EXISTS target_changes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL,             -- the nutrition_targets row that became active
  kind TEXT NOT NULL,                  -- onboarding | weekly_approved | user_edit | other
  from_json TEXT,                      -- previous {calories, protein, carbs, fat} or NULL
  to_json TEXT NOT NULL,
  reason TEXT NOT NULL,                -- shown to the user as is
  basis_json TEXT,                     -- expenditure range, rate, phase, bounds applied
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_target_changes_user ON target_changes(user_id, created_at);
