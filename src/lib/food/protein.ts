import type { MealSlot } from "@/lib/repo/meals";

export const SLOT_ORDER: MealSlot[] = ["breakfast", "lunch", "snack", "dinner"];
export const SLOT_LABEL_HE: Record<MealSlot, string> = { breakfast: "בוקר", lunch: "צהריים", snack: "ביניים", dinner: "ערב" };

/** Protein per meal slot for one day; null = nothing logged in that slot yet. */
export function proteinBySlot(meals: Array<{ meal_slot: string | null; items: Array<{ protein_g: number }> }>): Record<MealSlot, number | null> {
  const out: Record<MealSlot, number | null> = { breakfast: null, lunch: null, snack: null, dinner: null };
  for (const m of meals) {
    const slot = (SLOT_ORDER as string[]).includes(m.meal_slot ?? "") ? (m.meal_slot as MealSlot) : "snack";
    const p = m.items.reduce((a, i) => a + (i.protein_g || 0), 0);
    out[slot] = Math.round(((out[slot] ?? 0) + p) * 10) / 10;
  }
  return out;
}

export interface SlotTotals { protein: number; kcal: number }

/** Protein and calories per meal slot for one day; null = nothing logged in that slot yet. */
export function totalsBySlot(meals: Array<{ meal_slot: string | null; items: Array<{ protein_g: number; calories_kcal: number }> }>): Record<MealSlot, SlotTotals | null> {
  const out: Record<MealSlot, SlotTotals | null> = { breakfast: null, lunch: null, snack: null, dinner: null };
  for (const m of meals) {
    const slot = (SLOT_ORDER as string[]).includes(m.meal_slot ?? "") ? (m.meal_slot as MealSlot) : "snack";
    const cur = out[slot] ?? { protein: 0, kcal: 0 };
    for (const i of m.items) { cur.protein += i.protein_g || 0; cur.kcal += i.calories_kcal || 0; }
    out[slot] = { protein: Math.round(cur.protein * 10) / 10, kcal: Math.round(cur.kcal) };
  }
  return out;
}

// When each main meal usually ends (local minutes). Snacks are not counted as a "next meal".
const MEAL_END: Array<[MealSlot, number]> = [["breakfast", 11 * 60], ["lunch", 16 * 60], ["dinner", 22 * 60]];

/**
 * A gentle hint for the NEXT meal only: the protein still missing today, spread over the main meals
 * that are still ahead and not logged yet. Returns null when the goal is met, the day is over, or it is too small to matter.
 */
export function nextMealProtein(remainingProtein: number, nowMinutes: number, logged: Record<MealSlot, SlotTotals | null>): { slot: MealSlot; grams: number; mealsLeft: number } | null {
  if (!(remainingProtein >= 10)) return null;
  const ahead = MEAL_END.filter(([slot, end]) => end > nowMinutes && logged[slot] == null).map(([slot]) => slot);
  if (ahead.length === 0) return null;
  const grams = Math.round(Math.min(60, Math.max(15, remainingProtein / ahead.length)) / 5) * 5;
  return { slot: ahead[0], grams, mealsLeft: ahead.length };
}
