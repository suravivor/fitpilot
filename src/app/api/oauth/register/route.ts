import { getDb, getVar } from "@/lib/cf";
import { connectEnabled } from "@/lib/connect/config";
import { registerClient } from "@/lib/connect/oauth";
import { clientIp, isLimited, recordFailure } from "@/lib/ratelimit";

export const runtime = "edge";

/** Dynamic client registration (RFC 7591), public clients only. Rate limited per IP (20 registrations / 15 min). */
export async function POST(req: Request) {
  if (!connectEnabled(getVar("CONNECT_ENABLED"))) return Response.json({ error: "temporarily_unavailable" }, { status: 404 });
  const db = getDb();
  const ip = clientIp(req);
  const limits = ip ? [{ key: `oauth-reg:${ip}`, max: 20 }] : [];
  if (limits.length && (await isLimited(db, limits))) return Response.json({ error: "too_many_requests" }, { status: 429 });
  if (limits.length) await recordFailure(db, limits); // every registration counts toward the limit
  const r = await registerClient(db, await req.json().catch(() => null));
  if (!r.ok) return Response.json({ error: r.error }, { status: 400, headers: { "cache-control": "no-store" } });
  return Response.json(
    { client_id: r.client.id, client_name: r.client.name, redirect_uris: r.client.redirectUris, token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] },
    { status: 201, headers: { "cache-control": "no-store" } }
  );
}
