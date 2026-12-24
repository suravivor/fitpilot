// Read tools for assistants. Every tool reuses FitPilot's existing functions
// (snapshot, plan, analysis, repos) — no parallel calculation logic.
import { countWaitingForToken, listWaitingForToken } from "./photo-share";
import { claimEvent, ASSISTANT_LEASE_MIN } from "@/lib/coach/claims";
import { assistantGuidance, BRIEFING_VERSION } from "./guidance";
import { learningState, learningSummary, openRecommendations, patterns } from "@/lib/coach/learning";
import { isQuietAt, nextPull, quietFor, readDeliveryPrefs } from "@/lib/coach/delivery-prefs";
import { coordinationState } from "@/lib/coach/coordination";
import { z } from "zod";
import type { ToolCtx } from "./context";
import type { Scope } from "./scopes";
import { dailyPlan } from "@/lib/coach/rules";
import { analyzeWeek } from "@/lib/coach/adaptive";
import { getPhase } from "@/lib/coach/phases";
import { recentTargetChanges } from "@/lib/coach/target-changes";
import { proteinBySlot, SLOT_LABEL_HE, SLOT_ORDER } from "@/lib/food/protein";
import { dailyWeights, hasTrend, trendSeries, weeklyRate, MIN_TREND_DAYS } from "@/lib/coach/weight";
import { getDiary, getDailyTotals, totalsOf } from "@/lib/repo/meals";
import { getActiveGoal, getActiveNutritionTarget, listBodyMeasurements, listWeightEntries, computeWeightTrend } from "@/lib/db";
import { getActivePlan, listPlans, nextPlanDay, listWorkouts, exerciseHistory, lastSessionsFor, recentMuscleLoad, workoutDates } from "@/lib/repo/workouts";
import { getHabits, listCommitments, listMessages, listNotifications, type MemoryItem } from "@/lib/repo/coach";
import { decisionOutcomes } from "@/lib/coach/decision-store";
import { searchFoods, lookupBarcode } from "@/lib/repo/foods";
import { isWorking, recommendNext, muscleRecovery, overallReadiness, volume } from "@/lib/training/progression";
import { addDays, isValidDateStr, localDate, localMinutes, localTime, sqlTime, weekStart } from "@/lib/time";

export interface ReadTool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  scope: Scope;
  method: "GET";
  summary: string;
  input: S;
  run(ctx: ToolCtx, input: z.output<S>): Promise<unknown>;
  text?(data: never): string;
}

const r1 = (n: number | null | undefined) => (n == null ? null : Math.round(n));
const r10 = (n: number | null | undefined) => (n == null ? null : Math.round(n * 10) / 10);
const dateStr = z.string().refine((s) => isValidDateStr(s), "YYYY-MM-DD");
const fmt = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("he-IL"));

function rangeOf(ctx: ToolCtx, from: string | undefined, to: string | undefined, maxDays: number, defDays: number) {
  return ctx.snapshot().then((s) => {
    const end = to && to <= s.today ? to : s.today;
    let start = from ?? addDays(end, -(defDays - 1));
    if (start > end) start = end;
    if (addDays(start, maxDays - 1) < end) start = addDays(end, -(maxDays - 1));
    return { from: start, to: end };
  });
}

// ---------------- profile / today ----------------
const getProfile: ReadTool = {
  name: "get_profile",
  scope: "read:profile",
  method: "GET",
  summary: "Goal and training/nutrition context. No email or account data.",
  input: z.object({}),
  async run(ctx) {
    const p = ctx.viewer.profile;
    const goal = await getActiveGoal(ctx.db, ctx.viewer.userId);
    return {
      displayName: ctx.viewer.displayName,
      locale: ctx.viewer.locale,
      timezone: ctx.viewer.tz,
      goal: goal ? { type: goal.goal_type, targetValue: goal.target_value, unit: goal.unit, targetDate: goal.target_date } : null,
      body: { age: p.age ?? null, heightCm: p.height_cm ?? null, sex: p.sex ?? null },
      training: { daysPerWeek: p.training_days_per_week ?? null, activityLevel: p.activity_level ?? null, equipment: p.equipment ?? null },
      nutrition: { dietaryPrefs: p.dietary_prefs ?? null, allergies: p.allergies ?? null },
    };
  },
};

