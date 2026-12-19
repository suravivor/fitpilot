import { connectEnabled } from "@/lib/connect/config";
import { cerror, cjson } from "@/lib/connect/http";
import { openApiDocument } from "@/lib/connect/openapi";

export const runtime = "edge";
export const dynamic = "force-dynamic";

/** The API description (no data, no secrets). Available only while Connect is enabled. */
export async function GET(req: Request) {
  if (!connectEnabled()) return cerror("CONNECT_DISABLED", 404);
  return cjson(openApiDocument(new URL(req.url).origin));
}
