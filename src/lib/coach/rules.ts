// The coach's decision rules — pure functions of a Snapshot.
//
//   dailyPlan()       → what the home screen shows right now: greeting,
//                        today's tasks and ONE focus recommendation.
//   evaluateNudges()  → proactive messages that are due at this moment
//                        (time windows in the user's own timezone), each
//                        with a dedupe key so it's delivered at most once.
//
// Tone rules from the product brief: friendly, at eye level, never
// blaming, no shame around food/weight, explain the "why". Hebrew phrasing
// avoids gendered verbs where possible ("כדאי", "אפשר", "נשאר לך").
import type { Snapshot } from "./snapshot";
import { activeInterventions, missedWorkout } from "./active";
import { waterReminder } from "../hydration";
import type { Suggestion } from "./suggest";
import type { LifeCoachState } from "./lifecoach";
import { addDays, hebrewDayPart, hmToMinutes, weekStart } from "../time";

export interface Task {
  kind: "log" | "protein" | "workout" | "weigh" | "water";
  title: string;
  done: boolean;
  progress: number | null; // 0..1
  detail: string | null;
  href: string;
}

export interface Focus {
  kind: "approval" | "recovery" | "protein" | "over" | "workout" | "weigh" | "checkin" | "streak" | "start" | "done";
  title: string;
  body: string;
  cta: { label: string; href: string } | null;
  suggestions?: Suggestion[];
  /** Says explicitly that the suggestions are for the next meal only, with today's remaining totals. */
  suggestionNote?: string;
}

export interface Extras {
  suggestions: Suggestion[];
  suggestionContext: { mealCalories: number; remainingCalories: number; remainingProtein: number } | null;
  pendingApproval: boolean;
  checkinDoneThisWeek: boolean;
  /** Opening measurements + weekly event (null when unavailable: the coach carries on without it). */
  lifeCoach?: LifeCoachState | null;
}

/** While the opening sequence runs or the weekly event is open/near, the generic weigh-in reminder waits. */
function measurementCovered(x: Extras): boolean {
  const lc = x.lifeCoach;
  return !!lc && (lc.baseline.active || lc.weekly.near);
}

function measureText(s: Snapshot, needWeight: boolean, needWaist: boolean) {
  if (needWeight && needWaist) return L(s, "משקל והיקף מותניים", "weight and waist");
  if (needWeight) return L(s, "משקל", "weight");
  if (needWaist) return L(s, "היקף מותניים", "waist");
  return null;
}

/** Home card for the opening measurements / weekly event. Generic wording: no personal numbers. */
export function lifeCoachFocus(s: Snapshot, x: Extras): Focus | null {
  const p = x.lifeCoach?.prompt;
  if (!p) return null;
  const what = measureText(s, p.needWeight, p.needWaist);
  if (p.mode === "baseline") {
    if (!what) return null;
    return {
      kind: "checkin",
      title: L(s, "נקודת ההתחלה שלך", "Your starting point"),
      body: L(s, `${what}, דקה אחת. מזה נמדוד את ההתקדמות לאורך הדרך. אפשר גם אחר כך.`, `${what}, one minute. It's what we'll measure progress against. Later is fine too.`),
      cta: { label: L(s, "להזנה מהירה", "Quick entry"), href: "/coach/checkin" },
    };
  }
  return {
    kind: "checkin",
    title: L(s, "הבדיקה השבועית", "Weekly check-in"),
    body: what
      ? L(s, `${what} וכמה שאלות קצרות. שתי דקות, ואני מכין את סיכום השבוע.`, `${what} and a few quick questions. Two minutes, then I prepare your weekly summary.`)
      : L(s, "כמה שאלות קצרות על השבוע. שתי דקות, ואני מכין את הסיכום.", "A few quick questions about the week. Two minutes, then I prepare the summary."),
    cta: { label: L(s, "לבדיקה השבועית", "Open check-in"), href: "/coach/checkin" },
  };
}

const L = (s: Snapshot, he: string, en: string) => (s.locale === "he" ? he : en);

