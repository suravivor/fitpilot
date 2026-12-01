-- FitPilot 2.0 — personal AI coaching platform.
--
-- STRICTLY ADDITIVE: only ADD COLUMN / CREATE TABLE / CREATE INDEX and one
-- backfill of a brand-new column. No existing column, row or table is
-- dropped, renamed or rewritten, so the currently deployed (1.x) code keeps
-- working against this schema — apply this migration BEFORE deploying the
-- 2.0 code.

PRAGMA foreign_keys = ON;

-- ─────────────────────────────────────────────────────────────────────────
-- PROFILE: what the coach needs to know about the person
-- ─────────────────────────────────────────────────────────────────────────
ALTER TABLE user_profiles ADD COLUMN activity_level TEXT;          -- sedentary | light | moderate | active | very_active
ALTER TABLE user_profiles ADD COLUMN training_days_per_week INTEGER;
ALTER TABLE user_profiles ADD COLUMN dietary_prefs TEXT;           -- free text, user-supplied
ALTER TABLE user_profiles ADD COLUMN allergies TEXT;               -- free text, user-supplied
ALTER TABLE user_profiles ADD COLUMN equipment TEXT;               -- gym | home | bodyweight
ALTER TABLE user_profiles ADD COLUMN sex_consent INTEGER NOT NULL DEFAULT 0; -- 1 = user agreed to use sex in BMR formula

-- ─────────────────────────────────────────────────────────────────────────
-- SETTINGS: coaching cadence, notification limits, theme
-- ─────────────────────────────────────────────────────────────────────────
ALTER TABLE user_settings ADD COLUMN morning_time TEXT NOT NULL DEFAULT '08:00';
ALTER TABLE user_settings ADD COLUMN evening_time TEXT NOT NULL DEFAULT '21:00';
ALTER TABLE user_settings ADD COLUMN max_daily_notifications INTEGER NOT NULL DEFAULT 3;
ALTER TABLE user_settings ADD COLUMN theme TEXT NOT NULL DEFAULT 'system'; -- system | light | dark
ALTER TABLE user_settings ADD COLUMN water_goal_ml INTEGER NOT NULL DEFAULT 2500;

-- ─────────────────────────────────────────────────────────────────────────
-- FOOD DATABASE: provenance per food, barcode, servings, search aliases
-- ─────────────────────────────────────────────────────────────────────────
ALTER TABLE food_items ADD COLUMN name_en TEXT;
ALTER TABLE food_items ADD COLUMN aliases TEXT;                     -- '|' separated search terms
ALTER TABLE food_items ADD COLUMN category TEXT;
ALTER TABLE food_items ADD COLUMN source TEXT NOT NULL DEFAULT 'USER'; -- GENERIC_REF | MOH | OFF | USER
ALTER TABLE food_items ADD COLUMN barcode TEXT;
ALTER TABLE food_items ADD COLUMN serving_g REAL;                   -- grams in one typical unit/serving
ALTER TABLE food_items ADD COLUMN serving_label TEXT;               -- e.g. 'פיתה אחת', 'כף'
ALTER TABLE food_items ADD COLUMN fiber_per_100 REAL;
ALTER TABLE food_items ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_food_items_barcode ON food_items(barcode);
CREATE INDEX IF NOT EXISTS idx_food_items_source ON food_items(source, name);

-- ─────────────────────────────────────────────────────────────────────────
-- MEALS: idempotency (no double counting), local calendar day, photo link
-- ─────────────────────────────────────────────────────────────────────────
ALTER TABLE meals ADD COLUMN client_request_id TEXT;
ALTER TABLE meals ADD COLUMN local_date TEXT;                       -- 'YYYY-MM-DD' in the user's timezone
ALTER TABLE meals ADD COLUMN photo_id TEXT;
ALTER TABLE meals ADD COLUMN name TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_meals_client_req ON meals(user_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_meals_user_local_date ON meals(user_id, local_date);

-- Backfill local_date for existing meals. Existing data was written in UTC
-- and every existing profile defaults to Asia/Jerusalem; Israel is UTC+3
-- in summer time (≈ April–October) and UTC+2 otherwise. This is a one-off
-- approximation for history only — new rows get an exact local_date.
UPDATE meals
SET local_date = CASE
  WHEN CAST(strftime('%m', logged_at) AS INTEGER) BETWEEN 4 AND 10 THEN date(logged_at, '+3 hours')
  ELSE date(logged_at, '+2 hours')
END
WHERE local_date IS NULL;

ALTER TABLE meal_items ADD COLUMN food_source TEXT;                 -- DB | USER_FOOD | OFF | MANUAL | AI_ESTIMATE
ALTER TABLE meal_items ADD COLUMN quantity_low REAL;
ALTER TABLE meal_items ADD COLUMN quantity_high REAL;
ALTER TABLE meal_items ADD COLUMN detected_name TEXT;               -- what the vision model called it

ALTER TABLE meal_photos ADD COLUMN content_type TEXT;
ALTER TABLE meal_photos ADD COLUMN stored INTEGER NOT NULL DEFAULT 0; -- 1 = bytes are in R2
ALTER TABLE meal_photos ADD COLUMN model TEXT;
ALTER TABLE meal_photos ADD COLUMN analysis_json TEXT;
ALTER TABLE meal_photos ADD COLUMN deleted_at TEXT;

-- Learns from the user's corrections without touching reference values:
-- "when the camera says X, this user means food Y, usually about N grams".
CREATE TABLE IF NOT EXISTS food_corrections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  detected_key TEXT NOT NULL,
  food_item_id TEXT REFERENCES food_items(id) ON DELETE SET NULL,
  food_name TEXT NOT NULL,
  typical_grams REAL,
  times INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, detected_key)
);

