// Deterministic nutrition arithmetic. The AI never produces calories or
// macros — it names foods and estimates grams; these functions turn
// (reference food, grams) into numbers. Same input → same output, always.

export interface FoodRef {
  id: string;
  user_id?: string | null;
  name: string;
  name_en?: string | null;
  aliases?: string | null;
  category?: string | null;
  calories_per_100: number;
  protein_per_100: number;
  carbs_per_100: number;
  fat_per_100: number;
  fiber_per_100?: number | null;
  serving_g?: number | null;
  serving_label?: string | null;
  source?: string | null;
  verified?: number | null;
  barcode?: string | null;
}

export interface Macros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function macrosFor(food: Pick<FoodRef, "calories_per_100" | "protein_per_100" | "carbs_per_100" | "fat_per_100">, grams: number): Macros {
  const g = Number.isFinite(grams) && grams > 0 ? grams : 0;
  const f = g / 100;
  return {
    calories: Math.round(food.calories_per_100 * f),
    protein: r1(food.protein_per_100 * f),
    carbs: r1(food.carbs_per_100 * f),
    fat: r1(food.fat_per_100 * f),
  };
}

export function sumMacros(list: Macros[]): Macros {
  const s = list.reduce(
    (a, m) => ({ calories: a.calories + m.calories, protein: a.protein + m.protein, carbs: a.carbs + m.carbs, fat: a.fat + m.fat }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );
  return { calories: Math.round(s.calories), protein: r1(s.protein), carbs: r1(s.carbs), fat: r1(s.fat) };
}

/** Convert a user-facing amount to grams. ml are treated as grams (fine for water-like drinks). */
export function toGrams(food: Pick<FoodRef, "serving_g">, amount: number, unit: "g" | "ml" | "serving"): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (unit === "serving") return food.serving_g ? amount * food.serving_g : 0;
  return amount;
}

/** Midpoint of a range, rounded to a sensible step for display/editing. */
export function roundGrams(g: number): number {
  if (g <= 0) return 0;
  if (g < 20) return Math.round(g);
  if (g < 100) return Math.round(g / 5) * 5;
  return Math.round(g / 10) * 10;
}

/** Sanity check for a per-100g row (used when importing / creating foods). */
export function isPlausiblePer100(f: Pick<FoodRef, "calories_per_100" | "protein_per_100" | "carbs_per_100" | "fat_per_100">): boolean {
  const { calories_per_100: k, protein_per_100: p, carbs_per_100: c, fat_per_100: fat } = f;
  if ([k, p, c, fat].some((v) => !Number.isFinite(v) || v < 0)) return false;
  if (k > 950 || p + c + fat > 101) return false;
  const est = p * 4 + c * 4 + fat * 9;
  // allow fiber/alcohol/rounding slack
  return k < 40 || Math.abs(est - k) <= Math.max(60, k * 0.35);
}
