import { NextResponse } from "next/server";
import { getAi, getDb } from "@/lib/cf";
import { getViewer } from "@/lib/viewer";
import { addDays, todayLocal } from "@/lib/time";
import {
  computeWeightTrend,
  getActiveGoal,
  getActiveNutritionTarget,
  getLatestCheckIn,
  listWeightEntries,
  listRecentWorkouts,
  getMealsForDate,
  saveInsight,
  sumMealTotals,
} from "@/lib/db";
import { generateWeeklyReview } from "@/lib/coach";
import type { Locale } from "@/i18n";

export const runtime = "edge";

export async function GET() {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const userId = viewer.userId;
  const locale: Locale = viewer.locale;
  const db = getDb();
  const ai = getAi();

  const [goal, target, weightEntries, checkIn, workouts] = await Promise.all([
    getActiveGoal(db, userId),
    getActiveNutritionTarget(db, userId),
    listWeightEntries(db, userId),
    getLatestCheckIn(db, userId),
    listRecentWorkouts(db, userId, 14),
  ]);

  const weightTrend = computeWeightTrend(weightEntries);

  // Average protein adherence over the last 7 days.
  let proteinRatios: number[] = [];
  if (target) {
    const today = todayLocal(viewer.tz);
    for (let i = 0; i < 7; i++) {
      const dateStr = addDays(today, -i);
      const meals = await getMealsForDate(db, userId, dateStr);
      if (meals.length === 0) continue;
      const totals = sumMealTotals(meals);
      proteinRatios.push(totals.protein / target.protein_g);
    }
  }
  const avgProteinPct =
    proteinRatios.length > 0 ? proteinRatios.reduce((a, b) => a + b, 0) / proteinRatios.length : null;

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 7);
  const workoutsCompleted = workouts.filter((w) => w.status === "COMPLETED" && new Date(w.started_at) >= sevenDaysAgo).length;

  const review = await generateWeeklyReview(ai, {
    locale,
    goalType: goal?.goal_type ?? null,
    weightTrend,
    workoutsCompleted,
    workoutsPlanned: null,
    avgProteinPct,
    checkIn: checkIn
      ? {
          energyLevel: checkIn.energy_level,
          sleepQuality: checkIn.sleep_quality,
          stressLevel: checkIn.stress_level,
          hungerLevel: checkIn.hunger_level,
          freeTextFeedback: checkIn.free_text_feedback,
        }
      : null,
  });

  const saved = await saveInsight(db, userId, {
    insight_type: "weekly_review",
    title: review.title,
    body: review.body,
    data_used: { weightTrend, workoutsCompleted, avgProteinPct, checkIn },
    confidence: "MEDIUM",
    requires_approval: false,
  });

  return NextResponse.json({ insight: saved });
}
