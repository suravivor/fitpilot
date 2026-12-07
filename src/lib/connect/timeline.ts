// Items from the user's connected assistant for the unified "My coach" timeline (PRD addendum).
// Only structured, permissioned records that came through Connect: proposals (with their result)
// and delivery notes. Never chat transcripts. Empty when Connect is off or the user never connected.
import { connectEnabled } from "./config";
import { publicProposal, type ProposalRow } from "./proposals";

export type AssistantItem =
  | { type: "proposal"; at: string; source: string; proposal: ReturnType<typeof publicProposal> & { assistant: string | null } }
  | { type: "delivery"; at: string; source: string; topic: string; channel: string };

export async function assistantTimeline(db: D1Database, userId: string, days = 14): Promise<AssistantItem[]> {
  if (!connectEnabled()) return [];
  try {
    const since = new Date(Date.now() - days * 86_400_000);
    const [props, deliveries] = await db.batch([
      db
        .prepare(
          `SELECT p.*, t.name AS token_name FROM assistant_proposals p LEFT JOIN assistant_tokens t ON t.id = p.token_id
            WHERE p.user_id = ? AND p.created_at >= ? ORDER BY p.created_at DESC LIMIT 40`
        )
        .bind(userId, since.toISOString()),
      db
        .prepare(`SELECT detail, token_name, created_at FROM assistant_actions WHERE user_id = ? AND kind = 'delivery' AND status = 'ok' AND created_at >= ? ORDER BY created_at DESC LIMIT 20`)
        .bind(userId, since.toISOString().slice(0, 19).replace("T", " ")),
    ]);
    const items: AssistantItem[] = [];
    for (const r of (props.results ?? []) as Array<ProposalRow & { token_name: string | null }>) {
      items.push({ type: "proposal", at: r.created_at, source: r.token_name ?? "העוזרת", proposal: { ...publicProposal(r), assistant: r.token_name } });
    }
    for (const d of (deliveries.results ?? []) as Array<{ detail: string | null; token_name: string | null; created_at: string }>) {
      const [topic, , channel] = (d.detail ?? "").split(" ");
      items.push({ type: "delivery", at: d.created_at.includes("T") ? d.created_at : d.created_at.replace(" ", "T") + "Z", source: d.token_name ?? "העוזרת", topic: topic ?? "", channel: channel ?? "" });
    }
    return items;
  } catch {
    return []; // the coach page never depends on Connect
  }
}
