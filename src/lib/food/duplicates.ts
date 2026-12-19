// One duplicate rule for the whole app: the in-app diary AND Connect meal proposals.
// A new item is "similar" to an item already logged the same day when it is the same
// food (same foodId, or the same normalised name) in the same meal slot.
// The result only drives a non-blocking warning: the user can always add anyway.

export function normName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // "(הערכת תמונה)" and similar annotations
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface DayMeal {
  meal_slot: string | null;
  logged_at?: string | null;
  items: Array<{ food_item_id: string | null; food_name: string; quantity: number }>;
}

export interface SimilarHit {
  name: string;
  slot: string | null;
  quantity: number;
  time: string | null;
}

export function similarEntries(
  newItems: Array<{ foodId?: string | null; name: string }>,
  dayMeals: DayMeal[],
  slot: string | null | undefined
): SimilarHit[] {
  const hits: SimilarHit[] = [];
  for (const m of dayMeals) {
    if (slot && m.meal_slot && m.meal_slot !== slot) continue;
    for (const it of m.items) {
      const match = newItems.some((n) => (n.foodId && it.food_item_id && n.foodId === it.food_item_id) || normName(n.name) === normName(it.food_name));
      if (match) hits.push({ name: it.food_name, slot: m.meal_slot, quantity: it.quantity, time: (m.logged_at ?? "").slice(11, 16) || null });
    }
  }
  return hits.slice(0, 5);
}