export function isTrainingDay(s: Snapshot): boolean {
  if (s.workoutToday) return true;
  const planned = s.trainingDaysPerWeek;
  if (!planned || planned <= 0) return false;
  if (s.workoutsThisWeek >= planned) return false;
  const gap = Math.max(1, Math.round(7 / planned));
  if (!s.lastWorkoutDate) return true;
  const since = Math.round((Date.parse(s.today) - Date.parse(s.lastWorkoutDate)) / 86_400_000);
  // Also: if the remaining days of the week are just enough, today counts.
  const daysLeft = 7 - ((s.weekday + 7) % 7); // incl. today, week starts Sunday
  const needed = planned - s.workoutsThisWeek;
  return since >= gap || needed >= daysLeft;
}

function workoutName(s: Snapshot) {
  return s.nextDay?.name ?? L(s, "אימון", "workout");
}

export function greeting(s: Snapshot): string {
  const part = hebrewDayPart(s.minutes);
  const name = s.name ? ` ${s.name}` : "";
  const he = { morning: "בוקר טוב", noon: "צהריים טובים", afternoon: "אחר צהריים טובים", evening: "ערב טוב", night: "לילה טוב" }[part];
  const en = { morning: "Good morning", noon: "Good afternoon", afternoon: "Good afternoon", evening: "Good evening", night: "Good evening" }[part];
  return L(s, `${he}${name}`, `${en}${name}`);
}

export function dailyPlan(s: Snapshot, x: Extras): { greeting: string; tasks: Task[]; focus: Focus } {
  const t = s.target;
  const tasks: Task[] = [];

  tasks.push({
    kind: "log",
    title: L(s, "לתעד את הארוחות של היום", "Log today's meals"),
    done: s.todayMeals >= 3 || (!!t && s.todayTotals.calories >= t.calories_kcal * 0.8),
    progress: Math.min(1, s.todayMeals / 3),
    detail: s.todayMeals ? L(s, `${s.todayMeals} נרשמו`, `${s.todayMeals} logged`) : null,
    href: "/log",
  });

  if (t) {
    tasks.push({
      kind: "protein",
      title: L(s, `להגיע ל-${t.protein_g} גרם חלבון`, `Reach ${t.protein_g} g protein`),
      done: s.todayTotals.protein >= t.protein_g * 0.95,
      progress: Math.min(1, s.todayTotals.protein / Math.max(1, t.protein_g)),
      detail: L(s, `${s.todayTotals.protein} מתוך ${t.protein_g}`, `${s.todayTotals.protein} of ${t.protein_g}`),
      href: "/nutrition",
    });
  }

  if (isTrainingDay(s)) {
    tasks.push({
      kind: "workout",
      title: s.workoutToday ? L(s, "אימון היום", "Today's workout") : L(s, `אימון: ${workoutName(s)}`, `Workout: ${workoutName(s)}`),
      done: s.workoutToday,
      progress: null,
      detail: s.trainingDaysPerWeek ? L(s, `${s.workoutsThisWeek} מתוך ${s.trainingDaysPerWeek} השבוע`, `${s.workoutsThisWeek} of ${s.trainingDaysPerWeek} this week`) : null,
      href: s.nextDay ? `/workout/session?day=${s.nextDay.id}` : "/workout",
    });
  }

  const weighDue = (s.trend.daysSinceWeighIn == null || s.trend.daysSinceWeighIn >= 6) && !measurementCovered(x);
  if (weighDue || s.trend.daysSinceWeighIn === 0) {
    tasks.push({
      kind: "weigh",
      title: L(s, "שקילת בוקר", "Morning weigh-in"),
      done: s.trend.daysSinceWeighIn === 0,
      progress: null,
      detail: s.trend.daysSinceWeighIn != null && s.trend.daysSinceWeighIn > 0 ? L(s, `לפני ${s.trend.daysSinceWeighIn} ימים`, `${s.trend.daysSinceWeighIn} days ago`) : null,
      href: "/progress?log=weight",
    });
  }

  if (tasks.length < 4) {
    const water = s.habitsToday?.water_ml ?? 0;
    tasks.push({
      kind: "water",
      title: L(s, `לשתות ${(s.waterGoalMl / 1000).toLocaleString("he-IL")} ליטר מים`, `Drink ${(s.waterGoalMl / 1000).toFixed(1)} L water`),
      done: water >= s.waterGoalMl,
      progress: Math.min(1, water / Math.max(1, s.waterGoalMl)),
      detail: L(s, `${(water / 1000).toFixed(1)} ל׳`, `${(water / 1000).toFixed(1)} L`),
      href: "/nutrition#water",
    });
  }

  return { greeting: greeting(s), tasks: tasks.slice(0, 4), focus: pickFocus(s, x) };
}

