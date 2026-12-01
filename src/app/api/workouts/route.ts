import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { detectPRs, listWorkouts, saveWorkout } from "@/lib/repo/workouts";
import { addMessage } from "@/lib/repo/coach";
import { newId } from "@/lib/ids";

export const runtime = "edge";

const setSchema = z.object({
  exerciseId: z.string().max(64).nullable().optional(),
  exerciseName: z.string().trim().min(1).max(80),
  exerciseOrder: z.number().int().min(0).max(100).optional(),
  setNumber: z.number().int().positive().max(50),
  setType: z.enum(["normal", "warmup", "drop", "failure"]).optional().default("normal"),
  reps: z.number().int().min(0).max(500).nullable().optional(),
  weightKg: z.number().min(0).max(1000).nullable().optional(),
  rir: z.number().int().min(0).max(10).nullable().optional(),
  rpe: z.number().min(1).max(10).nullable().optional(),
  supersetGroup: z.string().max(8).nullable().optional(),
});

const schema = z.object({
  clientRequestId: z.string().min(8).max(64).optional(),
  name: z.string().max(80).nullable().optional(),
  planDayId: z.string().max(64).nullable().optional(),
  startedAt: z.string().optional(),
  durationMinutes: z.number().int().min(0).max(600).nullable().optional(),
  feeling: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  sets: z.array(setSchema).min(1).max(200),
});

export const GET = withViewer(async ({ viewer, req }) => {
  const limit = Math.min(60, Math.max(1, Number(new URL(req.url).searchParams.get("limit") ?? 20)));
  return json({ workouts: await listWorkouts(getDb(), viewer.userId, limit) });
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const db = getDb();
  const order = new Map<string, number>();
  const sets = b.sets.map((s) => {
    if (!order.has(s.exerciseName)) order.set(s.exerciseName, order.size);
    return {
      exerciseId: s.exerciseId ?? null,
      exerciseName: s.exerciseName,
      exerciseOrder: s.exerciseOrder ?? order.get(s.exerciseName)!,
      setNumber: s.setNumber,
      setType: s.setType,
      reps: s.reps ?? null,
      weightKg: s.weightKg ?? null,
      rir: s.rir ?? null,
      rpe: s.rpe ?? null,
      supersetGroup: s.supersetGroup ?? null,
    };
  });
  const { id, duplicate } = await saveWorkout(db, viewer.userId, viewer.tz, {
    clientRequestId: b.clientRequestId ?? newId("legacy"),
    name: b.name ?? null,
    planDayId: b.planDayId ?? null,
    startedAt: b.startedAt ?? new Date().toISOString(),
    durationMinutes: b.durationMinutes ?? null,
    feeling: b.feeling ?? null,
    notes: b.notes ?? null,
    sets,
  });
  const prs = duplicate ? [] : await detectPRs(db, viewer.userId, id);
  if (prs.length) {
    const he = viewer.locale === "he";
    await addMessage(db, viewer.userId, {
      role: "coach",
      kind: "milestone",
      dedupeKey: `pr:${id}`,
      body:
        (he ? "שיא אישי חדש 🎉\n" : "New personal record 🎉\n") +
        prs
          .map((p) =>
            p.kind === "weight"
              ? he ? `${p.exercise}: ${p.value} ק"ג (קודם ${p.previous})` : `${p.exercise}: ${p.value} kg (was ${p.previous})`
              : he ? `${p.exercise}: 1RM משוער ${p.value} ק"ג (קודם ${p.previous})` : `${p.exercise}: est. 1RM ${p.value} kg (was ${p.previous})`
          )
          .join("\n"),
      data: { workoutId: id, prs },
    });
  }
  return json({ ok: true, id, duplicate, prs }, duplicate ? 200 : 201);
});