-- ─────────────────────────────────────────────────────────────────────────
-- COACH: conversation + proactive messages, memory, daily tasks, commitments
-- ─────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS coach_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                       -- 'user' | 'coach'
  kind TEXT NOT NULL DEFAULT 'chat',        -- chat | morning | evening | nudge | weekly | accountability | milestone
  body TEXT NOT NULL,
  data_json TEXT,                           -- facts the message was built from (auditability)
  dedupe_key TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coach_messages_dedupe ON coach_messages(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coach_messages_user ON coach_messages(user_id, created_at);

CREATE TABLE IF NOT EXISTS coach_memory (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                       -- preference | constraint | note | decision
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user',      -- user | onboarding | checkin | approval
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_coach_memory_user ON coach_memory(user_id, active);

CREATE TABLE IF NOT EXISTS coach_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,
  kind TEXT NOT NULL,                       -- log_breakfast | hit_protein | workout | weigh_in | water | checkin
  title TEXT NOT NULL,
  done_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, local_date, kind)
);

CREATE TABLE IF NOT EXISTS commitments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                       -- workouts_per_week | weigh_ins_per_week | log_days_per_week
  target_value REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_commitments_user ON commitments(user_id, active);

-- ─────────────────────────────────────────────────────────────────────────
-- PUSH NOTIFICATIONS
-- ─────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT,
  auth TEXT,
  user_agent TEXT,
  failure_count INTEGER NOT NULL DEFAULT 0,
  last_success_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',   -- PENDING | SENT | FAILED | SKIPPED | NO_SUBSCRIPTION
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

-- ─────────────────────────────────────────────────────────────────────────
-- HABITS (water, sleep, energy, hunger, mood — all optional, user-reported)
-- ─────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS habit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,
  water_ml INTEGER,
  sleep_hours REAL,
  energy INTEGER,        -- 1-5
  hunger INTEGER,        -- 1-5
  mood INTEGER,          -- 1-5
  soreness INTEGER,      -- 1-5
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, local_date)
);

-- ─────────────────────────────────────────────────────────────────────────
-- WORKOUTS: set types, supersets, ordering, plan days, idempotency
-- ─────────────────────────────────────────────────────────────────────────
ALTER TABLE workout_sets ADD COLUMN set_type TEXT NOT NULL DEFAULT 'normal'; -- normal | warmup | drop | failure
ALTER TABLE workout_sets ADD COLUMN superset_group TEXT;
ALTER TABLE workout_sets ADD COLUMN exercise_order INTEGER;

ALTER TABLE workouts ADD COLUMN plan_day_id TEXT;
ALTER TABLE workouts ADD COLUMN client_request_id TEXT;
ALTER TABLE workouts ADD COLUMN local_date TEXT;
ALTER TABLE workouts ADD COLUMN feeling INTEGER;                    -- 1-5 how hard it felt
CREATE UNIQUE INDEX IF NOT EXISTS idx_workouts_client_req ON workouts(user_id, client_request_id) WHERE client_request_id IS NOT NULL;
UPDATE workouts
SET local_date = CASE
  WHEN CAST(strftime('%m', started_at) AS INTEGER) BETWEEN 4 AND 10 THEN date(started_at, '+3 hours')
  ELSE date(started_at, '+2 hours')
END
WHERE local_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_workouts_user_local_date ON workouts(user_id, local_date);

ALTER TABLE workout_plans ADD COLUMN description TEXT;
ALTER TABLE workout_plans ADD COLUMN template_key TEXT;

