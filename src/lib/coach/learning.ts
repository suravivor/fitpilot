// Learning coach: every actionable coach message becomes a tracked recommendation with an id (= the event id
// shared by the in-app message, Push and the assistant), a lifecycle and an outcome MEASURED FROM THE USER'S DATA.
//
//   suggested ──accept──▶ accepted ──(data shows it was done)──▶ done
//       │                     └──────(due date passed, not done)──▶ missed
//       ├──reject──▶ rejected (outcome still measured)
//       ├──(data shows it was done)──▶ done
//       └──(due date passed, no answer, not done)──▶ ignored
//
// Adaptation (per topic, last 28 days):
//   • rejected twice within 14 days → the coach pauses that topic for 7 days (no message, no push);
//   • ≥4 measured recommendations and <25% followed → the topic stays in the app but is never pushed;
//   • the topic missed most often (and not rejected) becomes "this week's focus".
// Patterns: short sleep / low energy vs. protein adherence and training, only with enough days on both sides.
// Everything fails soft: without migration 0013 the coach works exactly as before.
import { newId } from "../ids";
import { addDays } from "../time";
import { topicOf } from "./coordination";
import type { CoachEvent } from "./rules";
import type { Snapshot } from "./snapshot";

export const RECOMMENDABLE = ["protein", "water", "calories", "meal_log", "quiet_check", "workout", "missed_workout", "weigh_in"] as const;
export type RecTopic = (typeof RECOMMENDABLE)[number];
export type RecStatus = "suggested" | "accepted" | "rejected" | "done" | "ignored" | "missed";

export const TOPIC_HE: Record<RecTopic, string> = {
  protein: "חלבון",
  water: "שתייה",
  calories: "מסגרת קלוריות",
  meal_log: "רישום ארוחות",
  quiet_check: "חזרה לרישום",
  workout: "אימון מתוכנן",
  missed_workout: "השלמת אימון",
  weigh_in: "שקילה",
};

export interface RecPlan { topic: RecTopic; baseline: number | null; target: number | null; dueDate: string }

/** What a coach event recommends and how its outcome will be measured. Null = not an actionable recommendation. */
export function recommendationFor(e: Pick<CoachEvent, "dedupeKey">, s: Snapshot): RecPlan | null {
  const topic = topicOf(e.dedupeKey) as RecTopic | null;
  if (!topic || !(RECOMMENDABLE as readonly string[]).includes(topic)) return null;
  const t = s.target;
  switch (topic) {
    case "protein":
      return t ? { topic, baseline: s.todayTotals.protein, target: t.protein_g, dueDate: s.today } : null;
    case "calories":
      return t ? { topic, baseline: s.todayTotals.calories, target: Math.round(t.calories_kcal * 1.05), dueDate: s.today } : null;
    case "water":
      return s.waterGoalMl > 0 ? { topic, baseline: s.habitsToday?.water_ml ?? 0, target: s.waterGoalMl, dueDate: s.today } : null;
    case "meal_log":
      return { topic, baseline: s.todayMeals, target: 1, dueDate: s.today };
    case "quiet_check":
      return { topic, baseline: 0, target: 1, dueDate: addDays(s.today, 1) };
    case "workout":
      return { topic, baseline: s.workoutToday ? 1 : 0, target: 1, dueDate: s.today };
    case "missed_workout":
      return { topic, baseline: 0, target: 1, dueDate: addDays(s.today, 2) };
    case "weigh_in":
      return { topic, baseline: 0, target: 1, dueDate: addDays(s.today, 3) };
  }
}

