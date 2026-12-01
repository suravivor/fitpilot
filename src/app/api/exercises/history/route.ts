import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { exerciseHistory } from "@/lib/repo/workouts";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer, req }) => {
  const name = (new URL(req.url).searchParams.get("name") ?? "").trim();
  if (!name) return fail("INVALID_INPUT", 400);
  return json({ name, history: await exerciseHistory(getDb(), viewer.userId, name.slice(0, 80)) });
});
