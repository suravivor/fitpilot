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

-- ── Branded products (barcode): pack size as printed (e.g. "500 גרם"); brand + source date already exist (0012) ──
ALTER TABLE food_items ADD COLUMN package_size TEXT;

-- ── Recipes and their ingredients (Ministry of Health "Tzameret" recipes; other sources later) ─────────
-- A recipe is the composition of a dish that is itself a food (food_item_id, e.g. moh_<code>), so nutrition per
-- 100 g stays the published value; the ingredient list explains what the dish is made of.
CREATE TABLE IF NOT EXISTS food_recipes (
  id TEXT PRIMARY KEY,                    -- '<source>r_<code>', e.g. 'mohr_12345'
  source TEXT NOT NULL,                   -- 'MOH'
  source_ref TEXT NOT NULL,               -- the recipe's code in the source
  food_item_id TEXT REFERENCES food_items(id), -- the dish as a food, when the source has it
  name TEXT,
  total_g REAL,                           -- sum of ingredient grams, when given in grams
  imported_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_food_recipes_food ON food_recipes(food_item_id);

CREATE TABLE IF NOT EXISTS food_recipe_ingredients (
  recipe_id TEXT NOT NULL REFERENCES food_recipes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  ingredient_food_id TEXT REFERENCES food_items(id), -- the ingredient as a food, when known
  source_ingredient_ref TEXT NOT NULL,
  name TEXT,
  grams REAL,                             -- amount in the recipe, when given in grams
  share REAL,                             -- fraction of the recipe (0–1), when given as a percentage
  PRIMARY KEY (recipe_id, position)
);