export async function recordRecommendation(db: D1Database, userId: string, eventId: string, p: RecPlan, today: string): Promise<void> {
  try {
    await db
      .prepare(`INSERT OR IGNORE INTO coach_recommendations (id, user_id, event_id, topic, local_date, baseline, target, due_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(newId("rec"), userId, eventId, p.topic, today, p.baseline, p.target, p.dueDate)
      .run();
  } catch { /* table absent (before 0013): nothing to track */ }
}

export async function markChannel(db: D1Database, userId: string, eventId: string, channel: "push" | "assistant"): Promise<void> {
  try {
    await db.prepare(`UPDATE coach_recommendations SET channel = ? WHERE user_id = ? AND event_id = ?`).bind(channel, userId, eventId).run();
  } catch {}
}

/** The user's answer (in the app, or reported by the assistant). Only open recommendations change. */
export async function respond(db: D1Database, userId: string, ref: { id?: string; eventId?: string }, action: "accept" | "reject"): Promise<RecStatus | null> {
  const where = ref.id ? `id = ?` : `event_id = ?`;
  const key = ref.id ?? ref.eventId;
  if (!key) return null;
  try {
    const row = await db
      .prepare(
        `UPDATE coach_recommendations SET status = ?, responded_at = datetime('now')
          WHERE user_id = ? AND ${where} AND status IN ('suggested','accepted','ignored') RETURNING status`
      )
      .bind(action === "accept" ? "accepted" : "rejected", userId, key)
      .first<{ status: RecStatus }>();
    return row?.status ?? null;
  } catch {
    return null;
  }
}

interface OpenRec { id: string; topic: RecTopic; local_date: string; due_date: string; status: RecStatus; target: number | null }

/** Measured value for one recommendation from the user's own data (never from what anybody says). */
async function measure(db: D1Database, s: Snapshot, r: OpenRec): Promise<number> {
  const day = s.days14.find((d) => d.date === r.local_date);
  switch (r.topic) {
    case "protein": return day?.protein ?? 0;
    case "calories": return day?.calories ?? 0;
    case "meal_log": return day?.meals ?? 0;
    case "quiet_check":
      return s.days14.filter((d) => d.date >= r.local_date && d.date <= r.due_date).reduce((n, d) => n + d.meals, 0);
    case "workout":
    case "missed_workout":
      return s.workoutDates.filter((d) => d >= r.local_date && d <= r.due_date).length;
    case "weigh_in":
      return s.weights.filter((w) => w.date >= r.local_date && w.date <= r.due_date).length;
    case "water": {
      if (r.local_date === s.today) return s.habitsToday?.water_ml ?? 0;
      const w = await db.prepare(`SELECT water_ml FROM habit_logs WHERE user_id = ? AND local_date = ?`).bind(s.userId, r.local_date).first<{ water_ml: number | null }>();
      return w?.water_ml ?? 0;
    }
  }
}

export function succeeded(topic: RecTopic, value: number, target: number | null): boolean {
  switch (topic) {
    case "protein":
    case "water":
      return target != null && target > 0 && value >= target * 0.9;
    case "calories":
      return target != null && value > 0 && value <= target;
    default:
      return value >= 1;
  }
}

/**
 * Closes what can be closed: "done" as soon as the data shows it; after the due date → ignored / missed.
 * Calories are judged only when the day is over (eating more later can still break the frame).
 */
export async function evaluateOpen(db: D1Database, s: Snapshot): Promise<{ closed: number }> {
  let open: OpenRec[];
  try {
    const { results } = await db
      .prepare(`SELECT id, topic, local_date, due_date, status, target FROM coach_recommendations WHERE user_id = ? AND outcome IS NULL AND local_date >= ?`)
      .bind(s.userId, addDays(s.today, -13))
      .all<OpenRec>();
    open = results ?? [];
  } catch {
    return { closed: 0 };
  }
  let closed = 0;
  for (const r of open) {
    const value = await measure(db, s, r);
    const over = s.today > r.due_date;
    const ok = succeeded(r.topic, value, r.target);
    if (r.topic === "calories" && !over) continue;
    if (!ok && !over) continue;
    const status: RecStatus = r.status === "rejected" ? "rejected" : ok ? "done" : r.status === "accepted" ? "missed" : "ignored";
    await db
      .prepare(`UPDATE coach_recommendations SET status = ?, outcome = ?, outcome_value = ?, evaluated_at = datetime('now') WHERE id = ? AND outcome IS NULL`)
      .bind(status, ok ? "followed" : "not_followed", Math.round(value * 10) / 10, r.id)
      .run();
    closed++;
  }
  return { closed };
}

export interface TopicStats { topic: RecTopic; total: number; measured: number; followed: number; accepted: number; rejected: number; rejected14: number; lastRejected: string | null }
export interface LearningState {
  stats: TopicStats[];
  paused: RecTopic[]; // rejected twice in 14 days → nothing on this topic for 7 days
  pushOff: RecTopic[]; // rarely followed → in-app only
  focus: RecTopic | null; // this week's focus
}

export function adapt(stats: TopicStats[], today: string): LearningState {
  const paused = stats.filter((t) => t.rejected14 >= 2 && t.lastRejected && addDays(t.lastRejected.slice(0, 10), 7) > today).map((t) => t.topic);
  const pushOff = stats.filter((t) => t.measured >= 4 && t.followed / t.measured < 0.25 && !paused.includes(t.topic)).map((t) => t.topic);
  const candidates = stats
    .filter((t) => !paused.includes(t.topic) && t.rejected === 0 && t.measured >= 2 && t.measured - t.followed >= 2)
    .sort((a, b) => b.measured - b.followed - (a.measured - a.followed));
  return { stats, paused, pushOff, focus: candidates[0]?.topic ?? null };
}

const EMPTY: LearningState = { stats: [], paused: [], pushOff: [], focus: null };

export async function learningState(db: D1Database, userId: string, today: string): Promise<LearningState> {
  try {
    const { results } = await db
      .prepare(
        `SELECT topic, COUNT(*) AS total, SUM(outcome IS NOT NULL) AS measured, SUM(outcome = 'followed') AS followed,
                SUM(status = 'accepted' OR (responded_at IS NOT NULL AND status <> 'rejected')) AS accepted,
                SUM(status = 'rejected') AS rejected,
                SUM(status = 'rejected' AND local_date >= ?) AS rejected14,
                MAX(CASE WHEN status = 'rejected' THEN COALESCE(substr(responded_at, 1, 10), local_date) END) AS lastRejected
           FROM coach_recommendations WHERE user_id = ? AND local_date >= ? GROUP BY topic`
      )
      .bind(addDays(today, -13), userId, addDays(today, -27))
      .all<TopicStats>();
    return adapt((results ?? []).map((r) => ({ ...r, total: +r.total, measured: +(r.measured ?? 0), followed: +(r.followed ?? 0), accepted: +(r.accepted ?? 0), rejected: +(r.rejected ?? 0), rejected14: +(r.rejected14 ?? 0) })), today);
  } catch {
    return EMPTY;
  }
}

/** Open recommendations for the assistant (with the shared event id) and the app. */
export async function openRecommendations(db: D1Database, userId: string, today: string) {
  try {
    const { results } = await db
      .prepare(`SELECT id, event_id AS eventId, topic, status, due_date AS dueDate FROM coach_recommendations WHERE user_id = ? AND outcome IS NULL AND due_date >= ? ORDER BY suggested_at DESC LIMIT 10`)
      .bind(userId, today)
      .all<{ id: string; eventId: string; topic: RecTopic; status: RecStatus; dueDate: string }>();
    return results ?? [];
  } catch {
    return [];
  }
}

// ── Patterns: sleep / energy vs. nutrition and training ─────────────────────────────────────────────
export interface DayFacts { date: string; sleep: number | null; energy: number | null; proteinOk: boolean | null; trained: boolean }
export interface Pattern { id: string; text: string }

const rate = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : 0);

/** Only differences of ≥25 points with ≥3 days on each side — otherwise nothing is claimed. */
export function findPatterns(days: DayFacts[]): Pattern[] {
  const out: Pattern[] = [];
  const short = days.filter((d) => d.sleep != null && d.sleep < 6);
  const rested = days.filter((d) => d.sleep != null && d.sleep >= 7);
  const pShort = short.map((d) => d.proteinOk).filter((x): x is boolean => x != null);
  const pRested = rested.map((d) => d.proteinOk).filter((x): x is boolean => x != null);
  if (pShort.length >= 3 && pRested.length >= 3 && rate(pRested) - rate(pShort) >= 0.25)
    out.push({ id: "sleep_protein", text: `בלילות של פחות מ-6 שעות שינה עמדת ביעד החלבון ב-${Math.round(rate(pShort) * 100)}% מהימים, לעומת ${Math.round(rate(pRested) * 100)}% אחרי שינה של 7 שעות ומעלה.` });
  if (short.length >= 3 && rested.length >= 3 && rate(rested.map((d) => d.trained)) - rate(short.map((d) => d.trained)) >= 0.25)
    out.push({ id: "sleep_training", text: `אחרי שינה קצרה התאמנת ב-${Math.round(rate(short.map((d) => d.trained)) * 100)}% מהימים, ואחרי שינה טובה ב-${Math.round(rate(rested.map((d) => d.trained)) * 100)}%.` });
  const tired = days.filter((d) => d.energy != null && d.energy <= 2).map((d) => d.proteinOk).filter((x): x is boolean => x != null);
  const fresh = days.filter((d) => d.energy != null && d.energy >= 4).map((d) => d.proteinOk).filter((x): x is boolean => x != null);
  if (tired.length >= 3 && fresh.length >= 3 && rate(fresh) - rate(tired) >= 0.25)
    out.push({ id: "energy_protein", text: `בימים של אנרגיה נמוכה עמדת ביעד החלבון ב-${Math.round(rate(tired) * 100)}% מהימים, לעומת ${Math.round(rate(fresh) * 100)}% בימים טובים.` });
  return out;
}

export async function patterns(db: D1Database, s: Snapshot): Promise<Pattern[]> {
  try {
    const { results } = await db
      .prepare(`SELECT local_date, sleep_hours, energy FROM habit_logs WHERE user_id = ? AND local_date >= ? AND local_date < ?`)
      .bind(s.userId, addDays(s.today, -13), s.today)
      .all<{ local_date: string; sleep_hours: number | null; energy: number | null }>();
    const goal = s.target?.protein_g ?? null;
    const days: DayFacts[] = (results ?? []).map((h) => {
      const d = s.days14.find((x) => x.date === h.local_date);
      return { date: h.local_date, sleep: h.sleep_hours, energy: h.energy, proteinOk: d && goal ? d.protein >= goal * 0.9 : null, trained: s.workoutDates.includes(h.local_date) };
    });
    return findPatterns(days);
  } catch {
    return [];
  }
}

/** Short Hebrew summary for the app and the assistant. */
export function learningSummary(l: LearningState, p: Pattern[]) {
  return {
    focus: l.focus ? { topic: l.focus, text: `המיקוד לשבוע: ${TOPIC_HE[l.focus]}. זה הנושא שהכי קשה לך לעמוד בו כרגע.` } : null,
    paused: l.paused.map((t) => ({ topic: t, text: `${TOPIC_HE[t]}: ביקשת פחות, אז המאמן לא מעלה את זה השבוע.` })),
    pushOff: l.pushOff,
    followRates: l.stats.filter((t) => t.measured > 0).map((t) => ({ topic: t.topic, measured: t.measured, followed: t.followed, rejected: t.rejected })),
    patterns: p,
  };
}
