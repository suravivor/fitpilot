import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";
import { decideProposal, undoProposal } from "@/lib/connect/proposals";
import { audit } from "@/lib/connect/audit";
import { isSameOrigin } from "@/lib/connect/origin";

export const runtime = "edge";

// The signed-in owner decides. The stored payload cannot be modified here; the user may only (a) pick or correct
// the meal slot, (b) say what to do when a similar meal is already logged (add anyway / replace it / merge into
// it), or (c) undo a saved proposal.
const schema = z
  .object({
    decision: z.enum(["approve", "reject", "undo"]),
    mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).optional(),
    resolution: z.enum(["add", "replace", "merge"]).optional(),
    targetMealId: z.string().min(3).max(64).optional(),
  })
  .strict()
  .refine((b) => !(b.resolution === "replace" || b.resolution === "merge") || !!b.targetMealId, { message: "targetMealId required", path: ["targetMealId"] });

export const POST = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  // Same guard as the key routes: only FitPilot's own pages can approve, reject or undo.
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const b = await readJson(req, schema);
  const db = getDb();

  if (b.decision === "undo") {
    const u = await undoProposal(db, viewer, params.id);
    await audit(db, { userId: viewer.userId, tokenId: null, tokenName: null, tool: "undo_proposal", kind: "reject", status: u.ok ? "ok" : "error", detail: u.ok ? u.kind : u.code });
    if (u.ok) return json({ ok: true, status: "undone", note: u.note ?? null });
    return fail(u.code, u.code === "NOT_FOUND" ? 404 : 409);
  }

  const r = await decideProposal(db, viewer, params.id, b.decision, new Date(), { mealSlot: b.mealSlot, resolution: b.resolution, targetMealId: b.targetMealId });
  await audit(db, {
    userId: viewer.userId,
    tokenId: null,
    tokenName: null,
    tool: b.decision === "approve" ? "approve_proposal" : "reject_proposal",
    kind: b.decision === "approve" ? "approve" : "reject",
    status: r.ok ? "ok" : "error",
    detail: r.ok ? (b.resolution ? `resolution:${b.resolution}` : null) : r.code,
  });
  if (r.ok) return json({ ok: true, status: r.status });
  if (r.code === "DUPLICATE") return json({ ok: false, error: "DUPLICATE", duplicates: r.duplicates }, 409);
  const http = r.code === "NOT_FOUND" ? 404 : r.code === "EXPIRED" ? 410 : r.code === "ALREADY_DECIDED" || r.code === "CONFLICT" ? 409 : r.code === "INVALID" || r.code === "BAD_TARGET" ? 422 : 500;
  return fail(r.code, http);
});
