import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { copyDay, copyMeal, getDiary, totalsOf } from "@/lib/repo/meals";
import { isValidDateStr, todayLocal } from "@/lib/time";

export const runtime = "edge";

const schema = z.object({
  clientRequestId: z.string().min(8).max(64),
  mealId: z.string().optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
});

export const POST = withViewer(async ({ viewer, req }) => {
  const body = await readJson(req, schema);
  const db = getDb();
  const toDate = body.toDate && isValidDateStr(body.toDate) ? body.toDate : todayLocal(viewer.tz);
  let copied = 0;
  if (body.mealId) {
    const res = await copyMeal(db, viewer.userId, viewer.tz, body.mealId, toDate, body.clientRequestId);
    if (!res) return fail("NOT_FOUND", 404);
    copied = res.duplicate ? 0 : 1;
  } else if (body.fromDate && isValidDateStr(body.fromDate)) {
    if (body.fromDate === toDate) return fail("SAME_DAY", 400);
    copied = await copyDay(db, viewer.userId, viewer.tz, body.fromDate, toDate, body.clientRequestId);
  } else {
    return fail("INVALID_INPUT", 400);
  }
  const day = await getDiary(db, viewer.userId, toDate);
  return json({ ok: true, copied, totals: totalsOf(day) });
});
