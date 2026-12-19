// Coach ↔ assistant coordination (PRD addendum). One coach, one voice:
// - the assistant may record that it already delivered a reminder (report_delivery), and the
//   in-app coach then skips the same reminder that day;
// - get_briefing tells the assistant what FitPilot already showed/sent and what's pending.
// FitPilot works fully without any assistant: every query here fails soft to "nothing".
import { claimStates } from "./claims";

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
  calories: "calories",
  missed_workout: "missed",
  quiet_check: "quiet",
  progress: "progress",
  plateau: "plateau",
};
const EVENT_TO_TOPIC: Record<string, string> = Object.fromEntries(Object.entries(TOPIC_TO_EVENT).map(([topic, ev]) => [ev, topic]));
export const topicOf = (dedupeKey: string): string | null => EVENT_TO_TOPIC[dedupeKey.split(":")[0]] ?? null;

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

/** Exact coach event ids the assistant reported as delivered (report_delivery with eventId). */
export async function deliveredEventIdsSince(db: D1Database, userId: string, since: Date): Promise<string[]> {
  try {
    const { results } = await db
      .prepare(`SELECT detail FROM assistant_actions WHERE user_id = ? AND kind = 'delivery' AND status = 'ok' AND created_at >= ? AND detail LIKE '% eid=%'`)
      .bind(userId, sqlTime(since))
      .all<{ detail: string }>();
    return [...new Set((results ?? []).map((r) => r.detail.split(" eid=")[1]?.trim()).filter(Boolean) as string[])];
  } catch {
    return [];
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
  /** Exact coach event ids the assistant reported (report_delivery with eventId). */
  assistantDeliveredEventIds: string[];
  /** The user's quiet hours and daily push limit — the assistant respects them too. */
  limits: { quietHours: { start: string; end: string }; maxPushPerDay: number };
  proposals: { pending: number; approvedToday: number; rejectedToday: number };
  lastUserAction: { type: "meal" | "weight" | "workout"; at: string } | null;
  /** While the assistant is the main channel, FitPilot does not push: these are today's coach messages for the
   *  assistant to deliver in its own words (not yet read in the app, not pushed, not reported as delivered).
   *  After delivering one, the assistant calls report_delivery with its topic. */
  toDeliver: Array<{ eventId: string; topic: string; title: string; body: string; url: string | null; createdAt: string }>;
}

export async function coordinationState(db: D1Database, userId: string, dayStart: Date): Promise<CoordinationState> {
  const since = sqlTime(dayStart);
  const iso = dayStart.toISOString();
  const [msgs, pushes, props, last, st] = await db.batch([
    db.prepare(`SELECT kind, created_at, dedupe_key, body, data_json, read_at FROM coach_messages WHERE user_id = ? AND role = 'coach' AND created_at >= ? ORDER BY created_at ASC LIMIT 20`).bind(userId, since),
    db.prepare(`SELECT kind, created_at, dedupe_key FROM notifications WHERE user_id = ? AND status = 'SENT' AND created_at >= ? ORDER BY created_at ASC LIMIT 20`).bind(userId, since),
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
    db.prepare(`SELECT quiet_hours_start, quiet_hours_end, max_daily_notifications FROM user_settings WHERE user_id = ?`).bind(userId),
  ]);
  const set = (st.results?.[0] ?? {}) as { quiet_hours_start?: string | null; quiet_hours_end?: string | null; max_daily_notifications?: number | null };
  const p = (props.results?.[0] ?? {}) as { pending?: number; approved?: number; rejected?: number };
  const lastRows = ((last.results ?? []) as Array<{ type: "meal" | "weight" | "workout"; at: string | null }>).filter((r) => r.at);
  lastRows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const t = (s: string) => String(s).replace(" ", "T").slice(11, 16);
  const delivered = await deliveredTopicsSince(db, userId, dayStart);
  const deliveredIds = await deliveredEventIdsSince(db, userId, dayStart);
  const pushedKeys = new Set(((pushes.results ?? []) as Array<{ dedupe_key: string | null }>).map((n) => n.dedupe_key).filter(Boolean));
  const toDeliverAll = ((msgs.results ?? []) as Array<{ dedupe_key: string | null; body: string; data_json: string | null; read_at: string | null; created_at: string }>)
    .filter((m) => m.dedupe_key && !m.read_at && !pushedKeys.has(m.dedupe_key) && !deliveredIds.includes(m.dedupe_key) && topicOf(m.dedupe_key) && !delivered.includes(topicOf(m.dedupe_key)!))
    .map((m) => {
      const [title, ...rest] = m.body.split("\n");
      let url: string | null = null;
      let decision: unknown = null;
      let origin: "decision_engine" | "rules" = "rules";
      try {
        const data = JSON.parse(m.data_json ?? "{}") as { url?: string; decision?: unknown; origin?: string };
        url = data.url ?? null;
        origin = data.decision || data.origin === "decision_engine" ? "decision_engine" : "rules";
        // The decision package (verdict, reason, facts with source+date, contexts, action, question…) so the
        // assistant phrases the coach's decision — never a bare sentence it has to guess the reason for.
        decision = data.decision ?? null;
      } catch {}
      // Only messages that came from the decision layer carry `decision` (older items keep their exact shape).
      return { eventId: m.dedupe_key!, topic: topicOf(m.dedupe_key!)!, title, body: rest.join("\n"), url, createdAt: m.created_at, origin, ...(decision ? { decision } : {}) };
    });
  // Delivery claims (0016): an event already delivered by any channel, or held by push right now, is never offered.
  const claims = await claimStates(db, userId, toDeliverAll.map((m) => m.eventId), new Date());
  const toDeliver = toDeliverAll.filter((m) => {
    const c = claims.get(m.eventId);
    return !c || (c.status !== "delivered" && c.channel !== "push");
  });
  return {
    toDeliver,
    coachMessagesToday: ((msgs.results ?? []) as Array<{ kind: string; created_at: string }>).map((m) => ({ kind: m.kind, time: t(m.created_at) })),
    pushSentToday: ((pushes.results ?? []) as Array<{ kind: string; created_at: string }>).map((n) => ({ kind: n.kind, time: t(n.created_at) })),
    assistantDeliveredToday: delivered,
    assistantDeliveredEventIds: deliveredIds,
    limits: { quietHours: { start: set.quiet_hours_start ?? "22:00", end: set.quiet_hours_end ?? "07:00" }, maxPushPerDay: Number(set.max_daily_notifications ?? 3) },
    proposals: { pending: Number(p.pending ?? 0), approvedToday: Number(p.approved ?? 0), rejectedToday: Number(p.rejected ?? 0) },
    lastUserAction: lastRows[0] ? { type: lastRows[0].type, at: String(lastRows[0].at) } : null,
  };
}
