import { getDb, getVar } from "@/lib/cf";
import { connectEnabled } from "@/lib/connect/config";
import { cerror, cjson } from "@/lib/connect/http";
import { PAIR_IP_MAX_FAILURES, redeemPairing } from "@/lib/connect/pairing";
import { ASSISTANT_USER_AGENT, GUIDE_PATH, VAULT_ITEM_NAME } from "@/lib/connect/activation";
import { BRIEFING_VERSION } from "@/lib/connect/guidance";
import { clientIp, isLimited, recordFailure, type Limit } from "@/lib/ratelimit";

export const runtime = "edge";
export const dynamic = "force-dynamic";

/**
 * One-time exchange: { "code": "XXXX-XXXX" } → an assistant key (returned ONCE, in this response only).
 * No session and no key needed: the code itself is the proof that the signed-in user just asked to connect.
 * Bad, expired, cancelled and used codes all answer the same 400. Never cached; the code is never logged.
 */
export async function POST(req: Request) {
  if (!connectEnabled(getVar("CONNECT_ENABLED"))) return cerror("CONNECT_DISABLED", 404);
  const db = getDb();
  const ip = clientIp(req);
  const limits: Limit[] = ip ? [{ key: `pair-ip:${ip}`, max: PAIR_IP_MAX_FAILURES }] : [];
  if (limits.length && (await isLimited(db, limits))) return cerror("RATE_LIMITED", 429);
  let code: unknown = null;
  let assistantName: unknown = null;
  try {
    const b = (await req.json()) as { code?: unknown; assistantName?: unknown } | null;
    code = b?.code ?? null;
    assistantName = b?.assistantName ?? null;
  } catch {
    code = null;
  }
  const r = await redeemPairing(db, code, new Date(), assistantName);
  if (!r.ok) {
    if (r.code === "TOO_MANY_TOKENS") return cerror("VALIDATION", 409, { reason: "TOO_MANY_CONNECTIONS", hint: "The user has 10 active connections. Ask them to disconnect one in FitPilot, then retry with the same code within 10 minutes." });
    if (limits.length) await recordFailure(db, limits);
    return cerror("VALIDATION", 400, { reason: "INVALID_CODE", hint: "The code is wrong, expired (10 minutes), cancelled or already used. Ask the user to tap 'connect' in FitPilot again." });
  }
  const base = new URL(req.url).origin;
  return cjson(
    {
      ok: true,
      data: {
        token: r.token,
        tokenType: "Bearer",
        expiresAt: r.expiresAt,
        scopes: r.scopes,
        connectionName: r.name,
        store: { vaultItemName: VAULT_ITEM_NAME, rule: "Keep the key only in your secure Vault item. Never write it in chat, a URL or a log." },
        use: {
          header: "Authorization: Bearer <token>",
          userAgent: ASSISTANT_USER_AGENT,
          toolsBase: `${base}/api/connect/v1/tools/`,
          openapi: `${base}/api/connect/v1/openapi`,
          guide: `${base}${GUIDE_PATH}`,
        },
        next: "Call get_briefing now and follow assistant_guidance. Every entry you send is a proposal the user approves in FitPilot.",
      },
      briefingVersion: BRIEFING_VERSION,
    },
    201
  );
}
