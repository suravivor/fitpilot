// Diet phases for the weekly target engine (migration 0020). The USER chooses the phase; nothing switches it by
// itself. Until they choose, the phase follows their goal. A diet break is temporary: after its end date the
// previous phase resumes automatically (that was part of the choice).
import { newId } from "@/lib/ids";

export type Phase = "cut" | "maintain" | "bulk" | "diet_break";
export const PHASES: Phase[] = ["cut", "maintain", "bulk", "diet_break"];

export interface PhaseInfo {
  phase: Phase;
  source: "chosen" | "from_goal";
  startedAt: string | null;
  endsAt: string | null;
  resumePhase: Phase | null;
}

export const PHASE_LABEL: Record<Phase, { he: string; en: string; whatHe: string }> = {
  cut: { he: "חיטוב", en: "Cut", whatHe: "גירעון מתון: ירידה של עד 1% ממשקל הגוף בשבוע." },
  maintain: { he: "שמירה", en: "Maintain", whatHe: "אכילה בגובה ההוצאה, כדי לשמור על המשקל." },
  bulk: { he: "מסה", en: "Bulk", whatHe: "עודף קטן לבניית שריר: עלייה של כ-0.25% ממשקל הגוף בשבוע." },
  diet_break: { he: "הפסקת דיאטה", en: "Diet break", whatHe: "תקופה קצרה באכילה בגובה ההוצאה, ואז חזרה לשלב הקודם." },
};

export function phaseFromGoal(goalType: string | null | undefined): Phase {
  if (goalType === "weight_loss" || goalType === "recomposition") return "cut";
  if (goalType === "muscle_gain") return "bulk";
  return "maintain";
}

export async function getPhase(db: D1Database, userId: string, today: string, goalType: string | null | undefined): Promise<PhaseInfo> {
  const r = await db
    .prepare(`SELECT phase, started_at, ends_at, resume_phase FROM target_phases WHERE user_id = ? AND ended_at IS NULL ORDER BY created_at DESC LIMIT 1`)
    .bind(userId)
    .first<{ phase: Phase; started_at: string; ends_at: string | null; resume_phase: Phase | null }>();
  if (!r) return { phase: phaseFromGoal(goalType), source: "from_goal", startedAt: null, endsAt: null, resumePhase: null };
  if (r.phase === "diet_break" && r.ends_at && r.ends_at < today) {
    const back = r.resume_phase ?? phaseFromGoal(goalType);
    return { phase: back, source: "chosen", startedAt: r.ends_at, endsAt: null, resumePhase: null };
  }
  return { phase: r.phase, source: "chosen", startedAt: r.started_at, endsAt: r.ends_at, resumePhase: r.resume_phase };
}

export class PhaseError extends Error {
  constructor(public code: "BAD_PHASE" | "BREAK_NEEDS_END" | "BAD_END") {
    super(code);
  }
}

/** The user's choice. A diet break needs an end date 7–28 days ahead and remembers what to return to. */
export async function setPhase(db: D1Database, userId: string, phase: Phase, today: string, current: PhaseInfo, endsAt?: string | null, now = new Date()) {
  if (!PHASES.includes(phase)) throw new PhaseError("BAD_PHASE");
  if (phase === "diet_break") {
    if (!endsAt) throw new PhaseError("BREAK_NEEDS_END");
    const days = Math.round((Date.parse(`${endsAt}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400_000);
    if (!(days >= 7 && days <= 28)) throw new PhaseError("BAD_END");
  }
  const resume = phase === "diet_break" ? (current.phase === "diet_break" ? current.resumePhase : current.phase) : null;
  await db.batch([
    db.prepare(`UPDATE target_phases SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL`).bind(now.toISOString(), userId),
    db
      .prepare(`INSERT INTO target_phases (id, user_id, phase, started_at, ends_at, resume_phase, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(newId("phs"), userId, phase, today, phase === "diet_break" ? endsAt : null, resume, now.toISOString()),
  ]);
}

/** Weekly rate the engine aims for in each phase (kg/week; negative = loss). Never faster loss than 1%/week. */
export function phaseRate(phase: Phase, weightKg: number | null): number {
  const w = weightKg ?? 75;
  if (phase === "cut") return -Math.min(Math.round(w * 0.01 * 100) / 100, Math.max(0.25, Math.round(w * 0.005 * 100) / 100));
  if (phase === "bulk") return Math.round(w * 0.0025 * 100) / 100;
  return 0;
}
