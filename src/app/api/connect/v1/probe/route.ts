import { getVar } from "@/lib/cf";
import { verifyProbe } from "@/lib/connect/probe";
import { cjson, unauthorized } from "@/lib/connect/http";

export const runtime = "edge";
export const dynamic = "force-dynamic";

/**
 * Temporary Bearer probe. No database, no personal data. Only answers whether
 * the caller sent the probe token in `Authorization: Bearer`. The token is never
 * accepted from the URL, and neither the token nor the header is logged.
 * Independent of CONNECT_ENABLED; disabled when CONNECT_PROBE_SHA256 is unset or expired.
 */
export async function GET(req: Request) {
  const r = await verifyProbe(req.headers.get("authorization"), getVar("CONNECT_PROBE_SHA256"), getVar("CONNECT_PROBE_EXPIRES"));
  if (!r.ok) return unauthorized();
  return cjson({ ok: true, service: "fitpilot", scope: "connect:probe", expiresAt: r.expiresAt });
}
