// The coach's view of one person, built only from stored data.
// Every number the coach (or the language model) ever mentions comes from
// here — nothing is estimated by the model.
import { suggestWaterGoal, waterGoalToday } from "../hydration";
import { applyDayOverride, getDayOverride } from "@/lib/repo/day-target";
import { getActiveGoal, getActiveNutritionTarget, getOrCreateSettings, listWeightEntries, type Goal, type NutritionTarget } from "../db";
import { getDailyTotals, getDiary, totalsOf, type DayTotals, type Totals } from "../repo/meals";
import { getActivePlan, nextPlanDay, workoutDates, type Plan, type PlanDay } from "../repo/workouts";
import { getHabits, listCommitments, listMemory, type HabitLog, type MemoryItem } from "../repo/coach";
import { addDays, daysBetween, localDate, localMinutes, weekStart, weekdayOf } from "../time";
import { dailyWeights, trendSeries, weeklyRate, type WeighIn } from "./weight";

export interface Snapshot {
  userId: string;
  locale: "he" | "en";
  tz: string;
  name: string | null;
  now: Date;
  today: string;
  minutes: number; // local minutes since midnight
  weekday: number; // 0 = Sunday
  goal: Goal | null;
  target: NutritionTarget | null;
  todayTotals: Totals;
  todayMeals: number;
  lastMealMinutesAgo: number | null;
  days14: DayTotals[]; // per-day totals, last 14 days incl. today
  loggedDays7: number;
  avgProtein7: number | null;
  avgCalories7: number | null;
  weights: WeighIn[];
  trend: { latest: number | null; trend: number | null; kgPerWeek: number | null; lastWeighIn: string | null; daysSinceWeighIn: number | null; baselineOnlyToday?: boolean };
  plan: Plan | null;
  nextDay: PlanDay | null;
  trainingDaysPerWeek: number | null;
  workoutsThisWeek: number;
  workoutToday: boolean;
  lastWorkoutDate: string | null;
  workoutDates: string[]; // last 30 days
  consecutiveTrainingDays: number;
  habitsToday: HabitLog | null;
  waterGoalMl: number;
  settings: Awaited<ReturnType<typeof getOrCreateSettings>> & {
    morning_time?: string;
    evening_time?: string;
    max_daily_notifications?: number;
    water_goal_ml?: number;
  };
  commitments: Awaited<ReturnType<typeof listCommitments>>;
  memory: MemoryItem[];
  profile: {
    age: number | null;
    height_cm: number | null;
    sex: string | null;
    activity_level: string | null;
    dietary_prefs: string | null;
    allergies: string | null;
  };
}

export async function buildSnapshot(
  db: D1Database,
  u: { userId: string; locale: "he" | "en"; tz: string; name?: string | null; profile: Snapshot["profile"] & { training_days_per_week?: number | null } },
  now = new Date()
): Promise<Snapshot> {
  const today = localDate(now, u.tz);
  const minutes = localMinutes(now, u.tz);
  const from14 = addDays(today, -13);
  const wkStart = weekStart(today);

  const [goal, baseTarget, dayOverride, weightRows, todayMeals, days14, plan, wDates, habits, settings, commitments, memory] = await Promise.all([
    getActiveGoal(db, u.userId),
    getActiveNutritionTarget(db, u.userId),
    getDayOverride(db, u.userId, today),
    listWeightEntries(db, u.userId, 90),
    getDiary(db, u.userId, today),
    getDailyTotals(db, u.userId, from14, today),
    getActivePlan(db, u.userId),
    workoutDates(db, u.userId, addDays(today, -30), today),
    getHabits(db, u.userId, today, today),
    getOrCreateSettings(db, u.userId),
    listCommitments(db, u.userId),
    // Only context in effect right now (0015): not before its start, not after its expiry.
    listMemory(db, u.userId, { now, effective: true }),
  ]);

  const nextDay = await nextPlanDay(db, u.userId, plan);

  const last7 = days14.filter((d) => daysBetween(d.date, today) < 7 && d.calories >= 300);
  const weights = dailyWeights(weightRows);
  const series = trendSeries(weights);
  const lastW = series[series.length - 1];
  const rate = weeklyRate(weights, today);

  let lastMealMinutesAgo: number | null = null;
  if (todayMeals.length) {
    const lastAt = new Date(todayMeals[todayMeals.length - 1].logged_at).getTime();
    lastMealMinutesAgo = Math.max(0, Math.round((now.getTime() - lastAt) / 60000));
  }

  // consecutive training days ending today or yesterday
  let streak = 0;
  for (let i = 0; i < 10; i++) {
    const d = addDays(today, -i);
    if (wDates.includes(d)) streak++;
    else if (i > 0) break;
  }

  // A "today only" calorie target (if the user set one) applies to today's plan; the global target is unchanged.
  const target = applyDayOverride(baseTarget, dayOverride);
  const workoutCommit = commitments.find((c) => c.kind === "workouts_per_week")?.target_value ?? null;

  return {
    userId: u.userId,
    locale: u.locale,
    tz: u.tz,
    name: u.name ?? null,
    now,
    today,
    minutes,
    weekday: weekdayOf(today),
    goal,
    target,
    todayTotals: totalsOf(todayMeals),
    todayMeals: todayMeals.length,
    lastMealMinutesAgo,
    days14,
    loggedDays7: last7.length,
    avgProtein7: last7.length ? Math.round(last7.reduce((a, d) => a + d.protein, 0) / last7.length) : null,
    avgCalories7: last7.length ? Math.round(last7.reduce((a, d) => a + d.calories, 0) / last7.length) : null,
    weights,
    trend: {
      latest: lastW ? Math.round(lastW.kg * 10) / 10 : null,
      trend: lastW ? Math.round(lastW.trend * 10) / 10 : null,
      kgPerWeek: rate?.kgPerWeek ?? null,
      lastWeighIn: lastW?.date ?? null,
      daysSinceWeighIn: lastW ? daysBetween(lastW.date, today) : null,
      // Today's only weight is the one typed during onboarding: not a weigh-in the user did.
      baselineOnlyToday: (() => {
        const todays = (weightRows as Array<{ measured_at: string; note: string | null }>).filter((w) => String(w.measured_at).slice(0, 10) === today);
        return todays.length > 0 && todays.every((w) => w.note === "Onboarding baseline");
      })(),
    },
    plan,
    nextDay,
    trainingDaysPerWeek: workoutCommit ?? u.profile.training_days_per_week ?? plan?.days_per_week ?? null,
    workoutsThisWeek: wDates.filter((d) => d >= wkStart).length,
    workoutToday: wDates.includes(today),
    lastWorkoutDate: wDates[wDates.length - 1] ?? null,
    workoutDates: wDates,
    consecutiveTrainingDays: streak,
    habitsToday: habits[0] ?? null,
    // Personal, careful hydration goal (lib/hydration.ts): the user's own goal wins; otherwise a weight/activity
    // suggestion, none at all under a reported medical limit; +500 ml on a workout day.
    waterGoalMl: waterGoalToday(
      (settings as Snapshot["settings"]).water_goal_ml ?? 2500,
      (settings as { water_goal_custom?: number }).water_goal_custom === 1,
      suggestWaterGoal({ weightKg: lastW?.kg ?? null, activityLevel: u.profile.activity_level, healthNotes: [u.profile.allergies, u.profile.dietary_prefs].filter(Boolean).join(" ") || null }),
      wDates.includes(today)
    ),
    settings: settings as Snapshot["settings"],
    commitments,
    memory,
    profile: u.profile,
  };
}

