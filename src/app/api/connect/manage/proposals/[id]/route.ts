import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";
import { decideProposal } from "@/lib/connect/proposals";
import { audit } from "@/lib/connect/audit";
import { isSameOrigin } from "@/lib/connect/origin";

export const runtime = "edge";

// The ONLY way a proposal becomes data: the signed-in owner decides. The body
// carries the decision only — the stored payload cannot be modified here.
const schema = z.object({ decision: z.enum(["approve", "reject"]) }).strict();

export const POST = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  // Same guard as the key routes: only FitPilot's own pages can approve or reject.
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const { decision } = await readJson(req, schema);
  const db = getDb();
  const r = await decideProposal(db, viewer, params.id, decision);
  await audit(db, {
    userId: viewer.userId,
    tokenId: null,
    tokenName: null,
    tool: decision === "approve" ? "approve_proposal" : "reject_proposal",
    kind: decision === "approve" ? "approve" : "reject",
    status: r.ok ? "ok" : "error",
    detail: r.ok ? null : r.code,
  });
  if (r.ok) return json({ ok: true, status: r.status });
  const http = r.code === "NOT_FOUND" ? 404 : r.code === "EXPIRED" ? 410 : r.code === "ALREADY_DECIDED" || r.code === "CONFLICT" ? 409 : r.code === "INVALID" ? 422 : 500;
  return fail(r.code, http);
});
