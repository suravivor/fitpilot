// Weekly adaptive check-in.
//
// Estimates real energy expenditure from what the user actually ate and
// how their weight TREND actually moved (energy balance: ~7,700 kcal per
// kg), blended with the Mifflin-St Jeor estimate according to data
// quality. It only proposes a change when the data is good enough and the
// change is meaningful, never below a safety floor, at most ±250 kcal per
// week — and nothing is applied without the user's approval.
import type { Snapshot } from "./snapshot";
import { weeklyRate } from "./weight";
import { addDays, daysBetween } from "../time";
import { ACTIVITY_FACTORS, mifflinBmr } from "../nutrition";
import { PHASE_LABEL, phaseRate, type PhaseInfo } from "./phases";

export interface CheckinAnalysis {
  from: string;
  to: string;
  loggedDays: number;
  avgCalories: number | null;
  avgProtein: number | null;
  proteinAdherence: number | null; // 0..1+
  workouts: number;
  trendChangeKg: number | null;
  rateKgPerWeek: number | null;
  quality: "good" | "partial" | "insufficient";
  qualityNotes: string[];
  expenditure: { estimate: number | null; formula: number | null; method: "data" | "blend" | "formula" | "none" };
  /** An honest band around the estimate: narrower with more real data (formula ±10%, partial ±8%, good data ±5%). */
  expenditureRange: { low: number; high: number } | null;
  phase: PhaseInfo | null;
  /** The limits the engine works within, and which of them shaped this week's proposal. */
  bounds: { floor: number | null; maxWeeklyChangeKcal: number; maxLossPctPerWeek: number; applied: Array<"floor" | "max_weekly_change" | "max_loss_rate"> };
  targetRateKgPerWeek: number;
  pace: "on_track" | "too_fast" | "too_slow" | "unknown";
  current: { calories: number; protein: number; carbs: number; fat: number } | null;
  proposal: { calories: number; protein: number; carbs: number; fat: number } | null;
  reason: string;
  expected: string | null;
  summary: string[];
}

const KCAL_PER_KG = 7700;
const MAX_WEEKLY_CHANGE = 250;

export function targetRateFor(goal: string | null | undefined, weightKg: number | null): number {
  const w = weightKg ?? 75;
  switch (goal) {
    case "weight_loss":
      return -Math.min(1.0, Math.max(0.25, Math.round(w * 0.005 * 100) / 100));
    case "muscle_gain":
      return Math.round(w * 0.0025 * 100) / 100;
    case "recomposition":
      return -Math.round(w * 0.0025 * 100) / 100;
    default:
      return 0;
  }
}

export function safetyFloor(sex: string | null, bmr: number | null): number {
  const base = sex === "male" ? 1500 : sex === "female" ? 1200 : 1350;
  return Math.max(base, bmr ? Math.round(bmr) : 0);
}

function macrosFor(calories: number, proteinG: number, weightKg: number | null) {
  const fat = Math.max(Math.round((weightKg ?? 70) * 0.6), Math.round((calories * 0.25) / 9));
  const carbs = Math.max(0, Math.round((calories - proteinG * 4 - fat * 9) / 4));
  return { calories, protein: proteinG, carbs, fat };
}

export const MAX_LOSS_PCT_PER_WEEK = 1;

