// Coach ↔ assistant coordination (PRD addendum). One coach, one voice:
// - the assistant may record that it already delivered a reminder (report_delivery), and the
//   in-app coach then skips the same reminder that day;
// - get_briefing tells the assistant what FitPilot already showed/sent and what's pending.
// FitPilot works fully without any assistant: every query here fails soft to "nothing".

/** Delivery topic (from report_delivery) → coach event dedupe-key prefix. */
const TOPIC_TO_EVENT: Record<string, string> = {
  morning_brief: "morning",
  evening_summary: "evening",
  protein: "protein",
  water: "water",
  workout: "workout",
  weigh_in: "weigh",
  checkin: "checkin",
  meal_log: "nolog",
};

const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

export async function deliveredTopicsSince(db: D1Database, userId: string, since: Date): Promise<string[]> {
  try {
    const { results } = await db
      .prepare(`SELECT detail FROM assistant_actions WHERE user_id = ? AND kind = 'delivery' AND status = 'ok' AND created_at >= ?`)
      .bind(userId, sqlTime(since))
      .all<{ detail: string | null }>();
    return [...new Set((results ?? []).map((r) => (r.detail ?? "").split(" ")[0]).filter(Boolean))];
  } catch {
    return []; // Connect tables absent or unavailable: the coach carries on alone
  }
}

/** True when the assistant already delivered this coach event's topic today. */
export function deliveredByAssistant(dedupeKey: string, topics: string[]): boolean {
  const prefix = dedupeKey.split(":")[0];
  return topics.some((t) => TOPIC_TO_EVENT[t] === prefix);
}

export interface CoordinationState {
  coachMessagesToday: Array<{ kind: string; time: string }>;
  pushSentToday: Array<{ kind: string; time: string }>;
  assistantDeliveredToday: string[];
  proposals: { pending: number; approvedToday: number; rejectedToday: number };
  lastUserAction: { type: "meal" | "weight" | "workout"; at: string } | null;
}

export async function coordinationState(db: D1Database, userId: string, dayStart: Date): Promise<CoordinationState> {
  const since = sqlTime(dayStart);
  const iso = dayStart.toISOString();
  const [msgs, pushes, props, last] = await db.batch([
    db.prepare(`SELECT kind, created_at FROM coach_messages WHERE user_id = ? AND role = 'coach' AND created_at >= ? ORDER BY created_at ASC LIMIT 20`).bind(userId, since),
    db.prepare(`SELECT kind, created_at FROM notifications WHERE user_id = ? AND status = 'SENT' AND created_at >= ? ORDER BY created_at ASC LIMIT 20`).bind(userId, since),
    db.prepare(
      `SELECT SUM(status = 'pending' AND expires_at > ?) AS pending,
              SUM(status = 'approved' AND decided_at >= ?) AS approved,
              SUM(status = 'rejected' AND decided_at >= ?) AS rejected
         FROM assistant_proposals WHERE user_id = ?`
    ).bind(new Date().toISOString(), iso, iso, userId),
    db.prepare(
      `SELECT 'meal' AS type, MAX(created_at) AS at FROM meals WHERE user_id = ?
       UNION ALL SELECT 'weight', MAX(created_at) FROM weight_entries WHERE user_id = ?
       UNION ALL SELECT 'workout', MAX(started_at) FROM workouts WHERE user_id = ?`
    ).bind(userId, userId, userId),
  ]);
  const p = (props.results?.[0] ?? {}) as { pending?: number; approved?: number; rejected?: number };
  const lastRows = ((last.results ?? []) as Array<{ type: "meal" | "weight" | "workout"; at: string | null }>).filter((r) => r.at);
  lastRows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const t = (s: string) => String(s).replace(" ", "T").slice(11, 16);
  return {
    coachMessagesToday: ((msgs.results ?? []) as Array<{ kind: string; created_at: string }>).map((m) => ({ kind: m.kind, time: t(m.created_at) })),
    pushSentToday: ((pushes.results ?? []) as Array<{ kind: string; created_at: string }>).map((n) => ({ kind: n.kind, time: t(n.created_at) })),
    assistantDeliveredToday: await deliveredTopicsSince(db, userId, dayStart),
    proposals: { pending: Number(p.pending ?? 0), approvedToday: Number(p.approved ?? 0), rejectedToday: Number(p.rejected ?? 0) },
    lastUserAction: lastRows[0] ? { type: lastRows[0].type, at: String(lastRows[0].at) } : null,
  };
}
