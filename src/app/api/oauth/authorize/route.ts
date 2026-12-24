import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";
import { isSameOrigin } from "@/lib/connect/origin";
import { checkAuthorize, issueCode, withParams } from "@/lib/connect/oauth";

export const runtime = "edge";

const schema = z
  .object({
    decision: z.enum(["approve", "deny"]),
    client_id: z.string().max(80),
    redirect_uri: z.string().max(500),
    code_challenge: z.string().max(200),
    code_challenge_method: z.string().max(10),
    response_type: z.string().max(20),
    state: z.string().max(500).nullable().optional(),
  })
  .strict();

/** The signed-in user's decision on FitPilot's own consent screen (same-origin only). */
export const POST = withViewer(async ({ viewer, req }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const b = await readJson(req, schema);
  const db = getDb();
  const r = { clientId: b.client_id, redirectUri: b.redirect_uri, codeChallenge: b.code_challenge, codeChallengeMethod: b.code_challenge_method, responseType: b.response_type, state: b.state ?? null };
  const ok = await checkAuthorize(db, r);
  if (!ok.ok) return ok.redirect ? json({ redirect: withParams(r.redirectUri, { error: ok.error, state: r.state }) }) : fail(ok.error, 400);
  if (b.decision === "deny") return json({ redirect: withParams(r.redirectUri, { error: "access_denied", state: r.state }) });
  const code = await issueCode(db, viewer.userId, r);
  return json({ redirect: withParams(r.redirectUri, { code, state: r.state }) });
});
