import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { getUserId } from "@/lib/session";
import { connectEnabled } from "@/lib/connect/config";
import { cancelPairing, getPairing } from "@/lib/connect/pairing";
import { isSameOrigin } from "@/lib/connect/origin";

export const runtime = "edge";

/** Polling while the code waits for the assistant: the signed cookie + one D1 query, own pairing only. */
export async function GET(_req: Request, ctx: { params: { id: string } }) {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  const userId = await getUserId();
  if (!userId) return fail("UNAUTHENTICATED", 401);
  const p = await getPairing(getDb(), userId, ctx.params.id);
  return p ? json(p) : fail("NOT_FOUND", 404);
}

/** Cancel an unused code. (Disconnecting a connected assistant = DELETE /api/connect/manage/tokens/:tokenId.) */
export const DELETE = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const ok = await cancelPairing(getDb(), viewer.userId, params.id);
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
