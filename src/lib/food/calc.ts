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
  /** Grams of alcohol per 100 g/ml (7 kcal/g, never counted as carbs). */
  alcohol_per_100?: number | null;
  /** Extra household units, JSON [{"label":"כף","g":15}]. */
  units?: string | null;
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

export const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9, alcohol: 7 } as const;

/** Energy implied by the macros, alcohol included. */
export function energyFromMacros(m: { protein: number; carbs: number; fat: number; alcohol?: number | null }): number {
  return m.protein * KCAL_PER_G.protein + m.carbs * KCAL_PER_G.carbs + m.fat * KCAL_PER_G.fat + (m.alcohol ?? 0) * KCAL_PER_G.alcohol;
}

/**
 * Are typed-in totals consistent? Calories-only entries (all macros 0) are always fine.
 * Otherwise P×4 + C×4 + F×9 + Alcohol×7 must be within rounding/fiber slack of the calories.
 */
export function manualMacrosConsistent(m: { calories: number; protein: number; carbs: number; fat: number; alcohol?: number | null }): boolean {
  if (m.protein === 0 && m.carbs === 0 && m.fat === 0 && !m.alcohol) return true;
  const est = energyFromMacros(m);
  return Math.abs(est - m.calories) <= Math.max(25, m.calories * 0.2);
}

/** Alcohol grams for an amount of a food (null when the food has no alcohol). */
export function alcoholFor(food: Pick<FoodRef, "alcohol_per_100">, grams: number): number | null {
  if (!food.alcohol_per_100) return null;
  return r1((food.alcohol_per_100 * Math.max(0, grams)) / 100);
}

export interface FoodUnit {
  label: string;
  g: number;
}

/** The units a food can be measured in: its serving + any extra household units. Grams always remain available. */
export function unitsFor(food: Pick<FoodRef, "serving_g" | "serving_label" | "units">): FoodUnit[] {
  const out: FoodUnit[] = [];
  if (food.serving_g && food.serving_label) out.push({ label: food.serving_label, g: food.serving_g });
  if (food.units) {
    try {
      const extra = JSON.parse(food.units) as unknown;
      if (Array.isArray(extra))
        for (const u of extra) {
          const label = typeof u?.label === "string" ? u.label.trim().slice(0, 24) : "";
          const g = Number(u?.g);
          if (label && Number.isFinite(g) && g > 0 && g <= 3000 && !out.some((x) => x.label === label)) out.push({ label, g });
        }
    } catch {
      /* malformed JSON: grams only */
    }
  }
  return out;
}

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
  const a = (f as { alcohol_per_100?: number | null }).alcohol_per_100 ?? 0;
  if ([k, p, c, fat, a].some((v) => !Number.isFinite(v) || v < 0)) return false;
  if (k > 950 || p + c + fat + a > 101) return false;
  const est = energyFromMacros({ protein: p, carbs: c, fat, alcohol: a });
  // allow fiber/rounding slack (alcohol is now counted explicitly at 7 kcal/g)
  return k < 40 || Math.abs(est - k) <= Math.max(60, k * 0.35);
}