CREATE TABLE IF NOT EXISTS workout_plan_days (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES workout_plans(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_index INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_plan_days_plan ON workout_plan_days(plan_id, day_index);

CREATE TABLE IF NOT EXISTS workout_plan_exercises (
  id TEXT PRIMARY KEY,
  plan_day_id TEXT NOT NULL REFERENCES workout_plan_days(id) ON DELETE CASCADE,
  exercise_id TEXT REFERENCES exercises(id),
  exercise_name TEXT NOT NULL,
  position INTEGER NOT NULL,
  target_sets INTEGER NOT NULL DEFAULT 3,
  rep_min INTEGER NOT NULL DEFAULT 8,
  rep_max INTEGER NOT NULL DEFAULT 12,
  rest_seconds INTEGER NOT NULL DEFAULT 90,
  superset_group TEXT
);
CREATE INDEX IF NOT EXISTS idx_plan_ex_day ON workout_plan_exercises(plan_day_id, position);

-- More global exercises so ready-made plans have what they need.
INSERT OR IGNORE INTO exercises (id, user_id, name, muscle_groups, equipment, instructions, difficulty) VALUES
('ex_rdl', NULL, 'דדליפט רומני (RDL)', 'hamstrings,glutes,back', 'barbell', 'ירידה עם גב ישר וברכיים כפופות מעט עד מתיחה בירך האחורית, חזרה בדחיפת אגן.', 'intermediate'),
('ex_hip_thrust', NULL, 'גשר ישבן (Hip Thrust)', 'glutes,hamstrings', 'barbell', 'גב עליון על ספסל, דחיפת אגן למעלה וכיווץ ישבן בנקודה העליונה.', 'intermediate'),
('ex_leg_curl', NULL, 'כפיפת ברכיים במכונה (Leg Curl)', 'hamstrings', 'machine', 'כיפוף ברכיים בשליטה וחזרה איטית.', 'beginner'),
('ex_leg_extension', NULL, 'פשיטת ברכיים במכונה (Leg Extension)', 'quads', 'machine', 'פשיטת ברכיים עד יישור וחזרה איטית.', 'beginner'),
('ex_calf_raise', NULL, 'הרמות עקבים (Calf Raise)', 'calves', 'machine', 'עלייה על קצות האצבעות והורדה מלאה בשליטה.', 'beginner'),
('ex_goblet_squat', NULL, 'סקוואט גביע (Goblet Squat)', 'quads,glutes', 'dumbbell', 'משקולת צמודה לחזה, ירידה לסקוואט עם גב זקוף.', 'beginner'),
('ex_db_bench', NULL, 'לחיצת חזה עם משקולות (DB Bench Press)', 'chest,triceps,shoulders', 'dumbbell', 'שכיבה על ספסל, דחיפת המשקולות למעלה בשליטה.', 'beginner'),
('ex_cable_fly', NULL, 'פרפר בכבלים (Cable Fly)', 'chest', 'machine', 'קירוב הידיים בקשת רחבה עם מרפקים כפופים מעט.', 'beginner'),
('ex_db_row', NULL, 'חתירה במשקולת יד (DB Row)', 'back,biceps', 'dumbbell', 'יד וברך על ספסל, משיכת המשקולת למותן.', 'beginner'),
('ex_seated_row', NULL, 'חתירה בישיבה בכבל (Seated Row)', 'back,biceps', 'machine', 'משיכת הידית לבטן תוך קירוב שכמות.', 'beginner'),
('ex_face_pull', NULL, 'פייס פול (Face Pull)', 'shoulders,back', 'machine', 'משיכת החבל לכיוון הפנים עם מרפקים גבוהים.', 'beginner'),
('ex_db_shoulder_press', NULL, 'לחיצת כתפיים עם משקולות (DB Shoulder Press)', 'shoulders,triceps', 'dumbbell', 'דחיפת המשקולות מעל הראש בישיבה או בעמידה.', 'beginner'),
('ex_hammer_curl', NULL, 'כפיפת פטישים (Hammer Curl)', 'biceps,forearms', 'dumbbell', 'כפיפת מרפק באחיזה ניטרלית.', 'beginner'),
('ex_overhead_tricep', NULL, 'פשיטת מרפקים מעל הראש (Overhead Extension)', 'triceps', 'dumbbell', 'משקולת מאחורי הראש, פשיטת מרפקים עד יישור.', 'beginner'),
('ex_dips', NULL, 'מקבילים (Dips)', 'chest,triceps,shoulders', 'bodyweight', 'ירידה בשליטה בין המקבילים ודחיפה למעלה.', 'intermediate'),
('ex_inverted_row', NULL, 'חתירה הפוכה (Inverted Row)', 'back,biceps', 'bodyweight', 'גוף ישר מתחת למוט, משיכת החזה אל המוט.', 'beginner'),
('ex_bulgarian_split', NULL, 'סקוואט בולגרי (Bulgarian Split Squat)', 'quads,glutes', 'dumbbell', 'רגל אחורית על ספסל, ירידה אנכית על הרגל הקדמית.', 'intermediate'),
('ex_glute_bridge', NULL, 'גשר עכוז (Glute Bridge)', 'glutes,hamstrings', 'bodyweight', 'שכיבה על הגב, הרמת אגן וכיווץ ישבן.', 'beginner'),
('ex_crunch', NULL, 'כפיפות בטן (Crunch)', 'core', 'bodyweight', 'הרמת השכמות מהרצפה בכיווץ שרירי הבטן.', 'beginner'),
('ex_hanging_leg_raise', NULL, 'הרמות רגליים בתלייה (Hanging Leg Raise)', 'core', 'bodyweight', 'תלייה על מוט והרמת רגליים בשליטה.', 'intermediate');
