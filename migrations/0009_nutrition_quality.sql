-- 0009: nutrition quality (PRD v1.2 tasks 2.2, 2.3, 2.6, 2.7). ADDITIVE ONLY.
-- No existing column, row value or table is changed except filling the new
-- columns for a few generic reference foods. Safe to apply before deploying
-- the code that uses it; old code ignores the new columns.

-- 2.2 Units: the unit the user chose ("פרוסה" ×2), next to the grams that drive the math.
ALTER TABLE meal_items ADD COLUMN unit_label TEXT;     -- e.g. 'פרוסה', 'בקבוק' (NULL = grams/ml)
ALTER TABLE meal_items ADD COLUMN unit_count REAL;     -- e.g. 2 (NULL = grams/ml)
-- Extra household units per food, beyond serving_g/serving_label: JSON [{"label":"כף","g":15}]
ALTER TABLE food_items ADD COLUMN units TEXT;

-- 2.3 Alcohol: 7 kcal/g, never folded into carbs.
ALTER TABLE meal_items ADD COLUMN alcohol_g REAL;
ALTER TABLE food_items ADD COLUMN alcohol_per_100 REAL;

-- 2.6 A calorie target for ONE local date; the global target is untouched.
CREATE TABLE IF NOT EXISTS daily_target_overrides (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,                -- 'YYYY-MM-DD' in the user's timezone
  calories_kcal INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, local_date)
);

-- 2.7 Recipes reuse saved_meals (kind = 'recipe'): how many servings the ingredients make.
ALTER TABLE saved_meals ADD COLUMN servings REAL;

-- Reference data for the new columns (generic foods only; values per 100 g/ml).
UPDATE food_items SET alcohol_per_100 = 3.9 WHERE id = 'gf_beer' AND user_id IS NULL AND alcohol_per_100 IS NULL;
UPDATE food_items SET alcohol_per_100 = 10.5 WHERE id = 'gf_wine_red' AND user_id IS NULL AND alcohol_per_100 IS NULL;
UPDATE food_items SET units = '[{"label":"כוס","g":240},{"label":"כף","g":15}]' WHERE id IN ('gf_milk_3','gf_milk_1') AND user_id IS NULL AND units IS NULL;
UPDATE food_items SET units = '[{"label":"פחית","g":330},{"label":"בקבוק חצי ליטר","g":500}]' WHERE id = 'gf_beer' AND user_id IS NULL AND units IS NULL;
UPDATE food_items SET units = '[{"label":"כוס","g":150}]' WHERE id = 'gf_wine_red' AND user_id IS NULL AND units IS NULL;
UPDATE food_items SET units = '[{"label":"פחית","g":330},{"label":"כוס","g":250}]' WHERE id = 'gf_cola' AND user_id IS NULL AND units IS NULL;

-- 6.3 Standalone FitPilot reminders the user can switch separately (default on, like the others).
ALTER TABLE user_settings ADD COLUMN water_reminders INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_settings ADD COLUMN weigh_reminders INTEGER NOT NULL DEFAULT 1;
