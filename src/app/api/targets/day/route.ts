import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { todayLocal } from "@/lib/time";
import { clearDayOverride, setDayOverride } from "@/lib/repo/day-target";

export const runtime = "edge";

// The signed-in user's own action only. There is no Connect scope for targets: an assistant
// can recommend a one-day target, but only the user sets it here.
const schema = z.object({ calories: z.number().int().min(800).max(6000).nullable() }).strict();

/** Sets (or clears, with null) a calorie target for TODAY in the user's timezone. */
export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const date = todayLocal(viewer.tz);
  const db = getDb();
  if (b.calories == null) await clearDayOverride(db, viewer.userId, date);
  else await setDayOverride(db, viewer.userId, date, b.calories);
  return json({ ok: true, date, calories: b.calories });
});