type TodayData = Awaited<ReturnType<typeof todayData>>;
async function todayData(ctx: ToolCtx) {
  const s = await ctx.snapshot();
  const x = await ctx.extras();
  const plan = dailyPlan(s, x);
  const meals = await getDiary(ctx.db, ctx.viewer.userId, s.today);
  const t = s.target;
  return {
    date: s.today,
    localTime: `${String(Math.floor(s.minutes / 60)).padStart(2, "0")}:${String(s.minutes % 60).padStart(2, "0")}`,
    target: t ? { calories: t.calories_kcal, protein: t.protein_g, carbs: t.carbs_g, fat: t.fat_g } : null,
    eaten: { calories: r1(s.todayTotals.calories), protein: r1(s.todayTotals.protein), carbs: r1(s.todayTotals.carbs), fat: r1(s.todayTotals.fat) },
    remaining: t ? { calories: r1(t.calories_kcal - s.todayTotals.calories), protein: r1(t.protein_g - s.todayTotals.protein) } : null,
    proteinBySlot: proteinBySlot(meals),
    meals: meals.map((m) => ({ slot: m.meal_slot, time: (m.logged_at ?? "").slice(11, 16) || null, name: m.name, calories: r1(totalsOf([m]).calories), protein: r1(totalsOf([m]).protein), items: m.items.map((i) => i.food_name) })),
    workout: { trainingDay: !!s.nextDay && !s.workoutToday, doneToday: s.workoutToday, next: s.nextDay ? { planDayId: s.nextDay.id, name: s.nextDay.name, exercises: s.nextDay.exercises.length } : null },
    water: { ml: s.habitsToday?.water_ml ?? 0, goalMl: s.waterGoalMl },
    tasks: plan.tasks.map((k) => ({ kind: k.kind, title: k.title, done: k.done })),
    focus: { kind: plan.focus.kind, title: plan.focus.title, body: plan.focus.body },
  };
}
const todayText = (d: TodayData) =>
  [
    `היום (${d.date}, ${d.localTime}):`,
    d.target
      ? `נאכלו ${fmt(d.eaten.calories)} מתוך ${fmt(d.target.calories)} קק"ל, חלבון ${fmt(d.eaten.protein)}/${fmt(d.target.protein)} ג׳. נותרו ${fmt(d.remaining?.calories)} קק"ל ו-${fmt(d.remaining?.protein)} ג׳ חלבון.`
      : `נאכלו ${fmt(d.eaten.calories)} קק"ל, חלבון ${fmt(d.eaten.protein)} ג׳ (אין יעד מוגדר).`,
    d.meals.length ? `חלבון לפי ארוחה: ${SLOT_ORDER.map((k) => `${SLOT_LABEL_HE[k]} ${d.proteinBySlot[k] == null ? "טרם נרשם" : `${fmt(d.proteinBySlot[k] as number)} ג׳`}`).join(" · ")}.` : "",
    d.meals.length ? `ארוחות: ${d.meals.map((m) => `${m.time ?? ""} ${m.items.slice(0, 3).join(", ")} (${fmt(m.calories)} קק"ל)`.trim()).join(" · ")}` : "עדיין לא נרשמו ארוחות היום.",
    d.workout.doneToday ? "אימון: בוצע היום." : d.workout.next ? `אימון הבא: ${d.workout.next.name} (${d.workout.next.exercises} תרגילים).` : "אין אימון מתוכנן.",
    `מים: ${fmt(d.water.ml)}/${fmt(d.water.goalMl)} מ"ל.`,
    `מיקוד: ${d.focus.title}.`,
  ].join("\n");

const getToday: ReadTool = {
  name: "get_today",
  scope: "read:today",
  method: "GET",
  summary: "Today: targets, eaten, remaining, meals, workout, water, tasks, focus.",
  input: z.object({}),
  run: (ctx) => todayData(ctx),
  text: todayText as (d: never) => string,
};

// ---------------- nutrition ----------------
const getMeals: ReadTool = {
  name: "get_meals",
  scope: "read:nutrition",
  method: "GET",
  summary: "Meals with items and nutrition for a date range (max 31 days).",
  input: z.object({ from: dateStr.optional(), to: dateStr.optional() }),
  async run(ctx, i: { from?: string; to?: string }) {
    const { from, to } = await rangeOf(ctx, i.from, i.to, 31, 1);
    const { results: meals } = await ctx.db
      .prepare(`SELECT id, local_date, meal_slot, name, logged_at FROM meals WHERE user_id = ? AND local_date BETWEEN ? AND ? ORDER BY local_date ASC, logged_at ASC LIMIT 500`)
      .bind(ctx.viewer.userId, from, to)
      .all<{ id: string; local_date: string; meal_slot: string | null; name: string | null; logged_at: string }>();
    const ids = (meals ?? []).map((m) => m.id);
    const items = ids.length
      ? (
          await ctx.db
            .prepare(
              `SELECT mi.id, mi.meal_id, mi.food_name, mi.quantity, mi.unit, mi.unit_label, mi.unit_count, mi.alcohol_g, mi.calories_kcal, mi.protein_g, mi.carbs_g, mi.fat_g, mi.is_estimated
                 FROM meal_items mi JOIN meals m ON m.id = mi.meal_id
                WHERE m.user_id = ? AND m.local_date BETWEEN ? AND ?`
            )
            .bind(ctx.viewer.userId, from, to)
            .all<{ id: string; meal_id: string; food_name: string; quantity: number; unit: string; unit_label: string | null; unit_count: number | null; alcohol_g: number | null; calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number; is_estimated: number }>()
        ).results ?? []
      : [];
    const byDay = new Map<string, unknown[]>();
    for (const m of meals ?? []) {
      const its = items.filter((x) => x.meal_id === m.id);
      const day = byDay.get(m.local_date) ?? [];
      day.push({
        slot: m.meal_slot,
        time: (m.logged_at ?? "").slice(11, 16) || null,
        name: m.name,
        totals: totalsOf([{ items: its }]),
        // entryId: the handle for propose_edit_entry / propose_fix_amount / propose_move_entry.
        items: its.map((x) => ({ entryId: x.id, name: x.food_name, quantity: x.quantity, unit: x.unit, unitLabel: x.unit_label, unitCount: x.unit_count, alcohol: x.alcohol_g, calories: r1(x.calories_kcal), protein: r10(x.protein_g), carbs: r10(x.carbs_g), fat: r10(x.fat_g), estimated: !!x.is_estimated })),
      });
      byDay.set(m.local_date, day);
    }
    const totals = await getDailyTotals(ctx.db, ctx.viewer.userId, from, to);
    return { from, to, days: [...byDay.entries()].map(([date, ms]) => ({ date, totals: totals.find((t) => t.date === date) ?? null, meals: ms })) };
  },
};

const getTargets: ReadTool = {
  name: "get_targets",
  scope: "read:nutrition",
  method: "GET",
  summary: "Current nutrition targets and their history.",
  input: z.object({ includeHistory: z.enum(["true", "false"]).optional() }),
  async run(ctx, i: { includeHistory?: string }) {
    const t = await getActiveNutritionTarget(ctx.db, ctx.viewer.userId);
    const history =
      i.includeHistory === "true"
        ? (
            await ctx.db
              .prepare(`SELECT calories_kcal, protein_g, carbs_g, fat_g, effective_from, effective_to, source FROM nutrition_targets WHERE user_id = ? ORDER BY effective_from DESC LIMIT 20`)
              .bind(ctx.viewer.userId)
              .all()
          ).results
        : undefined;
    return {
      current: t ? { calories: t.calories_kcal, protein: t.protein_g, carbs: t.carbs_g, fat: t.fat_g, since: t.effective_from, source: t.source } : null,
      ...(history ? { history } : {}),
      note: "Targets are set by FitPilot (onboarding and the weekly check-in). Assistants cannot change them.",
    };
  },
  text: ((d: { current: { calories: number; protein: number; carbs: number; fat: number; since: string } | null }) =>
    d.current ? `היעד הנוכחי (מאז ${d.current.since.slice(0, 10)}): ${fmt(d.current.calories)} קק"ל, חלבון ${d.current.protein} ג׳, פחמימות ${d.current.carbs} ג׳, שומן ${d.current.fat} ג׳.` : "אין יעד תזונה מוגדר.") as (d: never) => string,
};

type ReviewData = Awaited<ReturnType<typeof nutritionReview>>;
async function nutritionReview(ctx: ToolCtx, days: number) {
  const s = await ctx.snapshot();
  const from = addDays(s.today, -(days - 1));
  const totals = await getDailyTotals(ctx.db, ctx.viewer.userId, from, s.today);
  const t = s.target;
  const logged = totals.filter((d) => d.meals > 0 && d.date < s.today);
  const offTarget = t
    ? logged
        .map((d) => {
          const reasons: string[] = [];
          if (d.calories > t.calories_kcal * 1.15) reasons.push("calories_high");
          if (d.calories < t.calories_kcal * 0.7) reasons.push("calories_low_or_incomplete");
          if (d.protein < t.protein_g * 0.8) reasons.push("protein_low");
          return { date: d.date, calories: r1(d.calories), protein: r1(d.protein), reasons };
        })
        .filter((d) => d.reasons.length)
    : [];
  const avg = (k: "calories" | "protein") => (logged.length ? r1(logged.reduce((a, d) => a + d[k], 0) / logged.length) : null);
  return {
    from,
    to: s.today,
    days,
    loggedDays: logged.length,
    target: t ? { calories: t.calories_kcal, protein: t.protein_g } : null,
    average: { calories: avg("calories"), protein: avg("protein") },
    offTargetDays: offTarget,
    note: "Today is excluded (still in progress). Days without logs are unknown, not zero.",
  };
}
const getNutritionReview: ReadTool = {
  name: "get_nutrition_review",
  scope: "read:nutrition",
  method: "GET",
  summary: "Days off target (calories/protein), averages and logging consistency (max 28 days).",
  input: z.object({ days: z.coerce.number().int().min(3).max(28).optional() }),
  run: (ctx, i: { days?: number }) => nutritionReview(ctx, i.days ?? 14),
  text: ((d: ReviewData) =>
    [
      `סקירת תזונה ל-${d.days} ימים (${d.loggedDays} ימים מתועדים, בלי היום):`,
      d.target ? `ממוצע: ${fmt(d.average.calories)} קק"ל מתוך ${fmt(d.target.calories)}, חלבון ${fmt(d.average.protein)}/${d.target.protein} ג׳.` : "אין יעד מוגדר.",
      d.offTargetDays.length
        ? `ימים מחוץ ליעד: ${d.offTargetDays.map((x) => `${x.date} (${x.reasons.map((r) => (r === "protein_low" ? "חלבון נמוך" : r === "calories_high" ? "קלוריות גבוהות" : "קלוריות נמוכות או תיעוד חלקי")).join(", ")})`).join("; ")}`
        : "לא נמצאו ימים מחוץ ליעד בימים המתועדים.",
    ].join("\n")) as (d: never) => string,
};

const suggestMealsTool: ReadTool = {
  name: "suggest_meals",
  scope: "read:nutrition",
  method: "GET",
  summary: "Meal ideas that fit what is left today (uses dietary preferences and allergies).",
  input: z.object({}),
  async run(ctx) {
    const s = await ctx.snapshot();
    const x = await ctx.extras();
    const t = s.target;
    return {
      remaining: t ? { calories: r1(t.calories_kcal - s.todayTotals.calories), protein: r1(t.protein_g - s.todayTotals.protein) } : null,
      suggestions: x.suggestions.map((g) => ({ name: g.name, calories: r1(g.macros.calories), protein: r1(g.macros.protein), carbs: r1(g.macros.carbs), fat: r1(g.macros.fat) })),
    };
  },
};

const searchFoodsTool: ReadTool = {
  name: "search_foods",
  scope: "read:nutrition",
  method: "GET",
  summary: "Search FitPilot's food database (reference foods + the user's own foods). Values per 100 g.",
  input: z.object({ q: z.string().trim().min(2).max(60) }),
  async run(ctx, i: { q: string }) {
    const res = await searchFoods(ctx.db, ctx.viewer.userId, i.q);
    return {
      results: (res as Array<Record<string, unknown>>).slice(0, 15).map((f) => ({
        foodId: f.id,
        name: f.name,
        per100: { calories: f.calories_per_100, protein: f.protein_per_100, carbs: f.carbs_per_100, fat: f.fat_per_100 },
        servingG: f.serving_g ?? null,
        servingLabel: f.serving_label ?? null,
      })),
    };
  },
};

const lookupBarcodeTool: ReadTool = {
  name: "lookup_barcode",
  scope: "read:nutrition",
  method: "GET",
  summary: "Look up a packaged product by barcode (8–14 digits).",
  input: z.object({ code: z.string().regex(/^\d{8,14}$/) }),
  async run(ctx, i: { code: string }) {
    const f = await lookupBarcode(ctx.db, ctx.viewer.userId, i.code);
    return f
      ? { found: true, foodId: f.id, name: f.name, per100: { calories: f.calories_per_100, protein: f.protein_per_100, carbs: f.carbs_per_100, fat: f.fat_per_100 } }
      : { found: false };
  },
};

// ---------------- body ----------------
type WeightData = Awaited<ReturnType<typeof weightData>>;
async function weightData(ctx: ToolCtx, days: number) {
  const s = await ctx.snapshot();
  const entries = await listWeightEntries(ctx.db, ctx.viewer.userId, 200);
  const since = addDays(s.today, -(days - 1));
  const daily = dailyWeights(entries);
  const series = trendSeries(daily).filter((p) => p.date >= since);
  const trendAvailable = hasTrend(daily);
  const trend = trendAvailable ? computeWeightTrend(entries) : null;
  const rate = trendAvailable ? weeklyRate(daily, s.today) : null;
  return {
    days,
    trendAvailable,
    minTrendDays: MIN_TREND_DAYS,
    entries: series.map((p) => ({ date: p.date, kg: r10(p.kg), trend: trendAvailable ? r10(p.trend) : null })),
    latest: trend,
    kgPerWeek: rate ? r10(rate.kgPerWeek) : null,
    daysSinceWeighIn: s.trend.daysSinceWeighIn,
    note: "Read the trend, not single weigh-ins.",
  };
}
const getWeightTrend: ReadTool = {
  name: "get_weight_trend",
  scope: "read:body",
  method: "GET",
  summary: "Weigh-ins with a smoothed trend and weekly rate (max 180 days).",
  input: z.object({ days: z.coerce.number().int().min(7).max(180).optional() }),
  run: (ctx, i: { days?: number }) => weightData(ctx, i.days ?? 60),
  text: ((d: WeightData) => {
    const last = d.entries[d.entries.length - 1];
    return last
      ? `משקל אחרון: ${last.kg} ק"ג (${last.date}). מגמה: ${d.trendAvailable ? `${last.trend} ק"ג` : `עדיין אין (נדרשות לפחות ${d.minTrendDays} שקילות בימים שונים)`}. קצב: ${d.kgPerWeek == null ? "לא מספיק נתונים" : `${d.kgPerWeek > 0 ? "+" : ""}${d.kgPerWeek} ק"ג לשבוע`}. ימים מאז שקילה: ${d.daysSinceWeighIn ?? "—"}.`
      : "אין שקילות בתקופה הזו.";
  }) as (d: never) => string,
};

const getMeasurements: ReadTool = {
  name: "get_measurements",
  scope: "read:body",
  method: "GET",
  summary: "Body measurements over time.",
  input: z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }),
  async run(ctx, i: { limit?: number }) {
    const rows = await listBodyMeasurements(ctx.db, ctx.viewer.userId, i.limit ?? 30);
    return {
      measurements: (rows as unknown as Array<Record<string, unknown>>).map((m) => {
        const { id: _id, user_id: _u, ...rest } = m;
        return rest;
      }),
    };
  },
};

