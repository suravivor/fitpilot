import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { deleteMealItem } from "@/lib/repo/meals";

export const runtime = "edge";

export const DELETE = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const ok = await deleteMealItem(getDb(), viewer.userId, params.id);
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
