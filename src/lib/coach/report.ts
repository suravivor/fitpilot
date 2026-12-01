// Weekly / monthly progress report: conclusions from real data only.
import type { DayTotals } from "../repo/meals";
import type { NutritionTarget } from "../db";
import { addDays } from "../time";
import { weeklyRate, type WeighIn } from "./weight";

export interface Report {
  period: "week" | "month";
  from: string;
  to: string;
  loggedDays: number;
  days: number;
  avgCalories: number | null;
  avgProtein: number | null;
  proteinHitDays: number;
  calorieAdherence: number | null; // avg intake / target
  weightChange: number | null;
  rate: number | null;
  workouts: number;
  conclusions: string[];
}

export function buildReport(
  period: "week" | "month",
  today: string,
  daily: DayTotals[],
  target: NutritionTarget | null,
  weights: WeighIn[],
  workoutDates: string[],
  plannedPerWeek: number | null,
  goal: string | null,
  lang: "he" | "en"
): Report {
  const L = (he: string, en: string) => (lang === "he" ? he : en);
  const days = period === "week" ? 7 : 30;
  const from = addDays(today, -(days - 1));
  const inRange = daily.filter((d) => d.date >= from && d.date <= today && d.calories >= 300);
  const avgCalories = inRange.length ? Math.round(inRange.reduce((a, d) => a + d.calories, 0) / inRange.length) : null;
  const avgProtein = inRange.length ? Math.round(inRange.reduce((a, d) => a + d.protein, 0) / inRange.length) : null;
  const proteinHitDays = target ? inRange.filter((d) => d.protein >= target.protein_g * 0.9).length : 0;
  const w = weights.filter((p) => p.date >= from && p.date <= today);
  const weightChange = w.length >= 2 ? Math.round((w[w.length - 1].kg - w[0].kg) * 10) / 10 : null;
  const rate = weeklyRate(weights, today, Math.max(14, days))?.kgPerWeek ?? null;
  const workouts = workoutDates.filter((d) => d >= from && d <= today).length;

  const c: string[] = [];
  if (inRange.length === 0) c.push(L("אין מספיק תיעוד תזונה בתקופה הזו כדי להסיק מסקנות.", "Not enough food logging in this period to draw conclusions."));
  else {
    c.push(L(`תיעדת ${inRange.length} מתוך ${days} ימים.${inRange.length < days * 0.6 ? " ככל שהתיעוד מלא יותר, ההמלצות מדויקות יותר." : ""}`, `You logged ${inRange.length} of ${days} days.${inRange.length < days * 0.6 ? " Fuller logging means sharper advice." : ""}`));
    if (target && avgCalories) {
      const pct = Math.round((avgCalories / target.calories_kcal) * 100);
      c.push(L(`ממוצע קלורי: ${avgCalories} (${pct}% מהיעד).`, `Average intake: ${avgCalories} kcal (${pct}% of target).`));
    }
    if (target && avgProtein != null)
      c.push(L(`חלבון: ממוצע ${avgProtein} גרם; עמדת ביעד ב-${proteinHitDays} ימים.`, `Protein: avg ${avgProtein} g; on target ${proteinHitDays} days.`));
  }
  if (rate != null) {
    const dir = goal === "weight_loss" || goal === "recomposition" ? -1 : goal === "muscle_gain" ? 1 : 0;
    const good = dir === 0 ? Math.abs(rate) < 0.2 : Math.sign(rate) === dir;
    c.push(
      L(
        `מגמת המשקל: ${rate > 0 ? "+" : ""}${rate} ק"ג לשבוע — ${good ? "בכיוון של המטרה" : "לא בכיוון המטרה כרגע; בבדיקה השבועית נבחן אם כדאי להתאים"}.`,
        `Weight trend: ${rate > 0 ? "+" : ""}${rate} kg/week — ${good ? "in line with your goal" : "not toward your goal yet; the weekly check-in will look at adjusting"}.`
      )
    );
  } else c.push(L("כדי לראות מגמת משקל צריך לפחות 4 שקילות לאורך שבוע.", "A weight trend needs at least 4 weigh-ins across a week."));
  if (plannedPerWeek) {
    const expected = Math.round((plannedPerWeek * days) / 7);
    c.push(L(`אימונים: ${workouts} מתוך כ-${expected} מתוכננים.`, `Workouts: ${workouts} of about ${expected} planned.`));
  } else if (workouts) c.push(L(`${workouts} אימונים בתקופה.`, `${workouts} workouts in this period.`));

  return {
    period,
    from,
    to: today,
    loggedDays: inRange.length,
    days,
    avgCalories,
    avgProtein,
    proteinHitDays,
    calorieAdherence: target && avgCalories ? Math.round((avgCalories / target.calories_kcal) * 100) / 100 : null,
    weightChange,
    rate,
    workouts,
    conclusions: c,
  };
}