// ---------------- training ----------------
const getTrainingPlan: ReadTool = {
  name: "get_training_plan",
  scope: "read:training",
  method: "GET",
  summary: "The active training plan, its days and exercises, and the next day.",
  input: z.object({}),
  async run(ctx) {
    const plan = await getActivePlan(ctx.db, ctx.viewer.userId);
    const next = await nextPlanDay(ctx.db, ctx.viewer.userId, plan);
    return {
      plan: plan
        ? {
            name: plan.name,
            daysPerWeek: plan.days_per_week,
            days: plan.days.map((d) => ({ planDayId: d.id, name: d.name, exercises: d.exercises.map((e) => ({ name: e.exercise_name, sets: e.target_sets, repMin: e.rep_min, repMax: e.rep_max, restSeconds: e.rest_seconds })) })),
          }
        : null,
      nextDay: next ? { planDayId: next.id, name: next.name } : null,
      note: "Plans are changed by the user in FitPilot. Assistants cannot change them.",
    };
  },
};

type SessionData = Awaited<ReturnType<typeof workoutSession>>;
/** Same logic as the live workout screen (/api/workouts/prefill). */
async function workoutSession(ctx: ToolCtx, planDayId?: string) {
  const db = ctx.db;
  let day = null;
  if (planDayId) {
    const plans = await listPlans(db, ctx.viewer.userId);
    day = plans.flatMap((p) => p.days).find((d) => d.id === planDayId) ?? null;
  } else {
    day = await nextPlanDay(db, ctx.viewer.userId, await getActivePlan(db, ctx.viewer.userId));
  }
  if (!day) return { day: null, exercises: [] };
  const items = day.exercises.map((e) => ({ name: e.exercise_name, sets: e.target_sets, repMin: e.rep_min, repMax: e.rep_max, rest: e.rest_seconds, equipment: e.equipment ?? null }));
  const history = await lastSessionsFor(db, ctx.viewer.userId, items.map((i) => i.name));
  return {
    day: { planDayId: day.id, name: day.name },
    exercises: items.map((i) => {
      const h = history.get(i.name);
      const last = (h?.last ?? []).filter(isWorking);
      const advice = recommendNext(last, (h?.prev ?? []).filter(isWorking), i.repMin, i.repMax, i.equipment, ctx.viewer.locale);
      return {
        name: i.name,
        target: { sets: i.sets, repMin: i.repMin, repMax: i.repMax, restSeconds: i.rest },
        lastTime: h?.lastDate ? { date: h.lastDate, sets: last.map((s) => ({ reps: s.reps, weightKg: s.weight_kg, rir: s.rir })) } : null,
        recommendation: advice,
      };
    }),
  };
}
const getWorkoutSession: ReadTool = {
  name: "get_workout_session",
  scope: "read:training",
  method: "GET",
  summary: "Today's (or a given) plan day: exercises, last performance and a load recommendation per exercise.",
  input: z.object({ planDayId: z.string().max(64).optional() }),
  run: (ctx, i: { planDayId?: string }) => workoutSession(ctx, i.planDayId),
  text: ((d: SessionData) =>
    d.day
      ? [`אימון: ${d.day.name}`, ...d.exercises.map((e, n) => {
          const r = e.recommendation as { kind: string; weight?: number; reps?: number; reason: string };
          const last = e.lastTime ? e.lastTime.sets.map((s) => `${s.weightKg ?? "—"}×${s.reps ?? "—"}`).join(", ") : "אין היסטוריה";
          return `${n + 1}. ${e.name}: ${e.target.sets} סטים, ${e.target.repMin}–${e.target.repMax} חזרות. בפעם הקודמת: ${last}. המלצה: ${r.weight != null ? `${r.weight} ק"ג × ${r.reps}. ` : ""}${r.reason}`;
        })].join("\n")
      : "אין תוכנית אימונים פעילה.") as (d: never) => string,
};

