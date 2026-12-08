// Every way of adding food (photo, search, barcode, voice/text, favorites,
// manual entry) ends here: the client sends WHAT and HOW MUCH, the server
// computes the numbers. For a database food the client's numbers are
// ignored and recomputed from the reference row — so a tampered or stale
// client can't write wrong values, and every entry method agrees.
import { z } from "zod";
import { macrosFor, alcoholFor } from "./calc";
import { getFoodsByIds } from "../repo/foods";
import type { FoodSource, NewItem } from "../repo/meals";

export const logItemSchema = z.object({
  foodId: z.string().max(64).nullable().optional(),
  name: z.string().trim().min(1).max(120),
  grams: z.number().positive().max(5000),
  unit: z.enum(["g", "ml"]).optional().default("g"),
  // Household unit the user chose (e.g. 2 × "פרוסה"); grams above still drive the numbers.
  unitLabel: z.string().trim().min(1).max(24).nullable().optional(),
  unitCount: z.number().positive().max(100).nullable().optional(),
  preparation: z.enum(["raw", "cooked"]).nullable().optional(),
  // Only used when there is no foodId (user typed their own numbers).
  manual: z
    .object({
      calories: z.number().min(0).max(5000),
      protein: z.number().min(0).max(500),
      carbs: z.number().min(0).max(1000),
      fat: z.number().min(0).max(500),
      // Grams of alcohol (7 kcal/g). Never folded into carbs.
      alcohol: z.number().min(0).max(300).optional(),
    })
    .nullable()
    .optional(),
  // Provenance from the photo/text analysis, kept for transparency.
  detectedName: z.string().max(80).nullable().optional(),
  gramsLow: z.number().min(0).max(5000).nullable().optional(),
  gramsHigh: z.number().min(0).max(5000).nullable().optional(),
  estimated: z.boolean().optional(),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
});

export type LogItem = z.infer<typeof logItemSchema>;

export class UnresolvedItemError extends Error {
  constructor(public itemName: string) {
    super("UNRESOLVED_ITEM");
  }
}

export async function resolveItems(db: D1Database, userId: string, items: LogItem[]): Promise<NewItem[]> {
  const foods = await getFoodsByIds(db, userId, items.map((i) => i.foodId).filter((x): x is string => !!x));
  return items.map((it) => {
    const food = it.foodId ? foods.get(it.foodId) : undefined;
    if (it.foodId && !food) throw new UnresolvedItemError(it.name);
    if (food) {
      const m = macrosFor(food, it.grams);
      const source: FoodSource = food.source === "OFF" ? "OFF" : food.user_id ? "USER_FOOD" : "DB";
      return {
        food_item_id: food.id,
        food_name: it.name || food.name,
        quantity: it.grams,
        unit: it.unit,
        unit_label: it.unitLabel ?? null,
        unit_count: it.unitLabel ? (it.unitCount ?? null) : null,
        alcohol_g: alcoholFor(food, it.grams),
        calories_kcal: m.calories,
        protein_g: m.protein,
        carbs_g: m.carbs,
        fat_g: m.fat,
        // Quantity from a photo/text guess stays flagged as an estimate even
        // though the per-100 g values are reference data.
        is_estimated: it.estimated ?? false,
        confidence: it.confidence ?? (it.estimated ? "MEDIUM" : "HIGH"),
        preparation: it.preparation ?? null,
        food_source: source,
        quantity_low: it.gramsLow ?? null,
        quantity_high: it.gramsHigh ?? null,
        detected_name: it.detectedName ?? null,
      };
    }
    if (!it.manual) throw new UnresolvedItemError(it.name);
    return {
      food_item_id: null,
      food_name: it.name,
      quantity: it.grams,
      unit: it.unit,
      unit_label: it.unitLabel ?? null,
      unit_count: it.unitLabel ? (it.unitCount ?? null) : null,
      alcohol_g: it.manual.alcohol ?? null,
      calories_kcal: it.manual.calories,
      protein_g: it.manual.protein,
      carbs_g: it.manual.carbs,
      fat_g: it.manual.fat,
      // Typed-in numbers: estimates unless the caller says they come from a label/known values.
      is_estimated: it.estimated ?? true,
      confidence: "MEDIUM",
      preparation: it.preparation ?? null,
      food_source: "MANUAL",
      quantity_low: it.gramsLow ?? null,
      quantity_high: it.gramsHigh ?? null,
      detected_name: it.detectedName ?? null,
    };
  });
}