function pickFocus(s: Snapshot, x: Extras): Focus {
  const t = s.target;
  if (x.pendingApproval) {
    return {
      kind: "approval",
      title: L(s, "יש לי הצעה לעדכון היעדים", "I have a suggestion for your targets"),
      body: L(s, "הכנתי הצעה על בסיס הנתונים של השבועות האחרונים. שום דבר לא ישתנה בלי האישור שלך.", "Based on your recent data. Nothing changes without your approval."),
      cta: { label: L(s, "לצפייה בהצעה", "Review"), href: "/coach/checkin" },
    };
  }
  const lc = lifeCoachFocus(s, x);
  if (lc) return lc;
  if (s.consecutiveTrainingDays >= 4) {
    return {
      kind: "recovery",
      title: L(s, "כדאי לשקול יום מנוחה", "Consider a rest day"),
      body: L(
        s,
        `התאמנת ${s.consecutiveTrainingDays} ימים ברצף. התאוששות היא חלק מהאימון — יום קל או הליכה יעזרו לגוף להתקדם.`,
        `You've trained ${s.consecutiveTrainingDays} days in a row. Recovery is part of training — an easy day or a walk helps you progress.`
      ),
      cta: { label: L(s, "מצב ההתאוששות", "Recovery status"), href: "/workout#recovery" },
    };
  }
  if (t) {
    const proteinLeft = Math.max(0, Math.round(t.protein_g - s.todayTotals.protein));
    const calLeft = Math.round(t.calories_kcal - s.todayTotals.calories);
    const expected = Math.max(0, Math.min(1, (s.minutes - 7 * 60) / (13 * 60)));
    const ratio = s.todayTotals.protein / Math.max(1, t.protein_g);
    if (s.minutes >= 12 * 60 && ratio < expected - 0.25 && proteinLeft >= 20 && calLeft > 150) {
      return {
        kind: "protein",
        title: L(s, `נשארו ${proteinLeft} גרם חלבון`, `${proteinLeft} g protein to go`),
        body: L(
          s,
          `יש לך עוד כ-${calLeft} קלוריות להיום. ארוחה עשירה בחלבון עכשיו תקרב אותך ליעד בלי לחרוג.`,
          `You have about ${calLeft} kcal left today. A protein-rich meal now gets you there without going over.`
        ),
        cta: { label: L(s, "צלם ארוחה", "Snap a meal"), href: "/log/photo" },
        suggestions: x.suggestions,
        suggestionNote: x.suggestionContext
          ? L(
              s,
              `הצעה לארוחה הבאה בלבד (כ-${x.suggestionContext.mealCalories} קלוריות), לא תפריט ליום. נותרו היום ${x.suggestionContext.remainingCalories} קלוריות ו-${x.suggestionContext.remainingProtein} גרם חלבון.`,
              `An idea for your next meal only (about ${x.suggestionContext.mealCalories} kcal), not a full-day menu. Left today: ${x.suggestionContext.remainingCalories} kcal and ${x.suggestionContext.remainingProtein} g protein.`
            )
          : undefined,
      };
    }
    if (calLeft < -150) {
      return {
        kind: "over",
        title: L(s, "היום יצא מעל היעד", "A bit over today"),
        body: L(
          s,
          "זה קורה, ויום אחד לא משנה את התמונה. מה שחשוב הוא הממוצע השבועי — מחר ממשיכים כרגיל, בלי לפצות.",
          "It happens — one day doesn't change the picture. The weekly average is what matters; tomorrow, back to normal, no compensating."
        ),
        cta: null,
      };
    }
  }
  if (isTrainingDay(s) && !s.workoutToday) {
    return {
      kind: "workout",
      title: L(s, `היום: ${workoutName(s)}`, `Today: ${workoutName(s)}`),
      body: s.nextDay
        ? L(s, `${s.nextDay.exercises.length} תרגילים, עם המשקלים מהאימון הקודם מוכנים מראש.`, `${s.nextDay.exercises.length} exercises, with last session's weights pre-filled.`)
        : L(s, "עוד לא נבחרה תוכנית אימונים — אפשר לבחור תוכנית מוכנה בלחיצה.", "No plan yet — pick a ready-made plan in one tap."),
      cta: { label: L(s, "להתחיל אימון", "Start workout"), href: s.nextDay ? `/workout/session?day=${s.nextDay.id}` : "/workout/plans" },
    };
  }
  if ((s.trend.daysSinceWeighIn == null || s.trend.daysSinceWeighIn >= 7) && !measurementCovered(x)) {
    return {
      kind: "weigh",
      title: L(s, "זמן לשקילה", "Time to weigh in"),
      body: L(s, "שקילה אחת בשבוע לפחות (עדיף בבוקר, לפני אוכל) מאפשרת לי לחשב מגמה אמינה.", "At least one weigh-in a week (mornings, before eating) lets me compute a reliable trend."),
      cta: { label: L(s, "רישום משקל", "Log weight"), href: "/progress?log=weight" },
    };
  }
  if (t && s.todayTotals.protein >= t.protein_g * 0.95) {
    return {
      kind: "done",
      title: L(s, "יעד החלבון הושלם", "Protein goal reached"),
      body: L(s, "עבודה טובה. מכאן נשאר רק להקשיב לרעב ולסיים את היום בנוחות.", "Nice work. From here, eat to hunger and finish the day comfortably."),
      cta: null,
    };
  }
  if (s.loggedDays7 >= 5) {
    return {
      kind: "streak",
      title: L(s, `${s.loggedDays7} ימי תיעוד השבוע`, `${s.loggedDays7} logged days this week`),
      body: L(s, "ככה בדיוק נבנית תמונה אמינה. ככל שהנתונים מלאים יותר, ההמלצות שלי מדויקות יותר.", "That's how a reliable picture is built. The fuller the data, the sharper my advice."),
      cta: null,
    };
  }
  return {
    kind: "start",
    title: L(s, "מתחילים מהארוחה הבאה", "Start with your next meal"),
    body: L(s, "צילום של הצלחת מספיק. אזהה את הרכיבים, אחשב ערכים, ואתה רק מאשר.", "A photo of your plate is enough. I'll identify the items and compute the values — you just confirm."),
    cta: { label: L(s, "צלם ארוחה", "Snap a meal"), href: "/log/photo" },
  };
}