const getWorkoutHistory: ReadTool = {
  name: "get_workout_history",
  scope: "read:training",
  method: "GET",
  summary: "Completed workouts with sets, newest first (limit up to 60; optional date range).",
  input: z.object({ from: dateStr.optional(), to: dateStr.optional(), limit: z.coerce.number().int().min(1).max(60).optional() }),
  async run(ctx, i: { from?: string; to?: string; limit?: number }) {
    const ws = await listWorkouts(ctx.db, ctx.viewer.userId, i.limit ?? 20);
    return {
      workouts: ws
        .filter((w) => (!i.from || (w.local_date ?? "") >= i.from) && (!i.to || (w.local_date ?? "") <= i.to))
        .map((w) => ({
          date: w.local_date,
          name: w.name,
          durationMinutes: w.duration_minutes,
          feeling: w.feeling,
          volumeKg: r1(w.volume),
          exercises: w.exercises.map((name) => ({ name, sets: w.sets.filter((s) => s.exercise_name === name).map((s) => ({ type: s.set_type, reps: s.reps, weightKg: s.weight_kg, rir: s.rir })) })),
        })),
    };
  },
};

const getExerciseHistory: ReadTool = {
  name: "get_exercise_history",
  scope: "read:training",
  method: "GET",
  summary: "Performance over time for one exercise (estimated 1RM, top weight, volume).",
  input: z.object({ exercise: z.string().trim().min(1).max(80), limit: z.coerce.number().int().min(1).max(60).optional() }),
  async run(ctx, i: { exercise: string; limit?: number }) {
    const h = await exerciseHistory(ctx.db, ctx.viewer.userId, i.exercise, i.limit ?? 20);
    return { exercise: i.exercise, sessions: h.map((x) => ({ date: x.date, e1rmKg: r10(x.e1rm), topWeightKg: x.topWeight, volumeKg: r1(x.volume) })) };
  },
};

