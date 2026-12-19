// POST /api/coach/recommendations/{id} {action: accept|reject} — the user's answer to a coach recommendation.
// "done" is never set here: the learning coach measures it from the logged data.
import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { respond } from "@/lib/coach/learning";

export const runtime = "edge";
const schema = z.object({ action: z.enum(["accept", "reject"]) });

export const POST = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  const b = await readJson(req, schema);
  const status = await respond(getDb(), viewer.userId, { id: params.id }, b.action);
  return status ? json({ ok: true, status }) : fail("NOT_FOUND", 404);
});
