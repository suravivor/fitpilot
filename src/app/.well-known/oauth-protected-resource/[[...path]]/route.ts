import { protectedResourceMetadata } from "@/lib/connect/oauth";

export const runtime = "edge";

/** RFC 9728 protected-resource metadata for the MCP endpoint. */
export function GET(req: Request) {
  return Response.json(protectedResourceMetadata(new URL(req.url).origin), { headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
}
