// Meal ideas that fit what's left of today's budget. Built from reference
// foods with deterministic arithmetic, filtered by the user's stated
// preferences and allergies — the model is not involved.
import { macrosFor, type FoodRef, type Macros } from "../food/calc";
import type { MealSlot } from "../repo/meals";

type Tag = "meat" | "fish" | "dairy" | "egg" | "nuts" | "gluten" | "soy";

interface Combo {
  key: string;
  name: { he: string; en: string };
  items: Array<[foodId: string, grams: number]>;
  slots: MealSlot[];
  tags: Tag[];
}

export const COMBOS: Combo[] = [
  { key: "cottage_bread", name: { he: "קוטג' 5% עם 2 פרוסות לחם מלא וסלט", en: "Cottage cheese, 2 slices whole-wheat bread, salad" }, items: [["gf_cottage_5", 250], ["gf_bread_whole", 60], ["gf_veg_salad", 150]], slots: ["breakfast", "dinner"], tags: ["dairy", "gluten"] },
  { key: "yogurt_granola", name: { he: "יוגורט חלבון עם גרנולה ותותים", en: "Protein yogurt, granola, strawberries" }, items: [["gf_yogurt_protein", 200], ["gf_granola", 30], ["gf_strawberries", 100]], slots: ["breakfast", "snack"], tags: ["dairy", "gluten", "nuts"] },
  { key: "chicken_rice", name: { he: "חזה עוף, אורז וסלט ירקות", en: "Chicken breast, rice, vegetable salad" }, items: [["gf_chicken_breast_cooked", 150], ["gf_rice_white_cooked", 150], ["gf_veg_salad", 150]], slots: ["lunch", "dinner"], tags: ["meat"] },
  { key: "chicken_salad", name: { he: "סלט גדול עם חזה עוף וכף טחינה", en: "Big salad with chicken breast and tahini" }, items: [["gf_chicken_breast_cooked", 150], ["gf_veg_salad", 250], ["gf_tahini_prepared", 15]], slots: ["lunch", "dinner"], tags: ["meat"] },
  { key: "tuna_pita", name: { he: "פיתה מלאה עם טונה במים וירקות", en: "Whole-wheat pita with tuna and vegetables" }, items: [["gf_tuna_water", 100], ["gf_pita_whole", 75], ["gf_veg_salad", 100]], slots: ["lunch", "dinner"], tags: ["fish", "gluten"] },
  { key: "omelette", name: { he: "חביתה משתי ביצים, פרוסת לחם מלא וסלט", en: "Two-egg omelette, whole-wheat slice, salad" }, items: [["gf_omelette", 120], ["gf_bread_whole", 30], ["gf_veg_salad", 150]], slots: ["breakfast", "dinner"], tags: ["egg", "gluten"] },
  { key: "salmon_sweet_potato", name: { he: "סלמון אפוי עם בטטה וברוקולי", en: "Baked salmon, sweet potato, broccoli" }, items: [["gf_salmon_baked", 150], ["gf_sweet_potato_baked", 150], ["gf_broccoli_cooked", 100]], slots: ["lunch", "dinner"], tags: ["fish"] },
  { key: "shake", name: { he: "שייק חלבון עם בננה וחלב 1%", en: "Protein shake with banana and 1% milk" }, items: [["gf_whey_powder", 30], ["gf_banana", 120], ["gf_milk_1", 250]], slots: ["breakfast", "snack"], tags: ["dairy"] },
  { key: "greek_yogurt", name: { he: "גביע יוגורט יווני 0%", en: "Greek yogurt 0%" }, items: [["gf_greek_yogurt_0", 170]], slots: ["snack", "breakfast"], tags: ["dairy"] },
  { key: "cottage_cup", name: { he: "גביע קוטג' 5% עם מלפפון", en: "Cottage cheese with cucumber" }, items: [["gf_cottage_5", 250], ["gf_cucumber", 100]], slots: ["snack", "dinner"], tags: ["dairy"] },
  { key: "eggs", name: { he: "2 ביצים קשות ועגבנייה", en: "2 hard-boiled eggs and a tomato" }, items: [["gf_egg_boiled", 100], ["gf_tomato", 120]], slots: ["snack", "breakfast"], tags: ["egg"] },
  { key: "turkey_wrap", name: { he: "טורטייה עם פסטרמה הודו וירקות", en: "Tortilla with turkey slices and vegetables" }, items: [["gf_tortilla", 45], ["gf_turkey_deli", 60], ["gf_veg_salad", 80]], slots: ["lunch", "snack"], tags: ["meat", "gluten"] },
  { key: "tofu_quinoa", name: { he: "טופו עם קינואה וירקות", en: "Tofu with quinoa and vegetables" }, items: [["gf_tofu_firm", 150], ["gf_quinoa_cooked", 150], ["gf_veg_salad", 150]], slots: ["lunch", "dinner"], tags: ["soy"] },
  { key: "lentils_rice", name: { he: "עדשים עם אורז מלא וסלט", en: "Lentils, brown rice, salad" }, items: [["gf_lentils_cooked", 180], ["gf_rice_brown_cooked", 120], ["gf_veg_salad", 150]], slots: ["lunch", "dinner"], tags: [] },
  { key: "edamame", name: { he: "קערת אדממה", en: "Bowl of edamame" }, items: [["gf_edamame", 150]], slots: ["snack"], tags: ["soy"] },
];

