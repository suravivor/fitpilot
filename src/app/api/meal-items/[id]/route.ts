import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { applyEntry, computeAfter, entryChangesSchema, EntryEditError, loadEntry } from "@/lib/entry-edit";

export const runtime = "edge";

/** The user's own edit of ONE diary entry (task 3.3). Same rules as an assistant's edit proposal. */
export const PATCH = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  const changes = await readJson(req, entryChangesSchema);
  const db = getDb();
  const before = await loadEntry(db, viewer.userId, params.id);
  if (!before) return fail("NOT_FOUND", 404);
  try {
    const after = await computeAfter(db, viewer.userId, before, changes);
    await applyEntry(db, viewer.userId, params.id, after, before);
    return json({ ok: true, before, after });
  } catch (e) {
    if (e instanceof EntryEditError) return fail(e.code, e.code === "NOT_FOUND" ? 404 : e.code === "CONFLICT" ? 409 : 422);
    throw e;
  }
});
