import { getDb } from "@/lib/cf";
import { json, withViewer } from "@/lib/api";
import { getActivePlan, lastSessionsFor, listPlans, nextPlanDay } from "@/lib/repo/workouts";
import { isWorking, recommendNext } from "@/lib/training/progression";

export const runtime = "edge";

/**
 * Everything the live workout screen needs: the plan day (or chosen
 * exercises), what was done last time for each exercise, and a load
 * recommendation per exercise.
 */
export const GET = withViewer(async ({ viewer, req }) => {
  const url = new URL(req.url);
  const dayId = url.searchParams.get("day");
  const extra = (url.searchParams.get("exercises") ?? "").split("|").map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const db = getDb();

  let day = null;
  if (dayId) {
    const plans = await listPlans(db, viewer.userId);
    day = plans.flatMap((p) => p.days).find((d) => d.id === dayId) ?? null;
  } else if (!extra.length) {
    day = await nextPlanDay(db, viewer.userId, await getActivePlan(db, viewer.userId));
  }

  const items = day
    ? day.exercises.map((e) => ({ exerciseId: e.exercise_id, name: e.exercise_name, sets: e.target_sets, repMin: e.rep_min, repMax: e.rep_max, rest: e.rest_seconds, equipment: e.equipment ?? null }))
    : extra.map((name) => ({ exerciseId: null as string | null, name, sets: 3, repMin: 8, repMax: 12, rest: 90, equipment: null as string | null }));

  const history = await lastSessionsFor(db, viewer.userId, items.map((i) => i.name));
  const exercises = items.map((i) => {
    const h = history.get(i.name);
    const last = (h?.last ?? []).filter(isWorking);
    return {
      ...i,
      lastDate: h?.lastDate ?? null,
      last: last.map((s) => ({ reps: s.reps, weightKg: s.weight_kg, rir: s.rir, rpe: s.rpe })),
      advice: recommendNext(last, (h?.prev ?? []).filter(isWorking), i.repMin, i.repMax, i.equipment, viewer.locale),
    };
  });
  return json({ day: day ? { id: day.id, name: day.name } : null, exercises });
});
