import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { connectEnabled, ALLOWED_TOKEN_DAYS, DEFAULT_TOKEN_DAYS } from "@/lib/connect/config";
import { ALL_SCOPES, isScope } from "@/lib/connect/scopes";
import { createToken, listTokens, DEFAULT_CONNECTION_NAME, RECOMMENDED_SCOPES } from "@/lib/connect/tokens";
import { audit } from "@/lib/connect/audit";
import { isSameOrigin } from "@/lib/connect/origin";

export const runtime = "edge";

// Signed-in user only (session). Assistants cannot reach these routes.
export const GET = withViewer(async ({ viewer }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  return json({ tokens: await listTokens(getDb(), viewer.userId) });
});

// Everything optional: an empty body = the recommended one-click connection
// (all read scopes + the 4 proposal scopes, 90 days).
const schema = z
  .object({
    name: z.string().trim().min(1).max(40).optional(),
    scopes: z.array(z.string()).min(1).max(ALL_SCOPES.length).optional(),
    days: z.number().int().refine((d) => (ALLOWED_TOKEN_DAYS as readonly number[]).includes(d)).optional(),
  })
  .strict();

/** Creates a key ONLY on an explicit POST from the signed-in user's own page (never on GET/page load). */
export const POST = withViewer(async ({ viewer, req }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const b = await readJson(req, schema);
  if (b.scopes && !b.scopes.every(isScope)) return fail("INVALID_SCOPE", 400);
  const name = b.name ?? DEFAULT_CONNECTION_NAME;
  const scopes = b.scopes ? b.scopes.filter(isScope) : RECOMMENDED_SCOPES;
  const db = getDb();
  const res = await createToken(db, viewer.userId, name, scopes, b.days ?? DEFAULT_TOKEN_DAYS);
  if (!res.ok) return fail(res.code, 409);
  await audit(db, { userId: viewer.userId, tokenId: res.id, tokenName: name, tool: "create_key", kind: "token", status: "ok" });
  // The key is returned once, here, and never again.
  return json({ ok: true, id: res.id, name, token: res.token, prefix: res.prefix, expiresAt: res.expiresAt, scopes }, 201);
});
