import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { isSameOrigin } from "@/lib/connect/origin";
import { revokeAlways } from "@/lib/connect/photo-share";

export const runtime = "edge";

/** Stop "always send photos" to one connection. Immediate; photos already sent are not deleted. */
export const DELETE = withViewer<{ tokenId: string }>(async ({ viewer, req, params }) => {
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  await revokeAlways(getDb(), viewer.userId, params.tokenId);
  return json({ ok: true });
});
