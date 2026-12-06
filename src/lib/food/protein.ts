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
