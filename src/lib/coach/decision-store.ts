// What the decision layer needs from the DB, and the outcome chain it learns from.
// No new table: decisions live in coach_messages.data_json (data.decision), outcomes in
// coach_recommendations (0013), joined by the shared event id. Everything fails soft.
import type { HistoryRow } from "./decide";
import type { Snapshot } from "./snapshot";
import { readDeliveryPrefs } from "./delivery-prefs";
import { addDays, hmToMinutes, sqlTime } from "../time";

/** Start of the current delivery window, as local minutes: the last pull time at or before now (else midnight). */
export function windowStartMinutes(pullTimes: string[], minutes: number): number {
  const starts = pullTimes.map((t) => hmToMinutes(t, 0)).filter((m) => m <= minutes).sort((a, b) => b - a);
  return starts[0] ?? 0;
}

export interface DecisionContext {
  history: HistoryRow[];
  windowUsed: boolean;
  coveredToday: string[]; // event ids already said today (lead + merged)
}

export async function loadDecisionContext(db: D1Database, s: Snapshot): Promise<DecisionContext> {
  const out: DecisionContext = { history: [], windowUsed: false, coveredToday: [] };
  try {
    const { results } = await db
      .prepare(`SELECT topic, local_date AS localDate, status, outcome FROM coach_recommendations WHERE user_id = ? AND local_date >= ?`)
      .bind(s.userId, addDays(s.today, -13))
      .all<HistoryRow>();
    out.history = results ?? [];
  } catch {}
  try {
    const dayStart = new Date(s.now.getTime() - s.minutes * 60_000);
    let pullTimes = ["10:30", "13:45", "20:45"];
    try {
      pullTimes = (await readDeliveryPrefs(db, s.userId)).prefs.pullTimes;
    } catch {}
    const winStart = new Date(dayStart.getTime() + windowStartMinutes(pullTimes, s.minutes) * 60_000);
    const { results } = await db
      .prepare(`SELECT data_json, created_at FROM coach_messages WHERE user_id = ? AND role = 'coach' AND created_at >= ? AND data_json LIKE '%"decisionId"%'`)
      .bind(s.userId, sqlTime(dayStart))
      .all<{ data_json: string; created_at: string }>();
    for (const r of results ?? []) {
      try {
        const d = (JSON.parse(r.data_json) as { decision?: { eventId: string; merged?: string[] } }).decision;
        if (!d) continue;
        out.coveredToday.push(d.eventId, ...(d.merged ?? []));
        if (r.created_at >= sqlTime(winStart)) out.windowUsed = true;
      } catch {}
    }
  } catch {}
  return out;
}

/**
 * The chain the coach learns from, kept apart on purpose:
 * sent (message created) → read (opened in the app) → answered (accepted/rejected) → done (measured from data) → outcome value.
 * "Thanks" never counts as done: status 'done' / outcome 'followed' come only from the logged data (learning.ts).
 */
export interface DecisionOutcome {
  eventId: string;
  topic: string;
  verdict: string;
  reasonCode: string;
  sentAt: string;
  read: boolean;
  channel: string | null;
  answered: "accepted" | "rejected" | null;
  done: boolean | null; // null = not measured yet
  outcomeValue: number | null;
}

export async function decisionOutcomes(db: D1Database, userId: string, since: string): Promise<DecisionOutcome[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT m.dedupe_key AS eventId, m.data_json, m.created_at AS sentAt, m.read_at,
                r.channel, r.status, r.responded_at, r.outcome, r.outcome_value
           FROM coach_messages m LEFT JOIN coach_recommendations r ON r.user_id = m.user_id AND r.event_id = m.dedupe_key
          WHERE m.user_id = ? AND m.role = 'coach' AND m.created_at >= ? AND m.data_json LIKE '%"decisionId"%'
          ORDER BY m.created_at DESC LIMIT 200`
      )
      .bind(userId, since)
      .all<{ eventId: string; data_json: string; sentAt: string; read_at: string | null; channel: string | null; status: string | null; responded_at: string | null; outcome: string | null; outcome_value: number | null }>();
    return (results ?? []).map((r) => {
      const d = (JSON.parse(r.data_json) as { decision: { topic: string; verdict: string; reasonCode: string } }).decision;
      return {
        eventId: r.eventId,
        topic: d.topic,
        verdict: d.verdict,
        reasonCode: d.reasonCode,
        sentAt: r.sentAt,
        read: !!r.read_at,
        channel: r.channel,
        answered: r.status === "rejected" ? "rejected" : r.responded_at ? "accepted" : null,
        done: r.outcome == null ? null : r.outcome === "followed",
        outcomeValue: r.outcome_value,
      };
    });
  } catch {
    return [];
  }
}