// ── Proactive nudges ─────────────────────────────────────────────────────

export interface CoachEvent {
  kind: "morning" | "evening" | "nudge" | "weekly" | "accountability";
  category: "general" | "nutrition" | "workout" | "checkin" | "water" | "weigh";
  priority: number; // higher wins when the daily cap is reached
  dedupeKey: string;
  title: string;
  body: string;
  url: string;
  data: Record<string, unknown>;
}

function within(s: Snapshot, startMin: number, lengthMin: number) {
  return s.minutes >= startMin && s.minutes < startMin + lengthMin;
}

/** When the weekly check-in opens: the user's chosen time, or one hour after the morning time. */
export function checkinMinutes(s: Pick<Snapshot, "settings">, morning: number): number {
  const chosen = (s.settings as { checkin_time?: string | null }).checkin_time;
  return chosen ? hmToMinutes(chosen, morning + 60) : morning + 60;
}

export function evaluateNudges(s: Snapshot, x: Extras): CoachEvent[] {
  const out: CoachEvent[] = [];
  const t = s.target;
  const morning = hmToMinutes(s.settings.morning_time, 8 * 60);
  const evening = hmToMinutes(s.settings.evening_time, 21 * 60);
  const wk = weekStart(s.today);

  // Morning brief — opens the day.
  if (within(s, morning, 180)) {
    const trainingToday = isTrainingDay(s) && !s.workoutToday;
    const parts = [
      trainingToday ? L(s, `היום מתוכנן לך ${workoutName(s)}.`, `${workoutName(s)} is planned today.`) : L(s, "היום יום מנוחה מאימונים.", "No workout planned today."),
      t ? L(s, `היעד: ${t.calories_kcal} קלוריות ו-${t.protein_g} גרם חלבון.`, `Target: ${t.calories_kcal} kcal and ${t.protein_g} g protein.`) : "",
    ];
    const plan = dailyPlan(s, x);
    if (plan.focus.kind !== "start" && plan.focus.kind !== "streak") parts.push(plan.focus.title + ".");
    out.push({
      kind: "morning",
      category: "general",
      priority: 3,
      dedupeKey: `morning:${s.today}`,
      title: greeting(s),
      body: parts.filter(Boolean).join(" "),
      url: "/",
      data: { trainingToday, target: t ? { kcal: t.calories_kcal, protein: t.protein_g } : null },
    });
  }

  // Nothing logged by early afternoon, for someone who usually logs.
  if (s.minutes >= 13 * 60 + 30 && s.minutes < 16 * 60 && s.todayMeals === 0 && s.loggedDays7 >= 3) {
    out.push({
      kind: "nudge",
      category: "nutrition",
      priority: 2,
      dedupeKey: `nolog:${s.today}`,
      title: L(s, "איך הולך היום?", "How's today going?"),
      body: L(s, "עוד לא נרשמו ארוחות היום. צילום מהיר של הארוחה הבאה לוקח כמה שניות.", "No meals logged yet today. A quick photo of your next meal takes seconds."),
      url: "/log/photo",
      data: {},
    });
  }

  // Protein gap in the afternoon/evening.
  if (t && s.minutes >= 15 * 60 && s.minutes < 20 * 60 + 30 && s.todayMeals > 0) {
    const pLeft = Math.round(t.protein_g - s.todayTotals.protein);
    const cLeft = Math.round(t.calories_kcal - s.todayTotals.calories);
    if (s.todayTotals.protein < t.protein_g * 0.55 && pLeft >= 25 && cLeft >= 250) {
      const idea = x.suggestions[0];
      out.push({
        kind: "nudge",
        category: "nutrition",
        priority: 4,
        dedupeKey: `protein:${s.today}`,
        title: L(s, `נשארו ${pLeft} גרם חלבון`, `${pLeft} g protein to go`),
        body:
          L(s, `יש לך כ-${cLeft} קלוריות פנויות. כדאי לבחור עכשיו ארוחה עשירה בחלבון.`, `About ${cLeft} kcal left. A protein-rich meal now would help.`) +
          (idea ? L(s, ` למשל: ${idea.name} (${idea.macros.protein} גרם חלבון, ${idea.macros.calories} קלוריות).`, ` E.g. ${idea.name} (${idea.macros.protein} g protein, ${idea.macros.calories} kcal).`) : ""),
        url: "/nutrition",
        data: { proteinLeft: pLeft, caloriesLeft: cLeft, idea: idea?.key ?? null },
      });
    }
  }

  // Training day, workout not done yet.
  if (isTrainingDay(s) && !s.workoutToday && within(s, 16 * 60, 150)) {
    out.push({
      kind: "nudge",
      category: "workout",
      priority: 3,
      dedupeKey: `workout:${s.today}`,
      title: L(s, `${workoutName(s)} מחכה לך`, `${workoutName(s)} is waiting`),
      body: s.nextDay
        ? L(s, `${s.nextDay.exercises.length} תרגילים, המשקלים מהפעם הקודמת כבר מוכנים. אפשר להתחיל בלחיצה אחת.`, `${s.nextDay.exercises.length} exercises with last time's weights ready. Start in one tap.`)
        : L(s, "אפשר להתחיל אימון בלחיצה אחת.", "Start a workout in one tap."),
      url: s.nextDay ? `/workout/session?day=${s.nextDay.id}` : "/workout",
      data: { planDay: s.nextDay?.id ?? null },
    });
  }

  // Water: pace-based, at most two a day, quiet once the goal is reached or right after a drink.
  const waterNow = s.habitsToday?.water_ml ?? 0;
  const lastDrink = s.habitsToday?.water_ml ? (s.habitsToday as { updated_at?: string }).updated_at ?? null : null;
  const sinceDrink = lastDrink ? Math.round((s.now.getTime() - Date.parse(lastDrink.replace(" ", "T") + (lastDrink.includes("Z") ? "" : "Z"))) / 60000) : null;
  const wr = waterReminder({ goal: s.waterGoalMl, drankMl: waterNow, nowMin: s.minutes, minutesSinceLastDrink: sinceDrink, trainedToday: s.workoutToday });
  if (wr) {
    out.push({
      kind: "nudge",
      category: "water",
      priority: 1,
      dedupeKey: `water:${s.today}:${wr.slot}`,
      title: L(s, "כוס מים?", "Glass of water?"),
      body: L(
        s,
        `עד עכשיו ${waterNow} מ"ל מתוך ${s.waterGoalMl}${s.workoutToday ? " (כולל תוספת ליום אימון)" : ""}. כוס עכשיו ועוד אחת עם הארוחה הבאה יחזירו אותך לקצב.`,
        `${waterNow} of ${s.waterGoalMl} ml so far${s.workoutToday ? " (incl. extra for a workout day)" : ""}. A glass now and one with your next meal gets you back on pace.`
      ),
      url: "/#water",
      data: { waterMl: waterNow, behindMl: wr.behindMl },
    });
  }

  // Weigh-in reminder (mornings, at most weekly).
  if ((s.trend.daysSinceWeighIn == null || s.trend.daysSinceWeighIn >= 7) && within(s, morning, 150) && !measurementCovered(x)) {
    out.push({
      kind: "nudge",
      category: "weigh",
      priority: 1,
      dedupeKey: `weigh:${wk}`,
      title: L(s, "שקילת בוקר?", "Morning weigh-in?"),
      body: L(s, "שקילה אחת עכשיו, לפני אוכל, עוזרת לי לעקוב אחרי המגמה. לא צריך יותר מזה.", "One weigh-in now, before eating, keeps the trend accurate. That's all."),
      url: "/progress?log=weight",
      data: { daysSince: s.trend.daysSinceWeighIn },
    });
  }

  // Accountability: from Thursday, the week's workouts are falling short.
  const planned = s.trainingDaysPerWeek;
  if (planned && s.weekday >= 4 && within(s, 10 * 60, 9 * 60)) {
    const daysLeft = 7 - s.weekday; // incl. today
    if (s.workoutsThisWeek + daysLeft < planned) {
      out.push({
        kind: "accountability",
        category: "workout",
        priority: 2,
        dedupeKey: `accountability:${wk}`,
        title: L(s, "רגע על השבוע", "About this week"),
        body: L(
          s,
          `ראיתי שהשבוע יצאו ${s.workoutsThisWeek} אימונים מתוך ${planned} שתכננו. מה הפריע? אם השגרה עמוסה, אפשר להתאים את התוכנית כך שתתאים לך באמת.`,
          `This week you've done ${s.workoutsThisWeek} of ${planned} planned workouts. What got in the way? If life is busy, we can adjust the plan to fit.`
        ),
        url: "/coach",
        data: { done: s.workoutsThisWeek, planned },
      });
    }
  }

  // Life Coach: opening measurements (first 48h) and the weekly event on the user's day.
  // One event per moment, generic wording (nothing personal on the lock screen).
  const lc = x.lifeCoach;
  if (lc && !lc.snoozed && lc.baseline.active && lc.baseline.slot != null && s.minutes >= morning && s.minutes < evening) {
    const what = measureText(s, lc.baseline.needWeight, lc.baseline.needWaist)!;
    const last = lc.baseline.slot === 3;
    out.push({
      kind: "nudge",
      category: "weigh",
      priority: 2,
      dedupeKey: `weigh:opening-${lc.baseline.slot}`,
      title: last ? L(s, "תזכורת אחרונה: נקודת ההתחלה", "Last reminder: your starting point") : L(s, "נקודת ההתחלה שלך", "Your starting point"),
      body: L(s, `${what}, דקה אחת. מזה נמדוד את ההתקדמות. אם לא מתאים עכשיו, אפשר לדלג.`, `${what}, one minute. It's what we'll measure progress against. Skipping is fine.`),
      url: "/coach/checkin",
      data: { slot: lc.baseline.slot },
    });
  } else if (lc && !lc.snoozed && lc.weekly.open && within(s, checkinMinutes(s, morning), 240)) {
    const what = measureText(s, lc.weekly.needWeight, lc.weekly.needWaist);
    const follow = lc.weekly.isFollowUpDay;
    out.push({
      kind: "weekly",
      category: "checkin",
      priority: 3,
      dedupeKey: `checkin:${lc.weekly.eventDate}${follow ? ":followup" : ""}`,
      title: follow ? L(s, "הבדיקה השבועית עדיין פתוחה", "Your weekly check-in is still open") : L(s, "הבדיקה השבועית", "Weekly check-in"),
      body: what
        ? L(s, `${what} וכמה שאלות קצרות. שתי דקות, ואני מכין את סיכום השבוע.`, `${what} and a few quick questions. Two minutes, then I prepare your weekly summary.`)
        : L(s, "כמה שאלות קצרות על השבוע. שתי דקות, ואני מכין את הסיכום.", "A few quick questions about the week. Two minutes, then I prepare the summary."),
      url: "/coach/checkin",
      data: { eventDate: lc.weekly.eventDate, followUp: follow },
    });
  }

  // Evening summary — only when there's something to summarise.
  if (within(s, evening, 120) && s.todayMeals > 0) {
    const pieces: string[] = [];
    if (t) {
      pieces.push(L(s, `היום: ${s.todayTotals.calories} מתוך ${t.calories_kcal} קלוריות, ${s.todayTotals.protein} מתוך ${t.protein_g} גרם חלבון.`, `Today: ${s.todayTotals.calories} of ${t.calories_kcal} kcal, ${s.todayTotals.protein} of ${t.protein_g} g protein.`));
      if (s.todayTotals.protein >= t.protein_g * 0.9) pieces.push(L(s, "יעד החלבון הושג — כל הכבוד.", "Protein goal hit — well done."));
      else pieces.push(L(s, "החלבון יצא קצת נמוך; מחר כדאי להתחיל עם ארוחת בוקר עשירה בחלבון.", "Protein ran a bit low; tomorrow, start with a protein-rich breakfast."));
    } else pieces.push(L(s, `נרשמו היום ${s.todayMeals} ארוחות.`, `${s.todayMeals} meals logged today.`));
    if (s.workoutToday) pieces.push(L(s, "וגם אימון — יום מלא.", "Plus a workout — a full day."));
    const tomorrowTraining = s.plan && !s.workoutToday ? null : s.nextDay;
    if (tomorrowTraining) pieces.push(L(s, `מחר: ${tomorrowTraining.name}.`, `Tomorrow: ${tomorrowTraining.name}.`));
    out.push({
      kind: "evening",
      category: "general",
      priority: 2,
      dedupeKey: `evening:${s.today}`,
      title: L(s, "סיכום היום", "Today's summary"),
      body: pieces.join(" "),
      url: "/nutrition",
      data: { totals: s.todayTotals, tomorrow: addDays(s.today, 1) },
    });
  }

  // Active Coach interventions (active.ts). One message per purpose: a missed-workout check replaces
  // today's plain workout reminder, and the "gone quiet" check never doubles today's no-log nudge.
  const active = activeInterventions(s).filter((e) => !(e.dedupeKey.startsWith("quiet:") && out.some((o) => o.dedupeKey.startsWith("nolog:"))));
  const final = missedWorkout(s) ? out.filter((o) => !o.dedupeKey.startsWith("workout:")) : out;
  return [...final, ...active].sort((a, b) => b.priority - a.priority);
}
