// Hydration — a careful personal goal, pace-based reminders and honest summaries.
//  • The goal is a SUGGESTION from body weight and activity (≈30 ml/kg, more on active days), rounded and bounded.
//    It is not a medical number. If the user reported a condition that can limit fluids (kidney, heart, fluid
//    restriction, dialysis…), no goal is suggested at all — the user sets one with their doctor.
//  • A goal the user set themselves always wins and is never replaced.
//  • Water counts toward the goal. Juice and sweet drinks do not: they are food (calories + sugar in the diary).

const MEDICAL = /(כליה|כליות|דיאליז|אי ספיקת לב|אי-ספיקת לב|הגבלת נוזלים|הגבלת שתייה|בצקת|kidney|renal|dialysis|heart failure|fluid restrict|edema|oedema|hyponatr)/i;

export interface WaterGoalInput { weightKg: number | null; activityLevel: string | null; healthNotes: string | null }
export type WaterGoalSuggestion = { kind: "suggested"; ml: number; basis: string } | { kind: "medical" } | { kind: "no_data" };

export function suggestWaterGoal(i: WaterGoalInput): WaterGoalSuggestion {
  if (i.healthNotes && MEDICAL.test(i.healthNotes)) return { kind: "medical" };
  if (!i.weightKg || i.weightKg < 30 || i.weightKg > 300) return { kind: "no_data" };
  const extra = i.activityLevel === "active" || i.activityLevel === "very_active" ? 300 : i.activityLevel === "moderate" ? 150 : 0;
  const ml = Math.round(Math.min(3500, Math.max(1500, i.weightKg * 30 + extra)) / 100) * 100;
  return { kind: "suggested", ml, basis: `${Math.round(i.weightKg)} ק"ג × 30 מ"ל${extra ? ` + ${extra} לפעילות` : ""}` };
}

/** The goal in force today: the user's own goal, else the suggestion, else the stored default. +500 ml on a workout day (not under a medical note). */
export function waterGoalToday(stored: number, custom: boolean, suggestion: WaterGoalSuggestion, trainedToday: boolean): number {
  // Reported medical limit and no goal of the user's own: no goal (0) — no number shown as a target, no reminders.
  if (!custom && suggestion.kind === "medical") return 0;
  const base = custom ? stored : suggestion.kind === "suggested" ? suggestion.ml : stored;
  return trainedToday && suggestion.kind !== "medical" ? base + 500 : base;
}

/** Where the user "should" be by now: the goal spread over the waking day (from wake to 21:00). */
export function expectedByNow(goal: number, nowMin: number, wakeMin = 7 * 60, endMin = 21 * 60): number {
  if (nowMin <= wakeMin) return 0;
  return Math.round(goal * Math.min(1, (nowMin - wakeMin) / (endMin - wakeMin)));
}

/**
 * Whether to remind now, and which of today's two reminder slots it is. Quiet once the goal is reached,
 * right after a logged drink, before 10:30 and after 20:00, and when the user is only slightly behind.
 */
export function waterReminder(p: { goal: number; drankMl: number; nowMin: number; minutesSinceLastDrink: number | null; trainedToday: boolean }): { slot: 1 | 2; behindMl: number } | null {
  if (p.drankMl >= p.goal) return null;
  if (p.nowMin < 10 * 60 + 30 || p.nowMin >= 20 * 60) return null;
  if (p.minutesSinceLastDrink != null && p.minutesSinceLastDrink < 60) return null;
  const behind = expectedByNow(p.goal, p.nowMin) - p.drankMl;
  if (behind < Math.max(500, p.goal * 0.25)) return null;
  return { slot: p.nowMin < 15 * 60 ? 1 : 2, behindMl: Math.round(behind / 50) * 50 };
}

// ───────────────────────── summaries (D1)

/** Water per day for the 7 days ending today (missing days = 0) and the average over days with any entry. */
export async function waterWeek(db: D1Database, userId: string, today: string): Promise<{ days: Array<{ date: string; ml: number }>; avgMl: number | null }> {
  const from = new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10);
  const { results } = await db.prepare(`SELECT local_date, water_ml FROM habit_logs WHERE user_id = ? AND local_date BETWEEN ? AND ?`).bind(userId, from, today).all<{ local_date: string; water_ml: number | null }>();
  const map = new Map((results ?? []).map((r) => [r.local_date, r.water_ml ?? 0]));
  const days = Array.from({ length: 7 }, (_, i) => { const date = new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10); return { date, ml: map.get(date) ?? 0 }; });
  const logged = days.filter((d) => d.ml > 0);
  return { days, avgMl: logged.length ? Math.round(logged.reduce((a, d) => a + d.ml, 0) / logged.length) : null };
}

/**
 * Juice and sweet drinks logged on a day — they are food, not water: calories from the diary entry,
 * sugar only where the source states it (USDA "Sugars, total"); unknown sugar stays unknown.
 */
export async function sweetDrinksOn(db: D1Database, userId: string, date: string): Promise<{ count: number; kcal: number; sugarG: number | null; sugarUnknown: number }> {
  const { results } = await db
    .prepare(
      `SELECT mi.calories_kcal AS kcal, mi.quantity AS q, mi.unit AS unit, f.sugar_per_100 AS sugar
         FROM meal_items mi JOIN meals m ON m.id = mi.meal_id JOIN food_items f ON f.id = mi.food_item_id
        WHERE m.user_id = ? AND m.local_date = ? AND f.category = 'drink' AND mi.calories_kcal > 0
          AND COALESCE(f.alcohol_per_100, 0) = 0`
    )
    .bind(userId, date)
    .all<{ kcal: number; q: number; unit: string; sugar: number | null }>();
  const rows = results ?? [];
  const known = rows.filter((r) => r.sugar != null && (r.unit === "g" || r.unit === "ml"));
  return {
    count: rows.length,
    kcal: Math.round(rows.reduce((a, r) => a + r.kcal, 0)),
    sugarG: known.length ? Math.round(known.reduce((a, r) => a + (r.q * (r.sugar as number)) / 100, 0)) : null,
    sugarUnknown: rows.length - known.length,
  };
}
