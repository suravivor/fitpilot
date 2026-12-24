// One duplicate rule for the whole app: the in-app diary AND Connect meal proposals.
// A new item is "similar" to an item already logged the same day, in the same meal slot, when it is the same
// food (same foodId, or the same normalised name) — or a VARIANT of the same dish: "בגט טונה" vs
// "בגט עם טונה וביצה" (same main word), or names that share most of their words.
// Real case (2026-12): two versions of a baguette (520 + 300 kcal) were both approved and counted together.
// The result drives a warning with choices (replace / merge / add anyway); it never silently blocks.

export function normName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // "(הערכת תמונה)" and similar annotations
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Connector and size words that say nothing about WHICH dish it is.
const STOP = new Set([
  "עם", "של", "בלי", "ללא", "על", "גם", "או", "ועוד", "מנה", "מנת", "חצי", "רבע", "שליש", "קטן", "קטנה", "גדול", "גדולה", "בינוני", "בינונית",
  "with", "and", "of", "the", "a", "an", "no", "without", "small", "large", "medium", "half", "portion",
]);

/** Significant words, with the Hebrew conjunction/prefix "ו" dropped ("וביצה" → "ביצה"). */
export function nameTokens(name: string): string[] {
  return normName(name)
    .split(" ")
    .map((t) => (t.length > 2 && t.startsWith("ו") ? t.slice(1) : t))
    .filter((t) => t.length >= 2 && !STOP.has(t) && !/^\d+$/.test(t));
}

/** Same food or a variant of the same dish. Deliberately generous: a false warning costs one tap. */
export function similarNames(a: string, b: string): boolean {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return false;
  // Same main word (the dish): "בגט טונה" ~ "בגט עם חביתה". Only for real words (3+ letters).
  if (ta[0] === tb[0] && ta[0].length >= 3) return true;
  const A = new Set(ta);
  const B = new Set(tb);
  const inter = [...A].filter((t) => B.has(t)).length;
  return inter / new Set([...A, ...B]).size >= 0.5;
}

export interface DayMeal {
  id?: string;
  name?: string | null;
  meal_slot: string | null;
  logged_at?: string | null;
  items: Array<{ food_item_id: string | null; food_name: string; quantity: number; calories_kcal?: number }>;
}

export interface SimilarHit {
  name: string;
  slot: string | null;
  quantity: number;
  time: string | null;
  /** The logged meal it belongs to (for "replace" / "merge"). */
  mealId: string | null;
  calories: number | null;
}

export function similarEntries(
  newItems: Array<{ foodId?: string | null; name: string }>,
  dayMeals: DayMeal[],
  slot: string | null | undefined,
  newMealName?: string | null
): SimilarHit[] {
  const hits: SimilarHit[] = [];
  const names = [...newItems.map((n) => n.name), ...(newMealName ? [newMealName] : [])];
  for (const m of dayMeals) {
    if (slot && m.meal_slot && m.meal_slot !== slot) continue;
    const mealNameHit = !!m.name && names.some((n) => similarNames(n, m.name!));
    for (const it of m.items) {
      const match =
        mealNameHit ||
        newItems.some((n) => (n.foodId && it.food_item_id && n.foodId === it.food_item_id) || similarNames(n.name, it.food_name)) ||
        (!!newMealName && similarNames(newMealName, it.food_name));
      if (match)
        hits.push({
          name: it.food_name,
          slot: m.meal_slot,
          quantity: it.quantity,
          time: (m.logged_at ?? "").slice(11, 16) || null,
          mealId: m.id ?? null,
          calories: typeof it.calories_kcal === "number" ? Math.round(it.calories_kcal) : null,
        });
    }
  }
  return hits.slice(0, 5);
}