type WeekData = Awaited<ReturnType<typeof trainingWeek>>;
async function trainingWeek(ctx: ToolCtx) {
  const s = await ctx.snapshot();
  const today = s.today;
  const [loads, dates, commitments, recent] = await Promise.all([
    recentMuscleLoad(ctx.db, ctx.viewer.userId),
    workoutDates(ctx.db, ctx.viewer.userId, addDays(today, -13), today),
    listCommitments(ctx.db, ctx.viewer.userId),
    listWorkouts(ctx.db, ctx.viewer.userId, 30),
  ]);
  const planned = commitments.find((c) => c.kind === "workouts_per_week")?.target_value ?? s.plan?.days_per_week ?? s.trainingDaysPerWeek ?? null;
  const wk = weekStart(today);
  const vol = (from: string, to: string) => r1(recent.filter((w) => (w.local_date ?? "") >= from && (w.local_date ?? "") <= to).reduce((a, w) => a + volume(w.sets), 0));
  const h = s.habitsToday;
  const statuses = loads.map((m) => ({ ...m, status: muscleRecovery(m, h?.soreness ?? null, h?.sleep_hours ?? null) }));
  return {
    weekStart: wk,
    workoutsThisWeek: dates.filter((d) => d >= wk).length,
    planned,
    volumeKg: { last7Days: vol(addDays(today, -6), today), previous7Days: vol(addDays(today, -13), addDays(today, -7)) },
    consecutiveTrainingDays: s.consecutiveTrainingDays,
    readiness: { score: overallReadiness(statuses.map((x) => x.status), s.consecutiveTrainingDays, h?.energy ?? null, (h as { sleep_hours?: number | null } | undefined)?.sleep_hours ?? null), muscles: statuses.map((x) => ({ muscle: x.muscle, hoursSince: x.hoursSince, sets: x.sets, status: x.status })) },
  };
}
const getTrainingWeek: ReadTool = {
  name: "get_training_week",
  scope: "read:training",
  method: "GET",
  summary: "Workouts this week vs plan, 7-day volume vs previous 7 days, streak and readiness.",
  input: z.object({}),
  run: (ctx) => trainingWeek(ctx),
  text: ((d: WeekData) =>
    `השבוע: ${d.workoutsThisWeek}${d.planned ? ` מתוך ${d.planned}` : ""} אימונים. נפח 7 ימים: ${fmt(d.volumeKg.last7Days)} ק"ג (קודם: ${fmt(d.volumeKg.previous7Days)}). ימי אימון ברצף: ${d.consecutiveTrainingDays}. מוכנות: ${d.readiness.score}/100.`) as (d: never) => string,
};

// ---------------- habits / coach ----------------
const getHabitsTool: ReadTool = {
  name: "get_habits",
  scope: "read:habits",
  method: "GET",
  summary: "Water and daily habits per day (max 60 days) and weekly commitments.",
  input: z.object({ from: dateStr.optional(), to: dateStr.optional() }),
  async run(ctx, i: { from?: string; to?: string }) {
    const { from, to } = await rangeOf(ctx, i.from, i.to, 60, 7);
    const [habits, commitments] = await Promise.all([getHabits(ctx.db, ctx.viewer.userId, from, to), listCommitments(ctx.db, ctx.viewer.userId)]);
    const s = await ctx.snapshot();
    return { from, to, waterGoalMl: s.waterGoalMl, days: habits, commitments: commitments.map((c) => ({ kind: c.kind, target: c.target_value })) };
  },
};

