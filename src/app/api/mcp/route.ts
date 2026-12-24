import { getDb, getVar } from "@/lib/cf";
import { connectEnabled } from "@/lib/connect/config";
import { handleMcp } from "@/lib/connect/mcp";

export const runtime = "edge";
export const dynamic = "force-dynamic";

/** MCP (streamable HTTP, JSON responses). Auth: OAuth access token or any FitPilot assistant key (Bearer). */
export async function POST(req: Request) {
  if (!connectEnabled(getVar("CONNECT_ENABLED"))) return new Response(null, { status: 404 });
  return handleMcp(req, getDb());
}

/** No server-initiated stream: GET is not offered (clients fall back to request/response). */
export function GET() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
