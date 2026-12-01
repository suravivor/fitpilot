import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { deletePlan, setActivePlan } from "@/lib/repo/workouts";

export const runtime = "edge";

/** Make this plan the active one. */
export const PATCH = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const ok = await setActivePlan(getDb(), viewer.userId, params.id);
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});

export const DELETE = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const ok = await deletePlan(getDb(), viewer.userId, params.id);
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