type WeeklyData = Awaited<ReturnType<typeof weekly>>;
async function weekly(ctx: ToolCtx) {
  const snap = await ctx.snapshot();
  const a = analyzeWeek(snap, await getPhase(ctx.db, ctx.viewer.userId, snap.today, snap.goal?.goal_type));
  return {
    from: a.from,
    to: a.to,
    loggedDays: a.loggedDays,
    avgCalories: a.avgCalories,
    avgProtein: a.avgProtein,
    workouts: a.workouts,
    trendChangeKg: a.trendChangeKg,
    rateKgPerWeek: a.rateKgPerWeek,
    pace: a.pace,
    dataQuality: a.quality,
    summary: a.summary,
    phase: a.phase?.phase ?? null,
    expenditureRange: a.expenditureRange,
    targetRateKgPerWeek: a.targetRateKgPerWeek,
    bounds: a.bounds,
    // Every past change of the target, with the reason the user saw (newest first).
    targetChanges: await recentTargetChanges(ctx.db, ctx.viewer.userId, 5),
    suggestion: a.proposal ? { calories: a.proposal.calories, protein: a.proposal.protein, reason: a.reason, howToApply: "Only the user can apply it, in FitPilot's weekly check-in." } : null,
  };
}
const getWeeklySummary: ReadTool = {
  name: "get_weekly_summary",
  scope: "read:coach",
  method: "GET",
  summary: "FitPilot's weekly analysis: adherence, trend, pace, data quality, and a target suggestion if justified.",
  input: z.object({}),
  run: (ctx) => weekly(ctx),
  text: ((d: WeeklyData) => [`סיכום שבועי (${d.from}–${d.to}):`, ...d.summary, d.suggestion ? `הצעת יעד מ-FitPilot: ${fmt(d.suggestion.calories)} קק"ל. ${d.suggestion.reason} (מאשרים רק בבדיקה השבועית באפליקציה.)` : ""].filter(Boolean).join("\n")) as (d: never) => string,
};

function lifeCoachBrief(lc: import("@/lib/coach/lifecoach").LifeCoachState | null) {
  if (!lc) return null;
  const needs = (w: boolean, c: boolean) => [w ? "weight" : null, c ? "waist" : null].filter(Boolean) as string[];
  return {
    opening: lc.baseline.active ? { active: true, needs: needs(lc.baseline.needWeight, lc.baseline.needWaist) } : { active: false, needs: [] as string[] },
    weekly: {
      eventDate: lc.weekly.eventDate,
      nextEventDate: lc.weekly.nextEventDate,
      open: lc.weekly.open,
      followUpDay: lc.weekly.isFollowUpDay,
      done: lc.weekly.done,
      skipped: lc.weekly.skipped,
      skipReason: lc.weekly.skipReason,
      needs: lc.weekly.open ? needs(lc.weekly.needWeight, lc.weekly.needWaist) : ([] as string[]),
    },
    snoozedByUser: lc.snoozed,
  };
}

function activeContextsBrief(memory: MemoryItem[]) {
  return memory
    .filter((m) => m.source === "assistant")
    .map((m) => {
      let domains: string[] = [];
      try {
        domains = m.domains ? (JSON.parse(m.domains) as string[]) : [];
      } catch {}
      return { id: m.id, text: m.content, domains, startsAt: m.starts_at ?? null, until: m.expires_at ?? null, savedBy: m.approval === "auto_policy" ? "domain_policy" : m.approval === "user" ? "user_approved" : "before_policy" };
    });
}

