// Shared business logic for creating new log entries (meal, weight, water,
// workout). Used by the app's own API routes AND by FitPilot Connect when a
// user approves an assistant's proposal — so both paths run the exact same
// validation and side effects (milestones, personal records).
import { z } from "zod";
import { createMeal, defaultSlotFor, type MealSlot } from "@/lib/repo/meals";
import { logItemSchema, resolveItems } from "@/lib/food/resolve";
import { addWeightEntry, getActiveGoal, listWeightEntries } from "@/lib/db";
import { dailyWeights, trendSeries } from "@/lib/coach/weight";
import { addMessage, upsertHabits } from "@/lib/repo/coach";
import { detectPRs, saveWorkout } from "@/lib/repo/workouts";
import { isValidDateStr, localMinutes, todayLocal } from "@/lib/time";
import { newId } from "@/lib/ids";

export interface Actor {
  userId: string;
  tz: string;
  locale: "he" | "en";
}

// ---------- schemas (moved unchanged from the API routes) ----------
export const mealLogSchema = z.object({
  clientRequestId: z.string().min(8).max(64).optional(),
  date: z.string().optional(), // local 'YYYY-MM-DD' (defaults to today)
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).nullable().optional(),
  name: z.string().max(80).nullable().optional(),
  source: z.enum(["MANUAL", "TEMPLATE", "BARCODE", "TEXT_AI"]).optional(),
  items: z.array(logItemSchema).min(1).max(30),
});
export type MealLogInput = z.infer<typeof mealLogSchema>;

export const weightLogSchema = z.object({
  valueKg: z.number().min(25).max(400),
  measuredAt: z.string().optional(), // local 'YYYY-MM-DD', defaults to today
  note: z.string().max(200).optional(),
});
export type WeightLogInput = z.infer<typeof weightLogSchema>;

export const workoutSetSchema = z.object({
  exerciseId: z.string().max(64).nullable().optional(),
  exerciseName: z.string().trim().min(1).max(80),
  exerciseOrder: z.number().int().min(0).max(100).optional(),
  setNumber: z.number().int().positive().max(50),
  setType: z.enum(["normal", "warmup", "drop", "failure"]).optional().default("normal"),
  reps: z.number().int().min(0).max(500).nullable().optional(),
  weightKg: z.number().min(0).max(1000).nullable().optional(),
  rir: z.number().int().min(0).max(10).nullable().optional(),
  rpe: z.number().min(1).max(10).nullable().optional(),
  supersetGroup: z.string().max(8).nullable().optional(),
});
export const workoutLogSchema = z.object({
  clientRequestId: z.string().min(8).max(64).optional(),
  name: z.string().max(80).nullable().optional(),
  planDayId: z.string().max(64).nullable().optional(),
  startedAt: z.string().optional(),
  durationMinutes: z.number().int().min(0).max(600).nullable().optional(),
  feeling: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  // Sets may be empty when the user only marks a workout as done (task 3.2): the session
  // counts, nothing is invented. Then a name or a duration is required.
  sets: z.array(workoutSetSchema).max(200),
}).refine((w) => w.sets.length > 0 || !!w.name?.trim() || (w.durationMinutes ?? 0) > 0, { message: "SETS_OR_SUMMARY_REQUIRED", path: ["sets"] });
export type WorkoutLogInput = z.infer<typeof workoutLogSchema>;

export class FutureDateError extends Error {
  constructor() {
    super("FUTURE_DATE");
  }
}

// ---------- actions ----------
/**
 * Resolves items (server-side nutrition values) and creates the meal. Throws UnresolvedItemError.
 * `estimates[i] = true` marks item i as an AI estimate (e.g. an assistant's photo analysis):
 * it is stored with food_source AI_ESTIMATE and is_estimated = 1, never as a certain value.
 */
export async function logMeal(
  db: D1Database,
  a: Actor,
  body: Omit<MealLogInput, "source"> & { source?: MealLogInput["source"] | "PHOTO_AI" },
  opts: { estimates?: Array<{ confidence: "HIGH" | "MEDIUM" | "LOW" } | null> } = {}
) {
  const today = todayLocal(a.tz);
  const date = body.date && isValidDateStr(body.date) ? body.date : today;
  const items = (await resolveItems(db, a.userId, body.items)).map((it, i) => {
    const est = opts.estimates?.[i];
    if (!est) return it;
    return { ...it, is_estimated: true, confidence: est.confidence, food_source: it.food_item_id ? it.food_source : ("AI_ESTIMATE" as const) };
  });
  return createMeal(db, a.userId, a.tz, {
    localDate: date,
    // Logging for a past day keeps the meal on that day; time = now.
    slot: (body.mealSlot ?? defaultSlotFor(localMinutes(new Date(), a.tz))) as MealSlot,
    source: body.source ?? "MANUAL",
    name: body.name ?? null,
    clientRequestId: body.clientRequestId ?? null,
    items,
  });
}