export const COMBO_FOOD_IDS = [...new Set(COMBOS.flatMap((c) => c.items.map((i) => i[0])))];

function excludedTags(prefs: string | null, allergies: string | null): Set<Tag> {
  const text = `${prefs ?? ""} ${allergies ?? ""}`.toLowerCase();
  const ex = new Set<Tag>();
  const has = (...words: string[]) => words.some((w) => text.includes(w));
  if (has("טבעונ", "vegan")) ["meat", "fish", "dairy", "egg"].forEach((t) => ex.add(t as Tag));
  if (has("צמחונ", "vegetarian")) ["meat", "fish"].forEach((t) => ex.add(t as Tag));
  if (has("חלב", "לקטוז", "dairy", "lactose")) ex.add("dairy");
  if (has("ביצ", "egg")) ex.add("egg");
  if (has("דג", "fish")) ex.add("fish");
  if (has("אגוז", "בוטנ", "nut", "peanut")) ex.add("nuts");
  if (has("גלוטן", "צליאק", "gluten", "celiac")) ex.add("gluten");
  if (has("סויה", "soy")) ex.add("soy");
  if (has("בשר", "meat") && has("לא אוכל", "בלי", "no ")) ex.add("meat");
  return ex;
}

export interface Suggestion {
  key: string;
  name: string;
  macros: Macros;
  /** Portion multiplier applied to the base combo (1 = as listed). */
  portion?: number;
}

/**
 * How many meals are realistically left today, by local time. The suggestion is sized for ONE of
 * them (the next meal), never for the whole remaining day.
 */
export function mealsLeftToday(minutes: number): number {
  if (minutes < 10 * 60) return 3;
  if (minutes < 14 * 60) return 2.5;
  if (minutes < 17 * 60) return 2;
  if (minutes < 20 * 60) return 1.5;
  return 1;
}

/** Calorie size for the next meal: an even share of what's left, kept within sane bounds. */
export function nextMealTarget(remainingCalories: number, minutes: number): number {
  if (remainingCalories <= 0) return 0;
  const share = remainingCalories / mealsLeftToday(minutes);
  return Math.round(Math.min(remainingCalories, Math.max(250, Math.min(share, 1100))));
}

export function suggestMeals(
  foods: Map<string, FoodRef>,
  remaining: { calories: number; protein: number },
  slot: MealSlot,
  prefs: string | null,
  allergies: string | null,
  locale: "he" | "en",
  count = 2,
  /** Size of the next meal (kcal). When given, combos are scaled (×0.75–×2) toward it. */
  targetCalories?: number
): Suggestion[] {
  const ex = excludedTags(prefs, allergies);
  const options: Array<Suggestion & { score: number }> = [];
  for (const c of COMBOS) {
    if (c.tags.some((t) => ex.has(t))) continue;
    if (!c.items.every(([id]) => foods.has(id))) continue;
    const base = c.items.map(([id, g]) => macrosFor(foods.get(id)!, g)).reduce((a, p) => a + p.calories, 0);
    // Scale the whole combo toward the next-meal size, in half-portion steps, never below ×0.75 or above ×2.
    const portion = targetCalories && base > 0 ? Math.min(2, Math.max(0.75, Math.round((targetCalories / base) * 4) / 4)) : 1;
    const parts = c.items.map(([id, g]) => macrosFor(foods.get(id)!, Math.round(g * portion)));
    const m = parts.reduce(
      (a, p) => ({ calories: a.calories + p.calories, protein: a.protein + p.protein, carbs: a.carbs + p.carbs, fat: a.fat + p.fat }),
      { calories: 0, protein: 0, carbs: 0, fat: 0 }
    );
    const macros = { calories: Math.round(m.calories), protein: Math.round(m.protein), carbs: Math.round(m.carbs), fat: Math.round(m.fat) };
    if (macros.calories > remaining.calories + 60) continue;
    // Closer to the protein that's left, without overshooting calories; prefer the right meal slot.
    const proteinFit = remaining.protein > 0 ? Math.min(macros.protein, remaining.protein) / remaining.protein : 0.5;
    const density = macros.protein / Math.max(macros.calories, 1);
    const slotBonus = c.slots.includes(slot) ? 0.25 : 0;
    const sizeFit = targetCalories ? 1 - Math.min(1, Math.abs(macros.calories - targetCalories) / targetCalories) : 0;
    options.push({ key: c.key, name: c.name[locale], macros, portion, score: proteinFit + density * 4 + slotBonus + sizeFit * 0.5 });
  }
  return options.sort((a, b) => b.score - a.score).slice(0, count).map(({ score: _s, ...rest }) => rest);
}
