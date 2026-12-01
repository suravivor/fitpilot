import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { markSavedMealUsed, type NewMealItem } from "@/lib/db";
import { createMeal, defaultSlotFor, getDiary, totalsOf } from "@/lib/repo/meals";
import { resolveItems, UnresolvedItemError } from "@/lib/food/resolve";
import { isValidDateStr, localMinutes, todayLocal } from "@/lib/time";

export const runtime = "edge";

async function load(db: D1Database, userId: string, id: string) {
  return db
    .prepare(`SELECT * FROM saved_meals WHERE id = ? AND user_id = ?`)
    .bind(id, userId)
    .first<{ id: string; name: string; items_json: string }>();
}

const logSchema = z.object({
  clientRequestId: z.string().min(8).max(64),
  date: z.string().optional(),
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).nullable().optional(),
});

/** Log a saved/favorite meal in one tap. */
export const POST = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  const body = await readJson(req, logSchema);
  const db = getDb();
  const saved = await load(db, viewer.userId, params.id);
  if (!saved) return fail("NOT_FOUND", 404);
  let stored: NewMealItem[] = [];
  try {
    stored = JSON.parse(saved.items_json);
  } catch {
    return fail("CORRUPT_TEMPLATE", 409);
  }
  let items;
  try {
    items = await resolveItems(
      db,
      viewer.userId,
      stored.map((i) => ({
        foodId: i.food_item_id ?? null,
        name: i.food_name,
        grams: i.quantity,
        unit: "g" as const,
        manual: i.food_item_id ? null : { calories: i.calories_kcal, protein: i.protein_g, carbs: i.carbs_g, fat: i.fat_g },
      }))
    );
  } catch (e) {
    if (e instanceof UnresolvedItemError) return fail("UNRESOLVED_ITEM", 422, { item: e.itemName });
    throw e;
  }
  const date = body.date && isValidDateStr(body.date) ? body.date : todayLocal(viewer.tz);
  const { meal, duplicate } = await createMeal(db, viewer.userId, viewer.tz, {
    localDate: date,
    slot: body.mealSlot ?? defaultSlotFor(localMinutes(new Date(), viewer.tz)),
    source: "TEMPLATE",
    name: saved.name,
    clientRequestId: body.clientRequestId,
    items,
  });
  if (!duplicate) await markSavedMealUsed(db, saved.id);
  const day = await getDiary(db, viewer.userId, meal.local_date);
  return json({ ok: true, duplicate, meal, totals: totalsOf(day) }, duplicate ? 200 : 201);
});

export const DELETE = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const res = await getDb().prepare(`DELETE FROM saved_meals WHERE id = ? AND user_id = ?`).bind(params.id, viewer.userId).run();
  return (res.meta?.changes ?? 0) > 0 ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
