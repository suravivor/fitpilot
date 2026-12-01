import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { listExercises } from "@/lib/db";
import { createCustomExercise } from "@/lib/repo/workouts";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer }) => json({ exercises: await listExercises(getDb(), viewer.userId) }));

const schema = z.object({
  name: z.string().trim().min(2).max(80),
  muscleGroups: z.string().max(120).nullable().optional(),
  equipment: z.enum(["barbell", "dumbbell", "bodyweight", "machine", "band", "none"]).nullable().optional(),
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const id = await createCustomExercise(getDb(), viewer.userId, b.name, b.muscleGroups ?? null, b.equipment ?? null);
  return json({ ok: true, id }, 201);
});
