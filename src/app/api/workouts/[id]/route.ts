import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { deleteWorkout, getWorkout } from "@/lib/repo/workouts";

export const runtime = "edge";

export const GET = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const w = await getWorkout(getDb(), viewer.userId, params.id);
  return w ? json({ workout: w }) : fail("NOT_FOUND", 404);
});

export const DELETE = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const ok = await deleteWorkout(getDb(), viewer.userId, params.id);
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
