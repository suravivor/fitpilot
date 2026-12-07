import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";

export const runtime = "edge";

/** Activity log, newest first, paginated with ?before=<createdAt>. Read-only: there is no delete. */
export const GET = withViewer(async ({ viewer, req }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  const before = new URL(req.url).searchParams.get("before");
  const { results } = await getDb()
    .prepare(
      `SELECT tool, kind, status, detail, token_name, created_at FROM assistant_actions WHERE user_id = ? ${before ? "AND created_at < ?" : ""} ORDER BY created_at DESC LIMIT 50`
    )
    .bind(...(before ? [viewer.userId, before] : [viewer.userId]))
    .all<{ tool: string; kind: string; status: string; detail: string | null; token_name: string | null; created_at: string }>();
  const rows = results ?? [];
  return json({ actions: rows, next: rows.length === 50 ? rows[rows.length - 1].created_at : null });
});
