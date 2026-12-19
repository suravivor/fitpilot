// Active Coach — the interventions that make the coach take the first step, plus the two
// rules that keep it from nagging: who is the channel, and how often this user wants to hear from it.
// Pure functions of the Snapshot; delivery stays in engine.ts (the one message pipeline:
// coach inbox → Push or the assistant via get_briefing/report_delivery). Nothing here changes
// targets or plans: anything like that is offered as a question, and the user decides in the app.
import type { Snapshot } from "./snapshot";
import type { CoachEvent } from "./rules";
import { addDays, weekStart } from "../time";

const L = (s: Snapshot, he: string, en: string) => (s.locale === "he" ? he : en);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Weight has not moved for 3+ weeks although the goal is to lose (or gain). Needs ≥4 weigh-ins over ≥21 days. */
export function plateau(weights: Array<{ date: string; kg: number }>, today: string, goal: string | null): { weeks: number; avgKg: number } | null {
  if (goal !== "weight_loss" && goal !== "muscle_gain") return null;
  const from = addDays(today, -28);
  const w = weights.filter((x) => x.date >= from && x.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  if (w.length < 4 || daysBetween(w[0].date, w[w.length - 1].date) < 21) return null;
  const firstWeek = w.filter((x) => daysBetween(w[0].date, x.date) <= 7);
  const lastWeek = w.filter((x) => daysBetween(x.date, w[w.length - 1].date) <= 7);
  const avg = (a: typeof w) => a.reduce((t, x) => t + x.kg, 0) / a.length;
  const change = avg(lastWeek) - avg(firstWeek);
  const wanted = goal === "muscle_gain" ? change > 0.3 : change < -0.3;
  if (wanted) return null;
  return { weeks: Math.floor(daysBetween(w[0].date, w[w.length - 1].date) / 7), avgKg: Math.round(avg(lastWeek) * 10) / 10 };
}

/** Days since the last day that had any food logged (null = never in the last 14 days). */
export function daysSinceLastLog(s: Pick<Snapshot, "days14" | "today">): number | null {
  const logged = s.days14.filter((d) => (d.calories ?? 0) > 0).map((d) => d.date).sort();
  return logged.length ? daysBetween(logged[logged.length - 1], s.today) : null;
}

/** The plan's rhythm has clearly passed without a workout (2+ days beyond it, up to 10 days). */
export function missedWorkout(s: Pick<Snapshot, "trainingDaysPerWeek" | "workoutToday" | "lastWorkoutDate" | "today">): boolean {
  const planned = s.trainingDaysPerWeek;
  if (!planned || planned < 2 || s.workoutToday || !s.lastWorkoutDate) return false;
  const since = daysBetween(s.lastWorkoutDate, s.today);
  return since >= Math.max(1, Math.round(7 / planned)) + 2 && since <= 10;
}

export function activeInterventions(s: Snapshot): CoachEvent[] {
  const out: CoachEvent[] = [];
  const t = s.target;
  const wk = weekStart(s.today);

  // 1. Calories running out before the day is over — adjust the rest of the day, no judgement.
  if (t && s.todayMeals > 0 && s.minutes >= 14 * 60 && s.minutes < 19 * 60 + 30) {
    const left = Math.round(t.calories_kcal - s.todayTotals.calories);
    const pLeft = Math.round(t.protein_g - s.todayTotals.protein);
    if (left <= t.calories_kcal * 0.12) {
      const over = left < 0;
      out.push({
        kind: "nudge",
        category: "nutrition",
        priority: 3,
        dedupeKey: `calories:${s.today}`,
        title: over ? L(s, "קצת מעל היעד היום — זה בסדר", "A bit over today — that's fine") : L(s, `נשארו כ-${left} קלוריות להיום`, `About ${left} kcal left today`),
        body: over
          ? L(s, "יום אחד לא משנה את המגמה. להמשך היום עדיף משהו קל וחלבוני, ומחר ממשיכים כרגיל — בלי לקצץ כפיצוי.", "One day doesn't change the trend. Keep the rest of today light and protein-based, and carry on as usual tomorrow — no compensating.")
          : pLeft >= 20
          ? L(s, `כדי לסגור את היום טוב: ארוחת ערב קלה שמבוססת על חלבון (חסרים עוד ${pLeft} גרם) — למשל קוטג', יוגורט חלבון או חזה עוף עם ירקות.`, `To close the day well: a light, protein-based dinner (${pLeft} g still to go) — e.g. cottage cheese, protein yogurt, or chicken with vegetables.`)
          : L(s, "החלבון כבר כמעט סגור. להמשך היום עדיפים ירקות ושתייה, ואם יש רעב — משהו קטן וחלבוני.", "Protein is nearly done. Vegetables and drinks for the rest of the day; if hungry, something small with protein."),
        url: "/nutrition",
        data: { caloriesLeft: left, proteinLeft: pLeft },
      });
    }
  }

  // 2. A planned workout was missed (the gap passed the plan's rhythm) — a short question and a lighter alternative.
  const planned = s.trainingDaysPerWeek;
  if (missedWorkout(s) && s.minutes >= 9 * 60 && s.minutes < 12 * 60) {
    const since = daysBetween(s.lastWorkoutDate!, s.today);
    {
      out.push({
        kind: "nudge",
        category: "workout",
        priority: 3,
        dedupeKey: `missed:${s.lastWorkoutDate}`,
        title: L(s, `${since} ימים בלי אימון`, `${since} days without a workout`),
        body: L(
          s,
          "הכול בסדר? אם הזמן או האנרגיה חסרים, גם 20 דקות של התרגילים העיקריים שומרות על הרצף. אם משהו בתוכנית לא מתאים, ספר לי ונבנה חלופה — שום דבר לא ישתנה בלי אישור שלך.",
          "All good? If time or energy is short, 20 minutes of the main lifts keeps the streak going. If something in the plan doesn't fit, tell me and we'll find an alternative — nothing changes without your OK."
        ),
        url: s.nextDay ? `/workout/session?day=${s.nextDay.id}` : "/workout",
        data: { daysSince: since },
      });
    }
  }

  // 3. Gone quiet: someone who used to log hasn't logged for 2–6 days — a gentle check, at most every 3 days.
  const quietDays = daysSinceLastLog(s);
  if (quietDays != null && quietDays >= 2 && quietDays <= 6 && s.todayMeals === 0 && s.minutes >= 11 * 60 && s.minutes < 14 * 60) {
    const bucket = Math.floor(Date.parse(s.today) / (3 * 86_400_000));
    out.push({
      kind: "nudge",
      category: "general",
      priority: 2,
      dedupeKey: `quiet:${bucket}`,
      title: L(s, "רק בודק מה שלומך", "Just checking in"),
      body: L(s, "לא ראיתי רישומים בימים האחרונים. אין צורך להשלים אחורה — אפשר פשוט להתחיל מהארוחה הבאה. אם יש משהו שמקשה, ספר לי.", "No logs for a few days. No need to catch up — just start with your next meal. If something's making it hard, tell me."),
      url: "/log",
      data: { daysSinceLastLog: quietDays },
    });
  }

  // 4. Progress worth saying out loud — based on numbers, once a week, early in the week.
  if (s.weekday <= 2 && s.minutes >= 9 * 60 && s.minutes < 13 * 60) {
    const wins: string[] = [];
    const g = s.goal?.goal_type ?? null;
    const k = s.trend.kgPerWeek;
    if (k != null && g === "weight_loss" && k <= -0.2 && k >= -1.2) wins.push(L(s, `המגמה יורדת בקצב בריא של ${Math.abs(k).toFixed(1)} ק"ג בשבוע`, `your trend is dropping at a healthy ${Math.abs(k).toFixed(1)} kg/week`));
    if (k != null && g === "muscle_gain" && k >= 0.1 && k <= 0.5) wins.push(L(s, `המגמה עולה בקצב מבוקר של ${k.toFixed(1)} ק"ג בשבוע`, `your trend is rising at a controlled ${k.toFixed(1)} kg/week`));
    if (t && s.avgProtein7 != null && s.avgProtein7 >= t.protein_g * 0.9 && s.loggedDays7 >= 5) wins.push(L(s, `ממוצע החלבון השבוע ${Math.round(s.avgProtein7)} גרם — כמעט על היעד`, `your protein averaged ${Math.round(s.avgProtein7)} g this week — right on target`));
    const lastWeekWorkouts = s.workoutDates.filter((d) => d >= addDays(wk, -7) && d < wk).length;
    if (planned && lastWeekWorkouts >= planned) wins.push(L(s, `השלמת את כל ${planned} האימונים בשבוע שעבר`, `you completed all ${planned} workouts last week`));
    if (wins.length) {
      out.push({
        kind: "nudge",
        category: "general",
        priority: 1,
        dedupeKey: `progress:${wk}`,
        title: L(s, "שווה לעצור על זה רגע", "Worth a moment"),
        body: L(s, `${wins.join("; ")}. זה בדיוק מה שמזיז את התוצאות — ממשיכים ככה.`, `${wins.join("; ")}. That's exactly what moves results — keep going.`),
        url: "/progress",
        data: { wins: wins.length },
      });
    }
  }

  // 5. Stuck: the weight hasn't moved for 3+ weeks — one considered change, offered, never applied by itself.
  const p = plateau(s.weights.map((w) => ({ date: w.date, kg: w.kg })), s.today, s.goal?.goal_type ?? null);
  if (p && s.loggedDays7 >= 4 && s.weekday === 1 && s.minutes >= 9 * 60 && s.minutes < 13 * 60) {
    out.push({
      kind: "nudge",
      category: "general",
      priority: 2,
      dedupeKey: `plateau:${wk}`,
      title: L(s, `המשקל יציב כבר ${p.weeks} שבועות`, `Weight steady for ${p.weeks} weeks`),
      body: L(
        s,
        "זה קורה לכולם, וזה לא אומר שמשהו נכשל. שינוי אחד קטן מספיק: לבדוק כמויות בארוחה אחת ביום במשך שבוע, או להוסיף 2,000 צעדים ביום. אם תרצה, אציע יעד קלורי מעודכן — הוא ייכנס לתוקף רק אחרי אישור שלך.",
        "It happens to everyone and doesn't mean anything failed. One small change is enough: weigh one meal a day for a week, or add 2,000 steps a day. If you want, I'll suggest an updated calorie target — it only applies after you approve it."
      ),
      url: "/coach",
      data: { weeks: p.weeks },
    });
  }
  return out;
}

// ───────────────────────── channel + frequency

/** The assistant (e.g. Instinct) is the main channel while its key was used in the last 3 days. */
export function assistantIsPrimary(lastUsedAt: string | null, now: Date): boolean {
  if (!lastUsedAt) return false;
  const t = Date.parse(lastUsedAt.includes("T") ? lastUsedAt : lastUsedAt.replace(" ", "T") + "Z");
  return Number.isFinite(t) && now.getTime() - t <= 3 * 86_400_000;
}

/**
 * How many pushes a day this user wants, learned from what they did with the last week's messages.
 * Nobody opened anything → one a day, and only important ones. Rarely opened → one less. Otherwise their setting.
 */
export function adaptiveLimits(base: number, sent7: number, read7: number): { maxPerDay: number; minPriority: number } {
  if (sent7 >= 4 && read7 === 0) return { maxPerDay: Math.min(base, 1), minPriority: 3 };
  if (sent7 >= 4 && read7 / sent7 < 0.25) return { maxPerDay: Math.max(1, base - 1), minPriority: 2 };
  return { maxPerDay: base, minPriority: 0 };
}
