import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { getPhase, PhaseError, PHASES, setPhase, type Phase } from "@/lib/coach/phases";
import { getActiveGoal } from "@/lib/db";
import { todayLocal } from "@/lib/time";
import { isSameOrigin } from "@/lib/connect/origin";

export const runtime = "edge";

const schema = z.object({ phase: z.enum(PHASES as [Phase, ...Phase[]]), endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();

/**
 * The user chooses their phase. This changes the PACE the weekly engine aims for; the calorie target itself
 * changes only through the weekly check-in, within the same bounds, with an explanation, after approval.
 */
export const POST = withViewer(async ({ viewer, req }) => {
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const b = await readJson(req, schema);
  const db = getDb();
  const today = todayLocal(viewer.tz);
  const goal = await getActiveGoal(db, viewer.userId);
  const current = await getPhase(db, viewer.userId, today, goal?.goal_type);
  try {
    await setPhase(db, viewer.userId, b.phase, today, current, b.endsAt ?? null);
  } catch (e) {
    if (e instanceof PhaseError) return fail(e.code, 422);
    throw e;
  }
  return json({ ok: true, phase: await getPhase(db, viewer.userId, today, goal?.goal_type) });
});
