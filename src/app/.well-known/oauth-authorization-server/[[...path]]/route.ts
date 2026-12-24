import { authServerMetadata } from "@/lib/connect/oauth";

export const runtime = "edge";

/** RFC 8414 metadata (also answered under a path suffix, e.g. /.well-known/oauth-authorization-server/api/mcp). */
export function GET(req: Request) {
  return Response.json(authServerMetadata(new URL(req.url).origin), { headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
}