/** Adds a weigh-in and, when warranted, a trend milestone message. Throws FutureDateError. */
export async function logWeight(db: D1Database, a: Actor, b: WeightLogInput) {
  const today = todayLocal(a.tz);
  const measuredAt = b.measuredAt && isValidDateStr(b.measuredAt) ? b.measuredAt : today;
  if (measuredAt > today) throw new FutureDateError();
  const entry = await addWeightEntry(db, a.userId, b.valueKg, measuredAt, { source: "REPORTED", confidence: "HIGH", note: b.note });
  // Milestone on the TREND (never on one reading): a new lowest trend for a weight-loss goal.
  const [entries, goal] = await Promise.all([listWeightEntries(db, a.userId, 120), getActiveGoal(db, a.userId)]);
  const series = trendSeries(dailyWeights(entries));
  if (goal && (goal.goal_type === "weight_loss" || goal.goal_type === "recomposition") && series.length >= 8) {
    const last = series[series.length - 1];
    const prevMin = Math.min(...series.slice(0, -1).map((p) => p.trend));
    const start = series[0].trend;
    if (last.trend < prevMin - 0.05 && start - last.trend >= 1) {
      const lost = Math.round((start - last.trend) * 10) / 10;
      await addMessage(db, a.userId, {
        role: "coach",
        kind: "milestone",
        dedupeKey: `trendlow:${Math.floor(lost)}`,
        body:
          a.locale === "he"
            ? `אבן דרך: המגמה ירדה ב-${lost} ק"ג מאז שהתחלנו למדוד. זה לא מספר משקילה אחת — זו התקדמות אמיתית.`
            : `Milestone: your trend is down ${lost} kg since we started. That's not one weigh-in — it's real progress.`,
        data: { lost },
      });
    }
  }
  return { entry, entries, series };
}

/** Adds water to a day's habit log (same function the home screen uses). */
export async function logWater(db: D1Database, a: Actor, b: { date?: string; addWaterMl: number }) {
  const day = b.date && isValidDateStr(b.date) ? b.date : todayLocal(a.tz);
  return upsertHabits(db, a.userId, day, { addWaterMl: b.addWaterMl });
}

/** Saves a workout and announces personal records. */
export async function logWorkout(db: D1Database, a: Actor, b: WorkoutLogInput) {
  const order = new Map<string, number>();
  const sets = b.sets.map((s) => {
    if (!order.has(s.exerciseName)) order.set(s.exerciseName, order.size);
    return {
      exerciseId: s.exerciseId ?? null,
      exerciseName: s.exerciseName,
      exerciseOrder: s.exerciseOrder ?? order.get(s.exerciseName)!,
      setNumber: s.setNumber,
      setType: s.setType,
      reps: s.reps ?? null,
      weightKg: s.weightKg ?? null,
      rir: s.rir ?? null,
      rpe: s.rpe ?? null,
      supersetGroup: s.supersetGroup ?? null,
    };
  });
  const { id, duplicate } = await saveWorkout(db, a.userId, a.tz, {
    clientRequestId: b.clientRequestId ?? newId("legacy"),
    name: b.name ?? null,
    planDayId: b.planDayId ?? null,
    startedAt: b.startedAt ?? new Date().toISOString(),
    durationMinutes: b.durationMinutes ?? null,
    feeling: b.feeling ?? null,
    notes: b.notes ?? null,
    sets,
  });
  const prs = duplicate ? [] : await detectPRs(db, a.userId, id);
  if (prs.length) {
    const he = a.locale === "he";
    await addMessage(db, a.userId, {
      role: "coach",
      kind: "milestone",
      dedupeKey: `pr:${id}`,
      body:
        (he ? "שיא אישי חדש 🎉\n" : "New personal record 🎉\n") +
        prs
          .map((p) =>
            p.kind === "weight"
              ? he ? `${p.exercise}: ${p.value} ק"ג (קודם ${p.previous})` : `${p.exercise}: ${p.value} kg (was ${p.previous})`
              : he ? `${p.exercise}: 1RM משוער ${p.value} ק"ג (קודם ${p.previous})` : `${p.exercise}: est. 1RM ${p.value} kg (was ${p.previous})`
          )
          .join("\n"),
      data: { workoutId: id, prs },
    });
  }
  return { id, duplicate, prs };
}
