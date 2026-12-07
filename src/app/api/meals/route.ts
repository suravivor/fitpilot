import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { getDiary, totalsOf } from "@/lib/repo/meals";
import { UnresolvedItemError } from "@/lib/food/resolve";
import { isValidDateStr, todayLocal } from "@/lib/time";
import { logMeal, mealLogSchema } from "@/lib/logging";

export const runtime = "edge";

const schema = mealLogSchema;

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
  let res;
  try {
    res = await logMeal(db, viewer, body);
  } catch (e) {
    if (e instanceof UnresolvedItemError) return fail("UNRESOLVED_ITEM", 422, { item: e.itemName });
    throw e;
  }
  const { meal, duplicate } = res;
  const dayMeals = await getDiary(db, viewer.userId, meal.local_date);
  return json({ ok: true, duplicate, meal, totals: totalsOf(dayMeals) }, duplicate ? 200 : 201);
});
