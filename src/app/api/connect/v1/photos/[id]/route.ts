import { getDb, getVar } from "@/lib/cf";
import { connectEnabled } from "@/lib/connect/config";
import { authenticate } from "@/lib/connect/auth";
import { cerror } from "@/lib/connect/http";
import { auditStatement } from "@/lib/connect/audit";
import { readShareImage } from "@/lib/connect/photo-share";

export const runtime = "edge";
export const dynamic = "force-dynamic";

/**
 * A meal photo the user chose to send to THIS assistant (photo_shares). Only the connection it was sent to,
 * only while it waits for an answer (≤ 48 h). Never cached; every download is logged.
 */
export async function GET(req: Request, ctx: { params: { id: string } }) {
  if (!connectEnabled(getVar("CONNECT_ENABLED"))) return cerror("CONNECT_DISABLED", 404);
  const db = getDb();
  const auth = await authenticate(db, req);
  if (!auth.ok) return cerror(auth.status === 429 ? "RATE_LIMITED" : "UNAUTHENTICATED", auth.status);
  const img = await readShareImage(db, auth.token.userId, auth.token.id, ctx.params.id);
  await auditStatement(db, { userId: auth.token.userId, tokenId: auth.token.id, tokenName: auth.token.name, tool: "get_photo", kind: "read", status: img ? "ok" : "error", detail: img ? null : "not found" }).run();
  if (!img) return cerror("NOT_FOUND", 404);
  return new Response(img.bytes, { status: 200, headers: { "content-type": img.contentType, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
