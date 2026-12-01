import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { forgetMemory } from "@/lib/repo/coach";

export const runtime = "edge";

export const DELETE = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const ok = await forgetMemory(getDb(), viewer.userId, params.id);
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
