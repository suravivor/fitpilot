import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { listWorkouts } from "@/lib/repo/workouts";
import { logWorkout, workoutLogSchema } from "@/lib/logging";

export const runtime = "edge";

const schema = workoutLogSchema;

export const GET = withViewer(async ({ viewer, req }) => {
  const limit = Math.min(60, Math.max(1, Number(new URL(req.url).searchParams.get("limit") ?? 20)));
  return json({ workouts: await listWorkouts(getDb(), viewer.userId, limit) });
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const { id, duplicate, prs } = await logWorkout(getDb(), viewer, b);
  return json({ ok: true, id, duplicate, prs }, duplicate ? 200 : 201);
});
