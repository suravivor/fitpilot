import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { createMeal, defaultSlotFor, getDiary, totalsOf } from "@/lib/repo/meals";
import { logItemSchema, resolveItems, UnresolvedItemError } from "@/lib/food/resolve";
import { isValidDateStr, localMinutes, todayLocal } from "@/lib/time";

export const runtime = "edge";

const schema = z.object({
  clientRequestId: z.string().min(8).max(64).optional(),
  date: z.string().optional(), // local 'YYYY-MM-DD' (defaults to today)
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).nullable().optional(),
  name: z.string().max(80).nullable().optional(),
  source: z.enum(["MANUAL", "TEMPLATE", "BARCODE", "TEXT_AI"]).optional(),
  items: z.array(logItemSchema).min(1).max(30),
});

export const GET = withViewer(async ({ viewer, req }) => {
  const url = new URL(req.url);
  const qd = url.searchParams.get("date");
  const date = isValidDateStr(qd) ? qd : todayLocal(viewer.tz);
  const meals = await getDiary(getDb(), viewer.userId, date);
  return json({ date, meals, totals: totalsOf(meals) });
});

export const POST = withViewer(async ({ viewer, req }) => {
  const body = await readJson(req, schema);
  const db = getDb();
  const today = todayLocal(viewer.tz);
  const date = body.date && isValidDateStr(body.date) ? body.date : today;
  let items;
  try {
    items = await resolveItems(db, viewer.userId, body.items);
  } catch (e) {
    if (e instanceof UnresolvedItemError) return fail("UNRESOLVED_ITEM", 422, { item: e.itemName });
    throw e;
  }
  const { meal, duplicate } = await createMeal(db, viewer.userId, viewer.tz, {
    localDate: date,
    // Logging for a past day keeps the meal on that day; time = now.
    slot: body.mealSlot ?? defaultSlotFor(localMinutes(new Date(), viewer.tz)),
    source: body.source ?? "MANUAL",
    name: body.name ?? null,
    clientRequestId: body.clientRequestId ?? null,
    items,
  });
  const dayMeals = await getDiary(db, viewer.userId, meal.local_date);
  return json({ ok: true, duplicate, meal, totals: totalsOf(dayMeals) }, duplicate ? 200 : 201);
});
