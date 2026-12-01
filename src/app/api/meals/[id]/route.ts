import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { deleteMeal, getDiary, getMeal, totalsOf, updateMeal } from "@/lib/repo/meals";
import { logItemSchema, resolveItems, UnresolvedItemError } from "@/lib/food/resolve";

export const runtime = "edge";

const patchSchema = z.object({
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).nullable().optional(),
  name: z.string().max(80).nullable().optional(),
  items: z.array(logItemSchema).min(1).max(30).optional(),
});

export const GET = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const meal = await getMeal(getDb(), viewer.userId, params.id);
  return meal ? json({ meal }) : fail("NOT_FOUND", 404);
});

export const PATCH = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  const body = await readJson(req, patchSchema);
  const db = getDb();
  let items;
  if (body.items) {
    try {
      items = await resolveItems(db, viewer.userId, body.items);
    } catch (e) {
      if (e instanceof UnresolvedItemError) return fail("UNRESOLVED_ITEM", 422, { item: e.itemName });
      throw e;
    }
  }
  const meal = await updateMeal(db, viewer.userId, params.id, { slot: body.mealSlot, name: body.name, items });
  if (!meal) return fail("NOT_FOUND", 404);
  const day = await getDiary(db, viewer.userId, meal.local_date);
  return json({ ok: true, meal, totals: totalsOf(day) });
});

export const DELETE = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const db = getDb();
  const meal = await getMeal(db, viewer.userId, params.id);
  if (!meal) return fail("NOT_FOUND", 404);
  await deleteMeal(db, viewer.userId, params.id);
  const day = await getDiary(db, viewer.userId, meal.local_date);
  return json({ ok: true, totals: totalsOf(day) });
});