export function analyzeWeek(s: Snapshot, phase: PhaseInfo | null = null): CheckinAnalysis {
  const L = (he: string, en: string) => (s.locale === "he" ? he : en);
  const to = s.today;
  const from = addDays(to, -6);
  const from14 = addDays(to, -13);

  const week = s.days14.filter((d) => d.date >= from && d.calories >= 300);
  // A "plausible full day" for expenditure maths: enough food logged that it's unlikely to be a partial log.
  const full14 = s.days14.filter((d) => d.date >= from14 && d.date < to && d.calories >= 900);
  const avgCalories = week.length ? Math.round(week.reduce((a, d) => a + d.calories, 0) / week.length) : null;
  const avgProtein = week.length ? Math.round(week.reduce((a, d) => a + d.protein, 0) / week.length) : null;
  const t = s.target;

  const rate = weeklyRate(s.weights, to, 21);
  const weekWeights = s.weights.filter((w) => w.date >= from);
  const trendChange =
    weekWeights.length >= 2 ? Math.round((weekWeights[weekWeights.length - 1].kg - weekWeights[0].kg) * 10) / 10 : null;

  const notes: string[] = [];
  if (full14.length < 10) notes.push(L(`רק ${full14.length} ימים עם תיעוד מלא בשבועיים האחרונים (צריך לפחות 10).`, `Only ${full14.length} fully logged days in the last two weeks (need 10).`));
  if (!rate) notes.push(L("אין מספיק שקילות לחישוב מגמה (צריך לפחות 4 שקילות לאורך שבוע ומעלה).", "Not enough weigh-ins for a trend (need 4+ across a week or more)."));
  const quality: CheckinAnalysis["quality"] = full14.length >= 10 && rate ? "good" : full14.length >= 5 || rate ? "partial" : "insufficient";

  // Formula expenditure (Mifflin-St Jeor × activity).
  const weightNow = s.trend.trend ?? s.trend.latest;
  let formula: number | null = null;
  let bmr: number | null = null;
  if (weightNow && s.profile.height_cm && s.profile.age) {
    bmr = mifflinBmr(weightNow, s.profile.height_cm, s.profile.age, (s.profile.sex as "male" | "female" | "other") ?? "other");
    formula = Math.round(bmr * (ACTIVITY_FACTORS[s.profile.activity_level ?? "light"] ?? 1.4));
  }

  // Data-driven expenditure: intake − energy stored/lost.
  let dataEst: number | null = null;
  if (full14.length >= 7 && rate) {
    const avg14 = full14.reduce((a, d) => a + d.calories, 0) / full14.length;
    dataEst = Math.round(avg14 - (rate.kgPerWeek * KCAL_PER_KG) / 7);
    if (dataEst < 1000 || dataEst > 6000) dataEst = null; // implausible → logging gaps; ignore
  }
  let estimate: number | null = null;
  let method: CheckinAnalysis["expenditure"]["method"] = "none";
  if (dataEst && formula) {
    const w = quality === "good" ? 0.75 : 0.4;
    estimate = Math.round((dataEst * w + formula * (1 - w)) / 10) * 10;
    method = "blend";
  } else if (dataEst) {
    estimate = Math.round(dataEst / 10) * 10;
    method = "data";
  } else if (formula) {
    estimate = Math.round(formula / 10) * 10;
    method = "formula";
  }

  // The phase the user chose (or the one that follows their goal) decides the pace; loss never faster than 1%/week.
  const maxLoss = -Math.round((weightNow ?? 75) * (MAX_LOSS_PCT_PER_WEEK / 100) * 100) / 100;
  const targetRate = Math.max(maxLoss, phase ? phaseRate(phase.phase, weightNow) : targetRateFor(s.goal?.goal_type, weightNow));
  const band = method === "formula" ? 0.1 : quality === "good" ? 0.05 : 0.08;
  const expenditureRange = estimate != null ? { low: Math.round((estimate * (1 - band)) / 10) * 10, high: Math.round((estimate * (1 + band)) / 10) * 10 } : null;
  const applied: CheckinAnalysis["bounds"]["applied"] = [];
  const floorNow = safetyFloor(s.profile.sex, bmr);
  let pace: CheckinAnalysis["pace"] = "unknown";
  if (rate) {
    const tol = Math.max(0.15, Math.abs(targetRate) * 0.4);
    if (Math.abs(rate.kgPerWeek - targetRate) <= tol) pace = "on_track";
    else if (targetRate < 0) pace = rate.kgPerWeek < targetRate ? "too_fast" : "too_slow";
    else if (targetRate > 0) pace = rate.kgPerWeek > targetRate ? "too_fast" : "too_slow";
    else pace = Math.abs(rate.kgPerWeek) <= tol ? "on_track" : rate.kgPerWeek < 0 ? "too_fast" : "too_slow";
  }

  const current = t ? { calories: t.calories_kcal, protein: t.protein_g, carbs: t.carbs_g, fat: t.fat_g } : null;
  let proposal: CheckinAnalysis["proposal"] = null;
  let reason = "";
  let expected: string | null = null;

  if (!current) {
    reason = L("עוד אין יעד תזונה פעיל, אז אין מה לעדכן.", "There's no active nutrition target yet.");
  } else if (quality !== "good" || estimate == null) {
    reason = L(
      "כדי להמליץ על שינוי צריך נתונים מלאים יותר. בינתיים היעדים נשארים כפי שהם — זה בסדר גמור.",
      "I need fuller data before suggesting a change. Targets stay as they are for now — that's completely fine."
    );
  } else if (pace === "on_track") {
    reason = L("הקצב מתאים למטרה. אין סיבה לשנות משהו שעובד.", "Your pace matches your goal. No reason to change what works.");
  } else {
    const ideal = Math.round((estimate + (targetRate * KCAL_PER_KG) / 7) / 10) * 10;
    const floor = floorNow;
    let next = Math.max(current.calories - MAX_WEEKLY_CHANGE, Math.min(current.calories + MAX_WEEKLY_CHANGE, ideal));
    if (next !== ideal) applied.push("max_weekly_change");
    if (next < floor) applied.push("floor");
    next = Math.max(floor, next);
    // Never plan a loss faster than 1% of body weight a week.
    const minForRate = Math.ceil((estimate + (maxLoss * KCAL_PER_KG) / 7) / 10) * 10;
    if (next < minForRate) {
      next = minForRate;
      applied.push("max_loss_rate");
    }
    if (Math.abs(next - current.calories) >= 100) {
      proposal = macrosFor(next, current.protein, weightNow);
      const dir = next < current.calories;
      reason = L(
        `לפי ${full14.length} ימי תיעוד ו-${rate!.points} שקילות, ההוצאה הקלורית שלך מוערכת בכ-${estimate} קלוריות ביום, והמשקל זז בקצב של ${rate!.kgPerWeek > 0 ? "+" : ""}${rate!.kgPerWeek} ק"ג לשבוע (היעד: ${targetRate > 0 ? "+" : ""}${targetRate}). ${dir ? "הורדה" : "העלאה"} מתונה של ${Math.abs(next - current.calories)} קלוריות תקרב את הקצב ליעד.`,
        `From ${full14.length} logged days and ${rate!.points} weigh-ins, your expenditure is about ${estimate} kcal/day and weight is moving ${rate!.kgPerWeek > 0 ? "+" : ""}${rate!.kgPerWeek} kg/week (goal ${targetRate > 0 ? "+" : ""}${targetRate}). A moderate ${dir ? "decrease" : "increase"} of ${Math.abs(next - current.calories)} kcal brings the pace closer to the goal.`
      );
      if (next === floor && ideal < floor)
        reason += L(" לא אמליץ על פחות מזה — זה הגבול הבטיחותי שלך.", " I won't suggest less than this — it's your safety floor.");
      if (applied.includes("max_weekly_change"))
        reason += L(` השינוי מוגבל ל-${MAX_WEEKLY_CHANGE} קלוריות בשבוע, כדי שיהיה קל להתרגל.`, ` Changes are capped at ${MAX_WEEKLY_CHANGE} kcal a week.`);
      if (applied.includes("max_loss_rate"))
        reason += L(" לא אתכנן ירידה מהירה מ-1% ממשקל הגוף בשבוע.", " I won't plan a loss faster than 1% of body weight a week.");
      const newRate = Math.round(((next - estimate) * 7) / KCAL_PER_KG * 100) / 100;
      expected = L(
        `צפי: כ-${newRate > 0 ? "+" : ""}${newRate} ק"ג לשבוע במגמה, אם התיעוד יישאר דומה. נבדוק שוב בעוד שבוע.`,
        `Expected: about ${newRate > 0 ? "+" : ""}${newRate} kg/week on the trend if logging stays similar. We'll re-check next week.`
      );
    } else {
      reason = L("הפער קטן מדי כדי להצדיק שינוי. נמשיך לעקוב.", "The gap is too small to justify a change. We'll keep watching.");
    }
  }

  const summary: string[] = [];
  summary.push(L(`תיעדת ${week.length} מתוך 7 ימים${avgCalories ? `, בממוצע ${avgCalories} קלוריות` : ""}${avgProtein ? ` ו-${avgProtein} גרם חלבון` : ""}.`, `You logged ${week.length} of 7 days${avgCalories ? `, averaging ${avgCalories} kcal` : ""}${avgProtein ? ` and ${avgProtein} g protein` : ""}.`));
  summary.push(L(`${s.workoutsThisWeek} אימונים השבוע${s.trainingDaysPerWeek ? ` מתוך ${s.trainingDaysPerWeek} מתוכננים` : ""}.`, `${s.workoutsThisWeek} workouts this week${s.trainingDaysPerWeek ? ` of ${s.trainingDaysPerWeek} planned` : ""}.`));
  if (rate) summary.push(L(`מגמת המשקל: ${rate.kgPerWeek > 0 ? "+" : ""}${rate.kgPerWeek} ק"ג לשבוע.`, `Weight trend: ${rate.kgPerWeek > 0 ? "+" : ""}${rate.kgPerWeek} kg/week.`));
  if (phase) summary.push(L(`שלב: ${PHASE_LABEL[phase.phase].he}${phase.endsAt ? ` (עד ${phase.endsAt})` : ""} — קצב יעד ${targetRate > 0 ? "+" : ""}${targetRate} ק"ג לשבוע.`, `Phase: ${PHASE_LABEL[phase.phase].en} — target ${targetRate > 0 ? "+" : ""}${targetRate} kg/week.`));
  if (expenditureRange) summary.push(L(`הוצאה קלורית משוערת: ${expenditureRange.low}–${expenditureRange.high} קלוריות ביום (${method === "formula" ? "לפי נוסחה בלבד" : method === "data" ? "לפי הנתונים שלך" : "שילוב של הנתונים שלך ונוסחה"}).`, `Estimated expenditure: ${expenditureRange.low}–${expenditureRange.high} kcal/day.`));

  return {
    from,
    to,
    loggedDays: week.length,
    avgCalories,
    avgProtein,
    proteinAdherence: avgProtein != null && t ? Math.round((avgProtein / t.protein_g) * 100) / 100 : null,
    workouts: s.workoutsThisWeek,
    trendChangeKg: trendChange,
    rateKgPerWeek: rate?.kgPerWeek ?? null,
    quality,
    qualityNotes: notes,
    expenditure: { estimate, formula, method },
    expenditureRange,
    phase,
    bounds: { floor: current ? floorNow : null, maxWeeklyChangeKcal: MAX_WEEKLY_CHANGE, maxLossPctPerWeek: MAX_LOSS_PCT_PER_WEEK, applied },
    targetRateKgPerWeek: targetRate,
    pace,
    current,
    proposal,
    reason,
    expected,
    summary,
  };
}

export function daysOfData(s: Snapshot) {
  return s.days14.filter((d) => daysBetween(d.date, s.today) < 14).length;
}
