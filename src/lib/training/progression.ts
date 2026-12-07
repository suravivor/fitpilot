// Strength training math — deterministic, explainable, no AI.
//
// Load recommendations follow standard double progression: work inside a
// rep range; when every working set reaches the top of the range with
// reps in reserve, add the smallest sensible load and restart at the
// bottom; otherwise add reps. A drop in performance or sets taken to
// failure with fewer reps than last time → hold or reduce the load.

export interface SetLike {
  reps: number | null;
  weight_kg: number | null;
  rir?: number | null;
  rpe?: number | null;
  set_type?: string | null;
}

/** Epley estimate; only trusted up to 12 reps. */
export function e1rm(weight: number, reps: number): number {
  if (!(weight > 0) || !(reps > 0)) return 0;
  if (reps === 1) return weight;
  const r = Math.min(reps, 12);
  return Math.round(weight * (1 + r / 30) * 10) / 10;
}

export function isWorking(s: SetLike): boolean {
  return (s.set_type ?? "normal") !== "warmup" && (s.reps ?? 0) > 0;
}

export function volume(sets: SetLike[]): number {
  return Math.round(sets.filter(isWorking).reduce((a, s) => a + (s.weight_kg ?? 0) * (s.reps ?? 0), 0));
}

export function bestE1rm(sets: SetLike[]): number {
  return sets.filter(isWorking).reduce((m, s) => Math.max(m, e1rm(s.weight_kg ?? 0, s.reps ?? 0)), 0);
}

export function bestWeight(sets: SetLike[]): number {
  return sets.filter(isWorking).reduce((m, s) => Math.max(m, s.weight_kg ?? 0), 0);
}

/** RIR from RPE when only RPE was logged (RPE 10 = 0 RIR). */
export function effectiveRir(s: SetLike): number | null {
  if (s.rir != null) return s.rir;
  if (s.rpe != null) return Math.max(0, Math.round(10 - s.rpe));
  return null;
}

export function loadIncrement(equipment: string | null | undefined, weight: number): number {
  if (equipment === "dumbbell") return weight < 10 ? 1 : 2;
  if (equipment === "bodyweight") return 0;
  if (equipment === "machine") return weight < 30 ? 2.5 : 5;
  // barbell / default: 2.5 kg total (1.25 per side); 5 kg for heavy lower-body work
  return weight >= 100 ? 5 : 2.5;
}

export type Advice =
  | { kind: "increase_load"; weight: number; reps: number; reason: string }
  | { kind: "add_reps"; weight: number; reps: number; reason: string }
  | { kind: "hold"; weight: number; reps: number; reason: string }
  | { kind: "reduce_load"; weight: number; reps: number; reason: string }
  | { kind: "first_time"; reason: string };

/**
 * @param last   working sets of the most recent session for this exercise
 * @param prev   working sets of the session before that (for trend), may be empty
 */