type BriefingData = Awaited<ReturnType<typeof briefing>>;
async function briefing(ctx: ToolCtx, kind: "morning" | "evening" | "weekly") {
  const s = await ctx.snapshot();
  const today = await todayData(ctx);
  const review = await nutritionReview(ctx, 7);
  const anomalies: string[] = [];
  const lowProtein = review.offTargetDays.filter((d) => d.reasons.includes("protein_low")).length;
  if (review.loggedDays >= 3 && lowProtein >= Math.ceil(review.loggedDays / 2)) anomalies.push(`protein_low_on_${lowProtein}_of_${review.loggedDays}_logged_days`);
  if (review.loggedDays <= 2) anomalies.push("few_logged_days_this_week");
  if (s.trend.daysSinceWeighIn != null && s.trend.daysSinceWeighIn >= 7) anomalies.push(`no_weigh_in_for_${s.trend.daysSinceWeighIn}_days`);
  const planned = s.trainingDaysPerWeek;
  if (planned && s.weekday >= 4 && s.workoutsThisWeek + (7 - s.weekday) < planned) anomalies.push(`behind_training_plan_${s.workoutsThisWeek}_of_${planned}`);
  const sentToday = (await listNotifications(ctx.db, ctx.viewer.userId, 10))
    .filter((n) => (n as { status?: string; created_at?: string }).status === "SENT" && String((n as { created_at?: string }).created_at ?? "").slice(0, 10) >= addDays(s.today, -1))
    .map((n) => (n as { kind: string }).kind);
  return {
    // FIRST: the rules every assistant follows (versioned; see lib/connect/guidance.ts).
    assistant_guidance: assistantGuidance(),
    briefing_version: BRIEFING_VERSION,
    kind,
    today,
    week: kind === "weekly" ? await weekly(ctx) : undefined,
    nutrition7d: { loggedDays: review.loggedDays, averages: review.average, offTargetDays: review.offTargetDays.length },
    anomalies,
    appNotificationsRecently: sentToday,
    // One coach, one voice: what FitPilot already showed/sent today, what's pending, last action.
    coordination: await coordinationState(ctx.db, ctx.viewer.userId, new Date(ctx.now.getTime() - s.minutes * 60_000)),
    // Life Coach: the opening measurements and the weekly event, so a conversation never re-asks.
    checkin: lifeCoachBrief((await ctx.extras()).lifeCoach ?? null),
    // Learning coach: open recommendations (with the shared eventId) and what the coach learned about this user.
    recommendations: await openRecommendations(ctx.db, ctx.viewer.userId, s.today),
    learning: learningSummary(await learningState(ctx.db, ctx.viewer.userId, s.today), await patterns(ctx.db, s)),
    // Personal context the coach is using right now (in effect today), with who let it in.
    activeContexts: activeContextsBrief(s.memory),
    // Meal photos the user chose to send YOU (consent given in FitPilot), waiting for your estimate.
    photoShares: { waiting: await countWaitingForToken(ctx.db, ctx.viewer.userId, ctx.token.id, ctx.now) },
    // What happened to the coach's recent decisions: sent → read → answered → done (measured) — never "thanks".
    recentOutcomes: (await decisionOutcomes(ctx.db, ctx.viewer.userId, sqlTime(new Date(ctx.now.getTime() - 7 * 86400_000)))).slice(0, 10),
    // Kept for assistants built against briefing v1 (same rules, older wording).
    guidance:
      "FitPilot's coach is the professional source of truth. While you are the user's active assistant, FitPilot does not send its own pushes: coordination.toDeliver shows the coach messages waiting (context only): deliver coach messages ONLY from get_delivery_preferences.pending, where each item is claimed for you, then call report_delivery with its topic and eventId. Do not repeat reminders listed in coordination (coachMessagesToday/pushSentToday). After you deliver one yourself, call report_delivery so the in-app coach skips it. Pass relevant constraints/events with propose_context (never chat transcripts). Facts come from FitPilot; label estimates as estimates. Weekly check-in: ask only for what checkin.needs lists; send weight/waist with propose_weight (kg and/or waistCm) for in-app approval, then report_delivery topic 'checkin' (or 'weigh_in' for opening measurements). If checkin.done or checkin.skipped, don't ask.",
  };
}
const getBriefing: ReadTool = {
  name: "get_briefing",
  scope: "read:coach",
  method: "GET",
  summary: "CALL FIRST in every conversation. assistant_guidance (versioned rules for assistants) + a ready briefing: today, 7-day nutrition, anomalies, coordination (what was already said, what waits for you).",
  input: z.object({ kind: z.enum(["morning", "evening", "weekly"]).optional() }),
  run: (ctx, i: { kind?: "morning" | "evening" | "weekly" }) => briefing(ctx, i.kind ?? "morning"),
  text: ((d: BriefingData) =>
    [
      `תדריך לעוזרת (גרסה ${d.briefing_version}): ${d.assistant_guidance.rules.join(" ")}`,
      "",
      todayText(d.today),
      `7 ימים: ${d.nutrition7d.loggedDays} ימים מתועדים, ממוצע ${fmt(d.nutrition7d.averages.calories)} קק"ל ו-${fmt(d.nutrition7d.averages.protein)} ג׳ חלבון, ${d.nutrition7d.offTargetDays} ימים מחוץ ליעד.`,
      d.anomalies.length ? `לתשומת לב: ${d.anomalies.join(", ")}` : "",
      `תיאום: המאמן כבר הציג היום ${d.coordination.coachMessagesToday.length} הודעות ושלח ${d.coordination.pushSentToday.length} התראות${d.coordination.pushSentToday.length ? ` (${d.coordination.pushSentToday.map((n) => n.kind).join(", ")})` : ""}. אל תחזרי עליהן.${d.coordination.assistantDeliveredToday.length ? ` כבר מסרת היום: ${d.coordination.assistantDeliveredToday.join(", ")}.` : ""} הצעות ממתינות לאישור: ${d.coordination.proposals.pending}.${d.coordination.toDeliver?.length ? ` הודעות מאמן שממתינות שתמסרי: ${d.coordination.toDeliver.map((m: { title: string; topic: string; decision?: { verdict?: string; why?: string } | null }) => `${m.title} (${m.topic}${m.decision?.verdict ? `, ${m.decision.verdict}` : ""})${m.decision?.why ? ` — למה: ${m.decision.why}` : ""}`).join("; ")}.` : ""}`,
      d.activeContexts.length ? `הקשרים פעילים: ${d.activeContexts.map((c) => `${c.text}${c.until ? ` (עד ${c.until.slice(0, 10)})` : ""}`).join("; ")}.` : "",
      d.checkin?.opening.active ? `מדידות פתיחה (48 השעות הראשונות): חסר ${d.checkin.opening.needs.map((n) => (n === "weight" ? "משקל" : "היקף מותניים")).join(" ו")}.` : "",
      d.checkin?.weekly.open
        ? `בדיקה שבועית פתוחה${d.checkin.weekly.followUpDay ? " (יום המשך)" : " היום"}${d.checkin.weekly.needs.length ? `, חסר: ${d.checkin.weekly.needs.map((n) => (n === "weight" ? "משקל" : "היקף מותניים")).join(" ו")}` : ""}.`
        : d.checkin?.weekly.done
          ? "הבדיקה השבועית כבר הושלמה. אל תשאלי שוב."
          : d.checkin?.weekly.skipped
            ? "הבדיקה השבועית הנוכחית דולגה. אל תשאלי השבוע."
            : "",
      d.week ? [`סיכום שבועי:`, ...d.week.summary].join("\n") : "",
    ].filter(Boolean).join("\n")) as (d: never) => string,
};

const getPhotoShares: ReadTool = {
  name: "get_photo_shares",
  scope: "read:nutrition",
  method: "GET",
  summary:
    "Meal photos the user sent YOU from FitPilot (they consented in the app). For each: download imageUrl with your key (Authorization: Bearer), estimate the WHOLE plate you see, and answer with propose_meal including photoShareId, items with origin photo_estimate and a confidence. FitPilot files it on the photo's day and meal, counts only the portion the user ate (serving/portion below), and always shows it to the user for approval. Images are deleted after your answer or after 48 hours.",
  input: z.object({}),
  async run(ctx) {
    const base = "/api/connect/v1/photos/";
    const rows = await listWaitingForToken(ctx.db, ctx.viewer.userId, ctx.token.id, ctx.now);
    return {
      shares: rows.map((r) => ({
        photoShareId: r.id,
        date: r.local_date,
        mealSlot: r.meal_slot,
        serving: r.serving,
        portionEaten: Math.round(r.portion * 1000) / 1000,
        imageUrl: `${base}${r.id}`,
        expiresAt: r.expires_at,
      })),
    };
  },
  text: ((d: { shares: Array<{ photoShareId: string; date: string; mealSlot: string | null; serving: string; portionEaten: number }> }) =>
    d.shares.length
      ? d.shares.map((x) => `${x.photoShareId}: ${x.date} ${x.mealSlot ?? ""} · ${x.serving === "shared" ? "מנה למרכז השולחן" : "מנה אישית"} · אכל/ה ${x.portionEaten === 1 ? "הכול" : x.portionEaten === 0.5 ? "חצי" : "שליש"}`).join("\n")
      : "אין תמונות שממתינות לך.") as (d: never) => string,
};

