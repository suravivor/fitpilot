// Audit log of assistant activity: tool, kind, outcome. Never secrets, never
// personal values (no weights, foods, calories) — only short technical detail.
import { newId } from "@/lib/ids";

export type ActionKind = "read" | "propose" | "approve" | "reject" | "token" | "report" | "delivery";

export function auditStatement(
  db: D1Database,
  e: { userId: string; tokenId: string | null; tokenName: string | null; tool: string; kind: ActionKind; status: "ok" | "error"; detail?: string | null }
): D1PreparedStatement {
  return db
    .prepare(`INSERT INTO assistant_actions (id, user_id, token_id, token_name, tool, kind, status, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId("act"), e.userId, e.tokenId, e.tokenName, e.tool, e.kind, e.status, (e.detail ?? null)?.slice(0, 160) ?? null);
}

export async function audit(db: D1Database, e: Parameters<typeof auditStatement>[1]): Promise<void> {
  await auditStatement(db, e).run();
}
