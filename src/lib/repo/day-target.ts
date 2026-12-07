// Task 2.6: a calorie target for ONE local date. The global target is never changed:
// the override lives in its own table and simply stops applying on the next date.
import type { NutritionTarget } from "@/lib/db";

export interface DayOverride {
  local_date: string;
  calories_kcal: number;
}

export async function getDayOverride(db: D1Database, userId: string, date: string): Promise<DayOverride | null> {
  return db.prepare(`SELECT local_date, calories_kcal FROM daily_target_overrides WHERE user_id = ? AND local_date = ?`).bind(userId, date).first<DayOverride>();
}

export async function setDayOverride(db: D1Database, userId: string, date: string, calories: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO daily_target_overrides (user_id, local_date, calories_kcal) VALUES (?, ?, ?)
       ON CONFLICT(user_id, local_date) DO UPDATE SET calories_kcal = excluded.calories_kcal, created_at = datetime('now')`
    )
    .bind(userId, date, Math.round(calories))
    .run();
}

export async function clearDayOverride(db: D1Database, userId: string, date: string): Promise<void> {
  await db.prepare(`DELETE FROM daily_target_overrides WHERE user_id = ? AND local_date = ?`).bind(userId, date).run();
}

/**
 * The target that applies on a date. Protein and fat stay as set (they protect muscle and
 * health); the calorie difference is absorbed by carbs, never below zero.
 */
export function applyDayOverride<T extends Pick<NutritionTarget, "calories_kcal" | "protein_g" | "carbs_g" | "fat_g">>(
  target: T | null,
  override: DayOverride | null
): (T & { dayOverride?: { calories: number; base: number } }) | null {
  if (!target || !override) return target;
  const carbs = Math.max(0, Math.round((override.calories_kcal - target.protein_g * 4 - target.fat_g * 9) / 4));
  return { ...target, calories_kcal: override.calories_kcal, carbs_g: carbs, dayOverride: { calories: override.calories_kcal, base: target.calories_kcal } };
}