export function recommendNext(
  last: SetLike[],
  prev: SetLike[],
  repMin: number,
  repMax: number,
  equipment: string | null | undefined,
  locale: "he" | "en" = "he"
): Advice {
  const he = locale === "he";
  const work = last.filter(isWorking);
  if (work.length === 0)
    return { kind: "first_time", reason: he ? "אין עדיין נתונים לתרגיל — בחר משקל שמאפשר 2-3 חזרות ברזרבה." : "No history yet — pick a load that leaves 2-3 reps in reserve." };

  const topWeight = bestWeight(work);
  const atTop = work.filter((s) => (s.weight_kg ?? 0) === topWeight);
  const minReps = Math.min(...atTop.map((s) => s.reps ?? 0));
  const rirs = atTop.map(effectiveRir).filter((x): x is number => x != null);
  const hasEffortData = rirs.length > 0;
  const minRir = hasEffortData ? Math.min(...rirs) : null;

  const lastBest = bestE1rm(work);
  const prevBest = bestE1rm(prev);
  const declined = prevBest > 0 && lastBest < prevBest * 0.95;

  if (declined && (minRir == null || minRir <= 1)) {
    const w = Math.max(0, Math.round(topWeight * 0.9 * 2) / 2);
    return {
      kind: "reduce_load",
      weight: w,
      reps: repMin,
      reason: he
        ? `הביצועים ירדו בכ-${Math.round((1 - lastBest / prevBest) * 100)}% לעומת האימון הקודם. כדאי להוריד מעט משקל ולהתמקד בטכניקה ובהתאוששות.`
        : `Performance dropped about ${Math.round((1 - lastBest / prevBest) * 100)}% vs the previous session. Reduce the load slightly and focus on recovery.`,
    };
  }

  if (minReps >= repMax && (minRir == null || minRir >= 1)) {
    const inc = loadIncrement(equipment, topWeight);
    if (inc === 0)
      return {
        kind: "add_reps",
        weight: topWeight,
        reps: repMax + 1,
        reason: he ? "הגעת לראש טווח החזרות בכל הסטים — אפשר להוסיף חזרה או להאט את הקצב." : "Top of the range on every set — add a rep or slow the tempo.",
      };
    return {
      kind: "increase_load",
      weight: topWeight + inc,
      reps: repMin,
      reason: he
        ? `השלמת ${repMax} חזרות בכל הסטים${hasEffortData ? " עם חזרות ברזרבה" : ""}. הגיע הזמן להוסיף ${inc} ק"ג ולהתחיל שוב מ-${repMin} חזרות.`
        : `You hit ${repMax} reps on every set${hasEffortData ? " with reps in reserve" : ""}. Add ${inc} kg and restart at ${repMin} reps.`,
    };
  }

  if (minReps < repMin && minRir != null && minRir === 0) {
    return {
      kind: "hold",
      weight: topWeight,
      reps: repMin,
      reason: he ? `הסטים הגיעו לכשל מתחת ל-${repMin} חזרות. כדאי להישאר באותו משקל עד שתגיע לטווח בנוחות.` : `Sets went to failure below ${repMin} reps. Stay at this load until the range feels solid.`,
    };
  }

  return {
    kind: "add_reps",
    weight: topWeight,
    reps: Math.min(repMax, Math.max(repMin, minReps + 1)),
    reason: he
      ? `נשאר באותו משקל ונסה להוסיף חזרה אחת (יעד: ${Math.min(repMax, Math.max(repMin, minReps + 1))} חזרות).${hasEffortData ? "" : " רישום RIR יעזור לי לדייק את ההמלצה."}`
      : `Keep the load and add one rep (target ${Math.min(repMax, Math.max(repMin, minReps + 1))}).${hasEffortData ? "" : " Logging RIR helps me fine-tune this."}`,
  };
}

// ── Recovery estimate (not a medical assessment) ────────────────────────

export interface MuscleLoad {
  muscle: string;
  hoursSince: number;
  sets: number;
}

export type RecoveryStatus = "ready" | "recovering" | "fatigued";

export function muscleRecovery(m: MuscleLoad, soreness: number | null, sleepHours: number | null): RecoveryStatus {
  // Base recovery window grows with volume: ~48h for moderate work, ~72h for high.
  let need = m.sets >= 10 ? 72 : m.sets >= 5 ? 48 : 36;
  if (soreness != null && soreness >= 4) need += 24;
  if (sleepHours != null && sleepHours < 6) need += 12;
  if (m.hoursSince >= need) return "ready";
  if (m.hoursSince >= need * 0.6) return "recovering";
  return "fatigued";
}

/** Sleep's effect on readiness (points). Only when the user reported it; no report = no effect. */
export function sleepAdjustment(sleepHours: number | null | undefined): number {
  if (sleepHours == null) return 0;
  if (sleepHours < 6) return -10;
  if (sleepHours < 7) return -4;
  return 0;
}

export function overallReadiness(statuses: RecoveryStatus[], consecutiveDays: number, energy: number | null, sleepHours: number | null = null): number {
  // 0-100 score, explained in the UI as an estimate.
  if (statuses.length === 0 && consecutiveDays === 0) return Math.max(10, Math.min(100, (energy != null ? 60 + energy * 6 : 85) + sleepAdjustment(sleepHours)));
  const penalty = statuses.reduce((a, s) => a + (s === "fatigued" ? 12 : s === "recovering" ? 5 : 0), 0);
  let score = 95 - penalty - Math.max(0, consecutiveDays - 2) * 8;
  if (energy != null) score += (energy - 3) * 5;
  score += sleepAdjustment(sleepHours);
  return Math.max(10, Math.min(100, Math.round(score)));
}