/** Compact, model-readable fact sheet (used by chat and narratives). */
export function factSheet(s: Snapshot): string {
  const t = s.target;
  const lines = [
    `Today (${s.today}, local time ${String(Math.floor(s.minutes / 60)).padStart(2, "0")}:${String(s.minutes % 60).padStart(2, "0")})`,
    t
      ? `- Calories: ${s.todayTotals.calories} eaten of ${t.calories_kcal} target (${t.calories_kcal - s.todayTotals.calories} left)`
      : "- No nutrition target set",
    t ? `- Protein: ${s.todayTotals.protein} g of ${t.protein_g} g (${Math.max(0, t.protein_g - s.todayTotals.protein)} g left)` : "",
    t ? `- Carbs ${s.todayTotals.carbs}/${t.carbs_g} g, fat ${s.todayTotals.fat}/${t.fat_g} g` : "",
    `- Meals logged today: ${s.todayMeals}`,
    `Last 7 days: logged on ${s.loggedDays7} days; avg ${s.avgCalories7 ?? "n/a"} kcal and ${s.avgProtein7 ?? "n/a"} g protein on logged days`,
    `Goal: ${s.goal?.goal_type ?? "not set"}${s.goal?.target_value ? `, target weight ${s.goal.target_value} kg` : ""}`,
    `Weight: latest ${s.trend.latest ?? "n/a"} kg, smoothed trend ${s.trend.trend ?? "n/a"} kg, rate ${s.trend.kgPerWeek ?? "not enough data"} kg/week, last weigh-in ${s.trend.lastWeighIn ?? "never"}`,
    `Training: ${s.workoutsThisWeek} workouts this week${s.trainingDaysPerWeek ? ` (plan: ${s.trainingDaysPerWeek}/week)` : ""}; trained today: ${s.workoutToday ? "yes" : "no"}; next planned: ${s.nextDay?.name ?? "no active plan"}; last workout ${s.lastWorkoutDate ?? "none in 30 days"}`,
    s.habitsToday?.water_ml != null ? `Water today: ${s.habitsToday.water_ml} ml of ${s.waterGoalMl} ml` : "",
    s.habitsToday?.sleep_hours != null ? `Sleep last night: ${s.habitsToday.sleep_hours} h` : "",
    s.profile.dietary_prefs ? `Dietary preferences: ${s.profile.dietary_prefs}` : "",
    s.profile.allergies ? `Allergies / avoid: ${s.profile.allergies}` : "",
    ...memoryLines(s.memory),
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * Memory for the fact sheet. Context the assistant saved under the domain policy is
 * listed apart and labelled: it came from the assistant, the user did not confirm it,
 * and it is not a measurement.
 */
function memoryLines(memory: MemoryItem[]): string[] {
  const own = memory.filter((m) => m.approval !== "auto_policy").slice(0, 12);
  const auto = memory.filter((m) => m.approval === "auto_policy").slice(0, 8);
  const until = (m: MemoryItem) => (m.expires_at ? `, until ${m.expires_at.slice(0, 10)}` : "");
  const doms = (m: MemoryItem) => {
    try {
      const d = m.domains ? (JSON.parse(m.domains) as string[]) : [];
      return d.length ? ` [${d.join(", ")}]` : "";
    } catch {
      return "";
    }
  };
  return [
    own.length ? `Things the user asked me to remember:\n${own.map((m) => `  • ${m.content}`).join("\n")}` : "",
    auto.length
      ? `Context reported by the user's assistant (not confirmed by the user, not a measurement):\n${auto.map((m) => `  • ${m.content}${doms(m)}${until(m)}`).join("\n")}`
      : "",
  ];
}
