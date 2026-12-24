import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { getUserId } from "@/lib/session";
import { connectEnabled } from "@/lib/connect/config";
import { addScopes, getTokenState, renameToken, revokeToken } from "@/lib/connect/tokens";
import { UPGRADE_SCOPES, isScope } from "@/lib/connect/scopes";
import { audit } from "@/lib/connect/audit";
import { isSameOrigin } from "@/lib/connect/origin";
import { cancelSharesForToken } from "@/lib/connect/photo-share";

export const runtime = "edge";

/**
 * Polling while a new connection waits for its first successful call.
 * Session from the signed cookie (no DB) + exactly one D1 query.
 */
export async function GET(_req: Request, ctx: { params: { id: string } }) {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  const userId = await getUserId();
  if (!userId) return fail("UNAUTHENTICATED", 401);
  const state = await getTokenState(getDb(), userId, ctx.params.id);
  if (!state) return fail("NOT_FOUND", 404);
  return json(state);
}

const patchSchema = z.union([
  z.object({ name: z.string().trim().min(1).max(40) }).strict(),
  z.object({ addScopes: z.array(z.string()).min(1).max(UPGRADE_SCOPES.length) }).strict(),
]);

/** Rename the connection label, or explicitly add recommended permissions (same key). */
export const PATCH = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const b = await readJson(req, patchSchema);
  const db = getDb();
  if ("name" in b) {
    const ok = await renameToken(db, viewer.userId, params.id, b.name);
    return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
  }
  // Only the approved upgrade permissions; anything else is refused, never silently granted.
  if (!b.addScopes.every((s) => isScope(s) && (UPGRADE_SCOPES as readonly string[]).includes(s))) return fail("INVALID_SCOPE", 400);
  const r = await addScopes(db, viewer.userId, params.id, b.addScopes.filter(isScope));
  if (!r) return fail("NOT_FOUND", 404);
  if (r.added.length)
    await audit(db, { userId: viewer.userId, tokenId: params.id, tokenName: r.tokenName, tool: "upgrade_scopes", kind: "token", status: "ok", detail: `+${r.added.join(",")}` });
  return json({ ok: true, added: r.added, scopes: r.scopes });
});

/** Revoke (not delete): the key stops working immediately; history stays. */
export const DELETE = withViewer<{ id: string }>(async ({ viewer, req, params }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const db = getDb();
  const ok = await revokeToken(db, viewer.userId, params.id);
  if (!ok) return fail("NOT_FOUND", 404);
  // Photos waiting for this assistant are no longer reachable; drop their bytes now.
  await cancelSharesForToken(db, viewer.userId, params.id);
  await audit(db, { userId: viewer.userId, tokenId: params.id, tokenName: null, tool: "revoke_key", kind: "token", status: "ok" });
  return json({ ok: true });
});
