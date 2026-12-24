import { getDb, getVar } from "@/lib/cf";
import { connectEnabled } from "@/lib/connect/config";
import { exchangeCode } from "@/lib/connect/oauth";
import { clientIp, isLimited, recordFailure } from "@/lib/ratelimit";

export const runtime = "edge";

/** Token endpoint: authorization_code + PKCE S256 → an assistant key (the same kind as every other connection). */
export async function POST(req: Request) {
  if (!connectEnabled(getVar("CONNECT_ENABLED"))) return Response.json({ error: "temporarily_unavailable" }, { status: 404 });
  const db = getDb();
  const ip = clientIp(req);
  const limits = ip ? [{ key: `oauth-token:${ip}`, max: 20 }] : [];
  if (limits.length && (await isLimited(db, limits))) return Response.json({ error: "too_many_requests" }, { status: 429 });
  const ct = req.headers.get("content-type") ?? "";
  const form = ct.includes("application/json") ? new URLSearchParams((await req.json().catch(() => ({}))) as Record<string, string>) : new URLSearchParams(await req.text());
  const r = await exchangeCode(db, form);
  const headers = { "cache-control": "no-store", pragma: "no-cache" };
  if (!r.ok) {
    if (limits.length) await recordFailure(db, limits);
    return Response.json({ error: r.error }, { status: r.status, headers });
  }
  return Response.json({ access_token: r.accessToken, token_type: "Bearer", expires_in: r.expiresIn, scope: r.scopes.join(" ") }, { headers });
}