const getCoachInbox: ReadTool = {
  name: "get_coach_inbox",
  scope: "read:coach",
  method: "GET",
  summary: "Recent messages from FitPilot's built-in coach.",
  input: z.object({ limit: z.coerce.number().int().min(1).max(30).optional() }),
  async run(ctx, i: { limit?: number }) {
    const msgs = await listMessages(ctx.db, ctx.viewer.userId, i.limit ?? 10);
    return { messages: msgs.filter((m) => m.role === "coach").map((m) => ({ kind: m.kind, body: m.body, at: m.created_at })) };
  },
};

// ── Scheduled PULL delivery: FitPilot decides when; the assistant's scheduler only calls this at the listed times.
const getDeliveryPreferences: ReadTool = {
  name: "get_delivery_preferences",
  scope: "read:coach",
  method: "GET",
  summary:
    "Scheduled pull of coach messages. FitPilot is the source of truth for WHEN to deliver: pullTimes (local, timezone), quiet hours with date exceptions, maxPerPull. Call it at each pull time (re-read every time; never hard-code the times). Every item in pending is CLAIMED for this call (no other run, retry or channel gets it): send each in your own words, and ONLY after the send succeeded call report_delivery with its eventId. Pass a pullId (e.g. the scheduled run id) so a retry of the same run gets the same items. A failed send is not reported; the claim expires after 15 minutes and the item is offered again at a later pull (same day). report_delivery is idempotent — retry it safely. Deliver coach messages ONLY from this tool.",
  input: z.object({ pullId: z.string().trim().min(1).max(64).regex(/^[\w.:-]+$/).optional() }),
  run: async (ctx, input: { pullId?: string } = {}) => {
    const { prefs, tz, quiet } = await readDeliveryPrefs(ctx.db, ctx.viewer.userId);
    const minutes = localMinutes(ctx.now, tz);
    const today = localDate(ctx.now, tz);
    const quietNow = isQuietAt(ctx.now, tz, quiet, prefs);
    const deliverNow = prefs.enabled && !quietNow;
    const c = await coordinationState(ctx.db, ctx.viewer.userId, new Date(ctx.now.getTime() - minutes * 60_000));
    const items = c.toDeliver.map((m) => ({ ...m, expiresAt: `${today}T23:59 (${tz})` }));
    // Atomic claim (0016): only items THIS call wins are returned — two overlapping runs, a retry with a new
    // pullId, or push at the same moment can never get the same item. The same pullId gets the same items back.
    const claimId = `${ctx.token.id}:${input.pullId ?? crypto.randomUUID()}`;
    let claims: "atomic" | "unavailable" = "atomic";
    const pending: Array<(typeof items)[number] & { claimId: string; claimExpiresInMin: number }> = [];
    if (deliverNow) {
      for (const it of items) {
        if (pending.length >= prefs.maxPerPull) break;
        const r = await claimEvent(ctx.db, ctx.viewer.userId, it.eventId, "assistant", claimId, ctx.now);
        if (r === "unavailable") claims = "unavailable"; // database without 0016: previous behaviour
        if (r !== "lost") pending.push({ ...it, claimId, claimExpiresInMin: ASSISTANT_LEASE_MIN });
      }
    }
    return {
      source: "FitPilot (source of truth — do not hard-code these values)",
      mode: "pull",
      enabled: prefs.enabled,
      timezone: tz,
      pullTimes: prefs.pullTimes,
      maxPerPull: prefs.maxPerPull,
      quietHours: quiet,
      quietToday: quietFor(today, quiet, prefs),
      quietExceptions: prefs.quietExceptions,
      nowLocal: `${today}T${localTime(ctx.now, tz)}`,
      quietNow,
      deliverNow,
      nextPull: nextPull(ctx.now, tz, prefs),
      pending,
      pendingTotal: items.length,
      claims,
      deliveredTodayEventIds: c.assistantDeliveredEventIds,
      protocol: [
        "At each pullTimes entry (in timezone), call get_delivery_preferences.",
        "If deliverNow is false (quiet hours, an exception day, or delivery off): send nothing.",
        "Each pending item is claimed for this call only: send it once, in your own words, before its expiresAt. Never send coach messages from get_briefing or from memory.",
        "Retrying the same run? Call again with the same pullId — you get the same claimed items, never new duplicates.",
        "After a SUCCESSFUL send: report_delivery {topic, eventId, channel}. Never report before or without a successful send.",
        "Send failed → do not report; the item is offered again at the next pull while it is still relevant.",
        "report_delivery failed → retry it (idempotent; the same eventId is never delivered twice once reported).",
      ],
    };
  },
  text: ((d: { deliverNow: boolean; pending: Array<{ title: string; eventId: string }>; nextPull: { date: string; time: string }; pullTimes: string[]; timezone: string; quietNow: boolean }) =>
    [
      `מסירה בשעות: ${d.pullTimes.join(", ")} (${d.timezone}). ${d.quietNow ? "עכשיו שעות שקט — לא שולחים." : d.deliverNow ? `ממתינות ${d.pending.length} הודעות.` : "המסירה כבויה."}`,
      ...d.pending.map((m) => `• ${m.title} [${m.eventId}]${(m as { decision?: { verdict?: string; why?: string } | null }).decision?.why ? ` — ${(m as { decision?: { verdict?: string; why?: string } }).decision!.verdict}: ${(m as { decision?: { why?: string } }).decision!.why}` : ""}`),
      `המשיכה הבאה: ${d.nextPull.date} ${d.nextPull.time}.`,
    ].join("\n")) as never,
};

export const READ_TOOLS: ReadTool[] = [
  getProfile,
  getToday,
  getBriefing,
  getPhotoShares,
  getMeals,
  getTargets,
  getNutritionReview,
  suggestMealsTool,
  searchFoodsTool,
  lookupBarcodeTool,
  getWeightTrend,
  getMeasurements,
  getTrainingPlan,
  getWorkoutSession,
  getWorkoutHistory,
  getExerciseHistory,
  getTrainingWeek,
  getHabitsTool,
  getWeeklySummary,
  getCoachInbox,
  getDeliveryPreferences,
];
