import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";
import { publicProposal, type ProposalRow } from "@/lib/connect/proposals";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer, req }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  const status = new URL(req.url).searchParams.get("status");
  const db = getDb();
  const { results } = await db
    .prepare(
      `SELECT p.*, t.name AS token_name FROM assistant_proposals p LEFT JOIN assistant_tokens t ON t.id = p.token_id
        WHERE p.user_id = ? ${status === "pending" ? "AND p.status = 'pending' AND p.expires_at > ?" : ""}
        ORDER BY p.created_at DESC LIMIT 50`
    )
    .bind(...(status === "pending" ? [viewer.userId, new Date().toISOString()] : [viewer.userId]))
    .all<ProposalRow & { token_name: string | null }>();
  return json({ proposals: (results ?? []).map((r) => ({ ...publicProposal(r), assistant: r.token_name, pushStatus: r.push_status })) });
});
