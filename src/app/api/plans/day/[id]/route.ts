import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { updatePlanDay } from "@/lib/repo/workouts";

export const runtime = "edge";

const schema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  exercises: z
    .array(
      z.object({
        exerciseId: z.string().max(64).nullable(),
        exerciseName: z.string().trim().min(1).max(80),
        sets: z.number().int().min(1).max(10),
        repMin: z.number().int().min(1).max(100),
        repMax: z.number().int().min(1).max(100),
        rest: z.number().int().min(0).max(600),
      })
    )
    .min(1)
    .max(15),
});

export const PUT = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  const b = await readJson(req, schema);
  const ok = await updatePlanDay(
    getDb(),
    viewer.userId,
    params.id,
    b.name,
    b.exercises.map((e) => ({ ...e, repMax: Math.max(e.repMin, e.repMax) }))
  );
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
